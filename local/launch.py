"""Own the lifetime of one private emulator, relay, map server and optional fleet."""
import argparse
from contextlib import ExitStack
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import tempfile
import time

from run import ROOT, deploy

TOOLS = ROOT / ".local"
SESSION = TOOLS / "session"
PYTHON = TOOLS / "venv/bin/python"


def stop():
    pid = int((SESSION / "launcher.pid").read_text())
    proc = Path("/proc") / str(pid)
    args = (proc / "cmdline").read_bytes().split(b"\0")
    if not (proc / "cwd").samefile(ROOT) or not any(
        item.endswith(b"/local/launch.py") for item in args
    ):
        raise SystemExit("No matching launcher")
    os.kill(pid, signal.SIGTERM)


def publisher(once):
    count = int(os.getenv("STATIONS", "15000"))
    interval = int(os.getenv("INTERVAL", "120"))
    if not 1 <= count <= 30000 or interval <= 0:
        raise SystemExit("Use STATIONS=1..30000 and a positive INTERVAL")
    endpoint = json.loads((SESSION / "outputs.json").read_text())["mqtt_endpoint"]
    if not re.fullmatch(r"127\.0\.0\.1:[0-9]+", endpoint):
        raise SystemExit("Expected loopback MQTT broker")
    ca = next((SESSION / ".aws/emulator").glob("*/ca.pem"))
    return [SESSION / "sim", "-fleet", "-count", str(count), "-interval", str(interval),
            "-endpoint", endpoint, "-cert", SESSION / "fleet.crt", "-key", SESSION / "fleet.key",
            "-ca", ca, *(["-once"] if once else [])]


def terminate(proc):
    if proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()


def wait_for_map(proc):
    for _ in range(120):
        if proc.poll() is not None:
            break
        conn = HTTPConnection("127.0.0.1", 3000, timeout=1)
        try:
            conn.request("GET", "/api/config")
            if conn.getresponse().status == 200:
                return
        except OSError:
            pass
        finally:
            conn.close()
        time.sleep(.5)
    raise RuntimeError("Map server failed to start")


def run(args, home, stack):
    processes = []

    def start(command, **kwargs):
        proc = subprocess.Popen(command, **kwargs)
        stack.callback(terminate, proc)
        processes.append(proc)
        return proc

    if not args.plan:
        if not PYTHON.exists():
            subprocess.run(["uv", "venv", PYTHON.parents[1]], check=True)
        subprocess.run(["uv", "pip", "install", "--python", PYTHON, "-r", "local/requirements.txt"], check=True)
        subprocess.run(["go", "build", "-o", home / "sim", "./cmd/weather-sim"], check=True)
    if home == SESSION:
        subprocess.run(["npm", "--prefix", "web", "ci", "--no-audit", "--no-fund"], check=True)
        subprocess.run(["npm", "--prefix", "web", "run", "build"], check=True)
        subprocess.run(["go", "build", "-o", home / "map", "./cmd/local"], check=True)

    log = stack.enter_context((home / "emulator.log").open("w"))
    start(["aws-emulator", "--port", "0", "--bind", "127.0.0.1", "--telemetry", "off", "--auth", "on"],
          env=dict(HOME=str(home), PATH=os.environ["PATH"]), stdout=log, stderr=subprocess.STDOUT)
    if args.plan:
        deploy(home, plan_only=True)
        return
    if args.test or args.native:
        subprocess.run([PYTHON, "local/check.py", home, "--test" if args.test else "--native"], check=True)
        return

    deploy(home)
    wait_for_map(start([PYTHON, "local/run.py", home, "--serve"]))
    start([PYTHON, "local/relay.py", home])
    if not args.no_sim:
        start(publisher(False))
    print("WeatherIoT  http://127.0.0.1:3000  ·  Ctrl+C discards this session.", flush=True)
    while all(proc.poll() is None for proc in processes):
        time.sleep(.5)
    raise RuntimeError("A local service stopped")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    for flag in ("stop", "plan", "test", "native", "no-sim", "publish"):
        mode.add_argument("--" + flag, action="store_true")
    parser.add_argument("--once", action="store_true")
    args = parser.parse_args()
    if args.once and not args.publish:
        parser.error("--once requires --publish")
    os.chdir(ROOT)
    os.umask(0o077)
    if args.stop:
        return stop()
    if args.publish:
        command = publisher(args.once)
        os.execv(command[0], command)
    TOOLS.mkdir(exist_ok=True)
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    with ExitStack() as stack:
        if args.test or args.native or args.plan:
            home = Path(stack.enter_context(tempfile.TemporaryDirectory(dir=TOOLS)))
        else:
            home = SESSION
            if home.exists():
                raise SystemExit("Session exists. Stop the previous session first.")
            home.mkdir()
            stack.callback(shutil.rmtree, home)
            (home / "launcher.pid").write_text(str(os.getpid()))
        run(args, home, stack)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
