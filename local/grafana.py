"""Provision Grafana OSS with the official Athena plugin and emulator SQL dialect."""
import configparser
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys

from run import ROOT, environment


def render(home, count):
    board = json.loads(subprocess.check_output(
        [sys.executable, ROOT/"dashboards/build.py", "--fleet"], input=json.dumps(count), text=True))
    board.pop("__inputs")
    board["refresh"] = "1m"
    board["title"] = "Poland · Simulated weather"
    variables = board["templating"]["list"]
    for model in board["panels"] + variables:
        model["datasource"]["uid"] = "weather-athena"
    targets = [target for panel in board["panels"] for target in panel["targets"]]
    for target in targets:
        target["datasource"]["uid"] = "weather-athena"
    for query in targets + [variable["query"] for variable in variables]:
        # Emulator lacks TRY, GREATEST, TO_ISO8601 and date_format(now()).
        query["rawSQL"] = (query["rawSQL"]
            .replace('try(from_iso8601_timestamp("timestamp"))', 'from_iso8601_timestamp("timestamp")')
            .replace("current_timestamp", "from_unixtime(${__to} / 1000.0)")
            .replace("greatest(", "max(")
            .replace("to_iso8601(event_time)", "event_time"))
    folder = home/"boards"
    folder.mkdir(exist_ok=True)
    (folder/"weather.json").write_text(json.dumps(board))


def start(home, count):
    render(home, count)
    env = environment(home)
    keys = configparser.ConfigParser(interpolation=None)
    keys.read(env["AWS_SHARED_CREDENTIALS_FILE"])
    env.update({k.upper(): v for k,v in keys["default"].items()})
    tools = ROOT/".local"
    grafana = tools/"grafana-13.4.0"
    env.update(SSL_CERT_FILE=env["AWS_CA_BUNDLE"], WEATHER_BOARDS=str(home/"boards"),
               WEATHER_WORKGROUP=json.loads((home/"outputs.json").read_text())["athena_workgroup"],
               GF_PATHS_DATA=str(home/"grafana"), GF_PATHS_LOGS=str(home/"logs"),
               GF_PATHS_PROVISIONING=str(ROOT/"local/provisioning"), GF_PATHS_PLUGINS=str(tools/"plugins"),
               GF_SERVER_HTTP_ADDR="127.0.0.1", GF_SERVER_HTTP_PORT="3000",
               GF_AUTH_ANONYMOUS_ENABLED="true", GF_AUTH_ANONYMOUS_ORG_ROLE="Viewer",
               GF_SECURITY_ADMIN_PASSWORD=secrets.token_hex(24), GF_AUTH_DISABLE_LOGIN_FORM="true",
               GF_ANALYTICS_REPORTING_ENABLED="false", GF_ANALYTICS_CHECK_FOR_UPDATES="false",
               GF_ANALYTICS_CHECK_FOR_PLUGIN_UPDATES="false", GF_PLUGINS_PREINSTALL_DISABLED="true")
    os.execve(grafana/"bin/grafana", ["grafana", "server", "--homepath", str(grafana)], env)


if __name__ == "__main__":
    start(Path(sys.argv[1]).resolve(), int(sys.argv[2]))
