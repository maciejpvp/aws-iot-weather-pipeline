"""Integration probe with distinct device certificates, outside the fleet session."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time

import boto3

from grafana import render
from run import deploy, environment


def verify(home, native):
    stations = {"warsaw-001": "warsaw", "gdansk-001": "gdansk"}
    outputs = deploy(home, stations, native)
    env = environment(home)
    bucket = outputs["bucket"]
    expected = {}

    os.environ.clear()
    os.environ.update(env)
    s3 = boto3.client("s3", endpoint_url=env["AWS_ENDPOINT_URL"])
    firehose = boto3.client("firehose", endpoint_url=env["AWS_ENDPOINT_URL"])

    def keys(prefix):
        return [v["Key"] for v in s3.list_objects_v2(Bucket=bucket, Prefix=prefix).get("Contents", [])]

    for sid, city in stations.items():
        sample = json.loads(subprocess.check_output([
            home/"sim", "-endpoint", outputs["mqtt_endpoint"], "-cert", home/f"{sid}.crt",
            "-key", home/f"{sid}.key", "-ca", env["AWS_CA_BUNDLE"], "-station", sid, "-city", city]))
        expected[sample["event_id"]] = [city, sid, city, sid]
    if not native:
        for _ in range(30):
            if len(keys("relay/")) == len(expected):
                break
            time.sleep(.5)
        else:
            raise TimeoutError("Missing IoT rule output")
        for key in keys("relay/"):
            data = json.loads(s3.get_object(Bucket=bucket, Key=key)["Body"].read())
            if expected[data["event_id"]] != [data[k] for k in ("city","station_id","topic_city","topic_station_id")]:
                raise ValueError("Unexpected rule projection")
        # Use the same relay as the continuous fleet.
        subprocess.run([sys.executable, Path(__file__).with_name("relay.py"), home, "--once"], check=True)
    firehose.put_record(DeliveryStreamName=outputs["stream"], Record={"Data": b"not-json"})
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
        return json.loads(subprocess.check_output(["aws", "--endpoint-url", env["AWS_ENDPOINT_URL"],
                                                   "athena", *args]))

    def query_rows(sql):
        qid = athena("start-query-execution", "--query-string", sql,
                     "--work-group", outputs["athena_workgroup"])["QueryExecutionId"]
        for _ in range(30):
            status = athena("get-query-execution", "--query-execution-id", qid)["QueryExecution"]["Status"]
            if status["State"] == "SUCCEEDED":
                break
            if status["State"] not in ("RUNNING", "QUEUED"):
                raise RuntimeError(status)
            time.sleep(.5)
        else:
            raise TimeoutError(qid)
        rows = athena("get-query-results", "--query-execution-id", qid)["ResultSet"]["Rows"]
        return [[cell.get("VarCharValue") for cell in row["Data"]] for row in rows[1:]]

    results = query_rows("SELECT event_id, city, station_id, topic_city, topic_station_id FROM weather.telemetry")
    if {r[0]:r[1:] for r in results} != expected:
        raise ValueError(results)
    render(home, len(stations))
    board = json.loads((home/"boards/weather.json").read_text())
    end = int(time.time() * 1000)
    options = {"city": set(stations.values()), "station": set(stations)}
    for variable in board["templating"]["list"]:
        sql = variable["query"]["rawSQL"].replace("${__from}", str(end - 3_600_000)).replace("${__to}", str(end))
        if {value for value, in query_rows(sql)} != options[variable["name"]]:
            raise ValueError(f"Unexpected Athena filter options for {variable['name']}")
    print("Verified MQTT event IDs, topic identity, Parquet, error routing and Athena dashboard filters")


if __name__ == "__main__":
    verify(Path(sys.argv[1]), sys.argv[2] == "--native")
