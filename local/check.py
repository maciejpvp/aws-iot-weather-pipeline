"""Integration probe with distinct device certificates, outside the fleet session."""

import json
import re
import subprocess
import sys
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode

import boto3
from botocore import UNSIGNED
from botocore.config import Config
from botocore.exceptions import ClientError
from run import deploy, environment, get, sign_in


def check_gateway(home, outputs, token):
    anonymous = boto3.client(
        "s3", endpoint_url=environment(home)["AWS_ENDPOINT_URL"], config=Config(signature_version=UNSIGNED)
    )
    try:
        anonymous.get_object(Bucket=outputs["website_bucket"], Key="index.html")
    except ClientError as error:
        if error.response["Error"]["Code"] != "AccessDenied":
            raise
    else:
        raise ValueError("Anonymous S3 request bypassed CloudFront")
    index = get(home, outputs, "/")
    assets = re.findall(r'(?:src|href)="(/assets/[^"]+)"', index.decode())
    site = home / "bin/site"
    if not assets or index != (site / "index.html").read_bytes():
        raise ValueError("Unexpected CloudFront dashboard HTML")
    for path in assets:
        if get(home, outputs, path) != (site / path.lstrip("/")).read_bytes():
            raise ValueError("Unexpected asset " + path)
    # The origin API must not serve static files, even when called directly.
    for path in ("/", assets[0]):
        try:
            get(home, outputs, path, direct=True)
        except HTTPError as error:
            if error.code == 404:
                continue
            raise
        raise ValueError("API Gateway served a static route " + path)
    config = json.loads(get(home, outputs, "/api/config"))
    if config != json.loads(get(home, outputs, "/api/config", direct=True)):
        raise ValueError("CloudFront did not forward config to the deployed API")
    if config["clientId"] != outputs["viewer_client_id"] or config["authority"] != (
        environment(home)["AWS_ENDPOINT_URL"] + "/" + outputs["viewer_pool_id"]
    ):
        raise ValueError("Unexpected Cognito configuration")
    # A cached success must never be returned to the next anonymous viewer.
    history = "/api/map?history=1"
    json.loads(get(home, outputs, history, token))
    for value in (None, "invalid"):
        try:
            get(home, outputs, history, value)
        except HTTPError as error:
            if error.code == 401:
                continue
            raise
        raise ValueError("Map accepted a missing or invalid JWT")
    print("Verified CloudFront site, API-only gateway, configuration and Cognito JWT", flush=True)


def check_map(home, outputs, token, samples):
    db = boto3.client("dynamodb", endpoint_url=environment(home)["AWS_ENDPOINT_URL"])
    table = outputs["map_table"]
    for _ in range(30):
        rows = db.scan(TableName=table, ConsistentRead=True)["Items"]
        readings = [json.loads(row["body"]["S"]) for row in rows if row["pk"]["S"].startswith("RAW#")]
        if all(sample in readings for sample in samples):
            break
        time.sleep(1)
    else:
        raise TimeoutError(f"Missing ingested events in DynamoDB: {readings}")
    print("Verified RAW in DynamoDB:", [s["event_id"] for s in samples], flush=True)
    for _ in range(75):
        frames = json.loads(get(home, outputs, "/api/map?history=1", token))
        if frames and sum(p["current"]["count"] for p in frames[-1]["points"]) == len(samples):
            break
        time.sleep(2)
    else:
        raise TimeoutError("No complete scheduled snapshot through API Gateway")
    for sample in samples:
        parent = "/".join(sample[k] for k in ("city", "district", "street"))
        page = json.loads(get(home, outputs, "/api/map?" + urlencode({"parent": parent}), token))
        point = next(p for p in page["points"] if p["name"] == sample["station_id"])
        current = point["current"]
        if (current["latest"], current["temperature"], current["rain"]) != (
            sample["timestamp"],
            sample["temperature"],
            sample["rain_mm_h"],
        ):
            raise ValueError(point)
        print("Verified scheduled map", point["name"], current["latest"], current["temperature"], flush=True)


