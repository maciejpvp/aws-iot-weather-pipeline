"""Exercise the packaged handlers against a private DynamoDB table without Terraform."""

import json
import os
import subprocess
import sys
from importlib.util import find_spec
from pathlib import Path
from tempfile import TemporaryDirectory

from run import ROOT, wait_for_emulator


def check(home):
    # Generate the same full European fixture as the standalone demo.
    fleet = subprocess.check_output(["go", "run", "./cmd/weather-sim", "-fleet", "-once"], cwd=ROOT)
    env = dict(PATH=os.environ["PATH"], HOME=str(home))
    proc = subprocess.Popen(
        ["aws-emulator", "--port", "0", "--bind", "127.0.0.1", "--telemetry", "off", "--auth", "on"],
        env=env,
        stdout=subprocess.DEVNULL,
    )
    try:
        env = wait_for_emulator(home)
        os.environ.clear()
        os.environ.update(env, TABLE="weather-local-map")
        sys.path.insert(0, str(ROOT / "cmd/lambda"))
        import aggregate
        import api
        import ingest
        from storage import DB, TABLE, now_ms, utc

        DB.create_table(
            TableName=TABLE,
            BillingMode="PAY_PER_REQUEST",
            AttributeDefinitions=[{"AttributeName": k, "AttributeType": "S"} for k in ("pk", "sk")],
            KeySchema=[
                {"AttributeName": "pk", "KeyType": "HASH"},
                {"AttributeName": "sk", "KeyType": "RANGE"},
            ],
        )
        DB.get_waiter("table_exists").wait(TableName=TABLE, WaiterConfig={"Delay": 1})
        assert api.map_query({})["statusCode"] == 404
        now = now_ms()
        sample = dict(
            station_id="pl-001",
            city="warsaw",
            district="Śródmieście",
            street="Hoża",
            event_id="x",
            timestamp=utc(now),
            temperature=19,
            pressure=1013,
            humidity=50,
            latitude=52,
            longitude=21,
            wind_speed=10,
            wind_direction=90,
        )
        for i in range(60):
            current = dict(sample, station_id=f"pl-{i:03d}")
            ingest.handler(current, None)
            ingest.handler(current, None)
            ingest.handler(dict(current, timestamp=utc(now - 120_000), temperature=18), None)
        assert len(list(aggregate.recent(now))) == 120
        for at in (now - 60_000, now):
            aggregate.publish(at, aggregate.recent(at))
        try:
            aggregate.publish(now - 1, [])
        except DB.exceptions.ConditionalCheckFailedException:
            pass
        else:
            raise AssertionError("an older generation replaced the manifest")
        frames = api.history("warsaw", 0, 0)
        assert [f["points"][0]["current"]["temperature"] for f in frames] == [18, 19]
        street = "warsaw/Śródmieście/Hoża"
        updates = api.history(street, 1, now - 60_000)
        assert len(updates) == 1 and len(updates[0]["points"]) == 10
        assert json.loads(api.map_query({})["body"])["points"][0]["current"]["count"] == 60
        page = api.map_query({"parent": street, "page": "1", "version": str(now)})
        assert json.loads(page["body"])["points"][0]["name"] == "pl-050"
        aggregate.publish(now + 1000, (json.loads(row) for row in fleet.splitlines()))
        (overview,) = api.history("", 0, now)
        (berlin,) = api.history("@DE/berlin/Sektor 1/Ulica 1", 0, now)
        assert sum(p["current"]["count"] for p in overview["points"]) == 15000
        assert berlin["points"][0]["name"].startswith("eu-de-berlin-")
        print("Verified duplicate writes, history, pagination and 15,000-station DynamoDB snapshot")
    finally:
        proc.terminate()
        proc.wait(timeout=10)


if __name__ == "__main__":
    if find_spec("boto3") is None:
        os.execvp(
            "uv",
            ["uv", "run", "--with-requirements", str(ROOT / "local/requirements.txt"), "python", __file__],
        )
    with TemporaryDirectory() as tmp:
        check(Path(tmp))
