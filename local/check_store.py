"""Test the Go data path against a private, disposable DynamoDB emulator without Terraform."""
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from run import ROOT, wait_for_emulator


def check(home):
    binary = home / "store.test"
    subprocess.run(["go", "test", "-c", "-o", binary, "./internal/store"], cwd=ROOT, check=True)
    env = dict(PATH=os.environ["PATH"], HOME=str(home))
    proc = subprocess.Popen(["aws-emulator", "--port", "0", "--bind", "127.0.0.1",
                             "--telemetry", "off", "--auth", "on"], env=env, stdout=subprocess.DEVNULL)
    try:
        env = wait_for_emulator(home)
        table = "weather-local-map"
        subprocess.run(["aws", "--endpoint-url", env["AWS_ENDPOINT_URL"], "dynamodb", "create-table",
                        "--table-name", table, "--billing-mode", "PAY_PER_REQUEST",
                        "--attribute-definitions", "AttributeName=pk,AttributeType=S", "AttributeName=sk,AttributeType=S",
                        "--key-schema", "AttributeName=pk,KeyType=HASH", "AttributeName=sk,KeyType=RANGE"],
                       env=env, check=True, stdout=subprocess.DEVNULL)
        subprocess.run(["aws", "--endpoint-url", env["AWS_ENDPOINT_URL"], "dynamodb", "wait", "table-exists",
                        "--table-name", table], env=env, check=True)
        subprocess.run([binary, "-test.v"], env=dict(env, WEATHER_TEST_EMULATOR="1", TABLE=table), check=True)
    finally:
        proc.terminate()
        proc.wait(timeout=10)


if __name__ == "__main__":
    with TemporaryDirectory() as tmp:
        check(Path(tmp))
