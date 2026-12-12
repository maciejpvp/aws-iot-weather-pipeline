#!/usr/bin/env bash
# One dedicated emulator per session. Never source the generated AWS credentials.
set -euo pipefail
cd "$(dirname "$0")"
umask 077
tools="$PWD/.local"
home="$tools/session"
if [[ ${1:-} == --stop ]]; then
  read -r pid < "$home/launcher.pid" || exit 1
  [[ "$pid" =~ ^[1-9][0-9]+$ && /proc/$pid/cwd -ef "$PWD" ]] &&
    grep -zqE '(^|/)local-deploy.sh$' "/proc/$pid/cmdline" ||
    { echo "No matching local launcher found" >&2; exit 1; }
  kill -TERM "$pid"
  exit
fi
count=${STATIONS:-3000}
interval=${INTERVAL:-120}
[[ "$count" =~ ^[1-9][0-9]{0,3}$ && "$count" -le 3000 && "$interval" =~ ^[1-9][0-9]*$ ]] ||
  { echo "Use STATIONS=1..3000 and a positive INTERVAL in seconds" >&2; exit 1; }
if [[ ${1:-} == --publish ]]; then
  shift
  [[ $# == 0 || ( $# == 1 && $1 == --once ) ]] || { echo "Usage: ./local-deploy.sh --publish [--once]" >&2; exit 2; }
  endpoint=$("$tools/venv/bin/python" -c 'import json,sys; print(json.load(open(sys.argv[1]))["mqtt_endpoint"])' "$home/outputs.json")
  [[ "$endpoint" =~ ^127\.0\.0\.1:[0-9]+$ ]] || { echo "Expected a loopback MQTT broker" >&2; exit 1; }
  exec "$home/sim" -fleet -count "$count" -interval "$interval" -endpoint "$endpoint" \
    -cert "$home/fleet.crt" -key "$home/fleet.key" -ca "$home"/.aws/emulator/*/ca.pem "$@"
fi
case "${1:-}" in
  ""|--no-sim|--test|--native) ;;
  *) echo "Usage: ./local-deploy.sh [--no-sim|--publish [--once]|--test|--native|--stop]" >&2; exit 2 ;;
esac
mkdir -p "$tools"
if [[ ${1:-} == --test || ${1:-} == --native ]]; then
  home=$(mktemp -d "$tools/check.XXXXXXXX")
else
  mkdir "$home" || { echo "Session already exists. Stop the previous session first." >&2; exit 1; }
fi
pids=()
cleanup() {
  trap - EXIT INT TERM
  if (("${#pids[@]}")); then
    kill "${pids[@]}" 2>/dev/null || true
    wait || true
  fi
  rm -rf -- "$home"
}
trap cleanup EXIT
echo "$$" > "$home/launcher.pid"
trap 'exit 130' INT TERM
fetch() {
  local url=$1 file=$2 digest=$3
  curl -fLsS --retry 3 "$url" -o "$tools/$file"
  echo "$digest  $tools/$file" | sha256sum --check
}
if [[ ${1:-} != --test && ${1:-} != --native ]]; then
  [[ $(uname -sm) == 'Linux x86_64' ]] || { echo 'Grafana installer requires Linux x86_64'; exit 1; }
  if [[ ! -x "$tools/grafana-13.4.0/bin/grafana" ]]; then
    fetch https://dl.grafana.com/oss/release/grafana-13.4.0.linux-amd64.tar.gz grafana.tgz 536489fe267a1679697abd4b389223e0ed3a58a94837590ca4cf422ffe8c8d23
    tar -xzf "$tools/grafana.tgz" -C "$tools"
  fi
  if [[ ! -x "$tools/plugins/grafana-athena-datasource/gpx_athena_linux_amd64" ]]; then
    fetch 'https://grafana.com/api/plugins/grafana-athena-datasource/versions/3.4.3/download?os=linux&arch=amd64' plugin.zip 1fd8cf311c977eb5400a6fc7cafdb9bac5b9d8fa075ca48683dd7bc303602acb
    unzip -qo "$tools/plugin.zip" -d "$tools/plugins"
  fi
fi
python="$tools/venv/bin/python"
[[ -x "$python" ]] || uv venv "$tools/venv"
uv pip install --python "$python" -r local/requirements.txt
go build -o "$home/sim" ./cmd/weather-sim
env -i HOME="$home" PATH="$PATH" aws-emulator --port 0 --bind 127.0.0.1 --telemetry off --auth on >"$home/emulator.log" 2>&1 &
pids+=("$!")
if [[ ${1:-} == --test || ${1:-} == --native ]]; then
  "$python" local/check.py "$home" "$1"
  exit
fi
"$python" local/run.py "$home"
"$python" local/relay.py "$home" >"$home/relay.log" 2>&1 &
pids+=("$!")
"$python" local/grafana.py "$home" "$count" >"$home/grafana.log" 2>&1 &
grafana=$!
pids+=("$grafana")
if [[ ${1:-} != --no-sim ]]; then
  ./local-deploy.sh --publish &
  pids+=("$!")
fi
for i in {1..60}; do
  kill -0 "$grafana" 2>/dev/null || break
  if curl --noproxy '*' -fsS http://127.0.0.1:3000/api/dashboards/uid/weather-stations >/dev/null 2>&1; then
    echo "Grafana  http://127.0.0.1:3000/d/weather-stations/poland-c2b7-simulated-weather"
    echo "Allow for Firehose buffering and dashboard refresh. Ctrl+C discards the session."
    wait -n || true
    tail -n 5 "$home"/{grafana,relay,emulator}.log >&2
    exit 1
  fi
  sleep 1
done
tail -n 15 "$home/grafana.log" >&2
exit 1