def verify(home, native):
    stations = {"warsaw-001": "warsaw", "gdansk-001": "gdansk"}
    outputs = deploy(home, stations, native)
    env = environment(home)
    bucket = outputs["bucket"]
    expected = {}

    token = sign_in(home, outputs)
    check_gateway(home, outputs, token)
    samples = []
    s3 = boto3.client("s3", endpoint_url=env["AWS_ENDPOINT_URL"])
    firehose = boto3.client("firehose", endpoint_url=env["AWS_ENDPOINT_URL"])

    site = home / "bin/site"
    for file in site.rglob("*"):
        if file.is_file():
            key = file.relative_to(site).as_posix()
            obj = s3.get_object(Bucket=outputs["website_bucket"], Key=key)
            if obj["Body"].read() != file.read_bytes():
                raise ValueError("Unexpected website bucket object " + key)

    def keys(prefix):
        return [v["Key"] for v in s3.list_objects_v2(Bucket=bucket, Prefix=prefix).get("Contents", [])]

    for i, (sid, city) in enumerate(stations.items()):
        sample = json.loads(
            subprocess.check_output(
                [
                    home / "sim",
                    "-endpoint",
                    outputs["mqtt_endpoint"],
                    "-cert",
                    home / f"{sid}.crt",
                    "-key",
                    home / f"{sid}.key",
                    "-ca",
                    env["AWS_CA_BUNDLE"],
                    "-station",
                    sid,
                    "-city",
                    city,
                    "-temperature",
                    str(17 + i),
                    "-rain",
                    str(i),
                ]
            )
        )
        samples.append(sample)
        expected[sample["event_id"]] = [city, sid, city, sid]
    if not native:
        for _ in range(30):
            if len(keys("relay/")) == len(expected):
                break
            time.sleep(0.5)
        else:
            raise TimeoutError("Missing IoT rule output")
        for key in keys("relay/"):
            data = json.loads(s3.get_object(Bucket=bucket, Key=key)["Body"].read())
            if expected[data["event_id"]] != [
                data[k] for k in ("city", "station_id", "topic_city", "topic_station_id")
            ]:
                raise ValueError("Unexpected rule projection")
        # Use the same relay as the continuous fleet.
        subprocess.run([sys.executable, Path(__file__).with_name("relay.py"), home, "--once"], check=True)
    firehose.put_record(DeliveryStreamName=outputs["stream"], Record={"Data": b"not-json"})
    check_map(home, outputs, token, samples)
    print("Waiting for Firehose telemetry and conversion error", flush=True)
    for _ in range(68):
        files = keys("telemetry/")
        if files and keys("errors/format-conversion-failed/"):
            break
        time.sleep(2)
    else:
        raise TimeoutError(f"Delivery incomplete. Telemetry {files}, errors {keys('errors/')}")
    for key in files:
        body = s3.get_object(Bucket=bucket, Key=key)["Body"].read()
        if not (body.startswith(b"PAR1") and body.endswith(b"PAR1")):
            raise ValueError("Expected Parquet")

    def athena(*args):
        return json.loads(
            subprocess.check_output(["aws", "--endpoint-url", env["AWS_ENDPOINT_URL"], "athena", *args])
        )

    def query_rows(sql):
        qid = athena(
            "start-query-execution", "--query-string", sql, "--work-group", outputs["athena_workgroup"]
        )["QueryExecutionId"]
        for _ in range(30):
            status = athena("get-query-execution", "--query-execution-id", qid)["QueryExecution"]["Status"]
            if status["State"] == "SUCCEEDED":
                break
            if status["State"] not in ("RUNNING", "QUEUED"):
                raise RuntimeError(status)
            time.sleep(0.5)
        else:
            raise TimeoutError(qid)
        rows = athena("get-query-results", "--query-execution-id", qid)["ResultSet"]["Rows"]
        return [[cell.get("VarCharValue") for cell in row["Data"]] for row in rows[1:]]

    results = query_rows(
        "SELECT event_id, city, station_id, topic_city, topic_station_id FROM weather.telemetry"
    )
    if {r[0]: r[1:] for r in results} != expected:
        raise ValueError(results)
    print("Verified MQTT event IDs, topic identity, Parquet, error routing and Athena results")


if __name__ == "__main__":
    verify(Path(sys.argv[1]), sys.argv[2] == "--native")
