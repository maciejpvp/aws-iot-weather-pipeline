"""Forward the IoT rule's projected bytes until the emulator supports its Firehose action."""
import json
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import boto3
from run import environment


def relay(home, once=False):
    env = environment(home)
    os.environ.clear()
    os.environ.update(env)
    outputs = json.loads((home/"outputs.json").read_text())
    bucket = outputs["bucket"]
    s3 = boto3.client("s3", endpoint_url=env["AWS_ENDPOINT_URL"])
    firehose = boto3.client("firehose", endpoint_url=env["AWS_ENDPOINT_URL"])

    def fetch(key):
        body = s3.get_object(Bucket=bucket, Key=key)["Body"]
        return {"Data": body.read()}

    with ThreadPoolExecutor(max_workers=8) as pool:
        while True:
            page = s3.list_objects_v2(Bucket=bucket, Prefix="relay/", MaxKeys=500)
            keys = [obj["Key"] for obj in page.get("Contents", [])]
            if not keys:
                if once:
                    return
                time.sleep(1)
                continue
            records = list(pool.map(fetch, keys))
            result = firehose.put_record_batch(DeliveryStreamName=outputs["stream"], Records=records)
            delivered = [{"Key": key} for key, row in zip(keys, result["RequestResponses"])
                         if "RecordId" in row]
            if delivered:
                removed = s3.delete_objects(Bucket=bucket, Delete={"Objects": delivered})
                if removed.get("Errors"):
                    raise RuntimeError(removed["Errors"][0])
            print(f"Relayed {len(delivered)} measurements to Firehose", flush=True)
            if result["FailedPutCount"]:
                if once:
                    raise RuntimeError("Firehose rejected staged records")
                time.sleep(2)


if __name__ == "__main__":
    relay(Path(sys.argv[1]).resolve(), "--once" in sys.argv)
