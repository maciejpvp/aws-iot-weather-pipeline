# Local development

On Linux install AWS Emulator, AWS CLI v2, Terraform 1.10–1.x, Python 3.10+, uv, Go 1.24+, Node 22.12+ and npm. Run from the repository root. No AWS profile is needed.

```sh
./local-deploy.sh --plan                     # isolated emulator plan only
./local-deploy.sh --no-sim                   # leave running in terminal A
STATIONS=3 ./local-deploy.sh --publish --once # terminal B, one small fleet sweep
STATIONS=50 INTERVAL=90 ./local-deploy.sh --publish  # Ctrl+C stops only this publisher
./local-deploy.sh --stop                     # discard the session
```

Open the **complete private link** printed in terminal A. The dashboard starts empty. Allow a minute for EventBridge and up to 30 seconds for the next browser poll. A station ages out of the current view after five minutes. Earlier observations remain on the timeline for up to one hour. Use a WebGL 2 browser. The emulator serves the bundled country and city outlines through CloudFront.

Alternatively, `STATIONS=50 ./local-deploy.sh` starts the emulator and a separate simulator process together. The default fleet has 15,000 sensors. Start small when testing Lambda throughput. Keep one publisher per session because the fleet uses one mTLS certificate and MQTT client ID `weather-fleet`. The client sends QoS 1 messages to `weather/{city}/{stationId}/telemetry`. To run the same client directly while `--no-sim` is active, use

```sh
s=.local/session
go run ./cmd/weather-sim -fleet -count 3 -once \
  -endpoint "$(python3 -c 'import json; print(json.load(open(".local/session/outputs.json"))["mqtt_endpoint"])')" \
  -cert "$s/fleet.crt" -key "$s/fleet.key" -ca "$s"/.aws/emulator/*/ca.pem
```

Ctrl+C in terminal A or `--stop` stops the launcher’s children and removes the private session, including Terraform state, certificates, token, ZIPs and logs. A separately launched continuous publisher can be stopped with Ctrl+C in its own terminal. The Python environment remains in ignored `.local/venv`.

## TLS and API access

CloudFront serves HTTPS on a dedicated random loopback port. Open the launcher’s private link. In `.local/session/outputs.json`, `website_url` points to CloudFront and `api_url` points directly to API Gateway. CloudFront reads the Vite build from a private S3 bucket and proxies `/api/*` to the HTTP API without caching. No local web server or Vite process runs alongside the emulator.

The emulator generates a new CA for every session. Use the printed CA file in a temporary browser profile or verify the local certificate before accepting a browser exception for that loopback address. The private link carries a 24-hour Cognito access token in the URL fragment. The dashboard moves it into the tab’s session storage and removes the fragment. Reopen the full link in new tabs. Restart the disposable session after expiry. Keep the link and terminal output private.

```sh
s=.local/session
url=$(python3 -c 'import json; print(json.load(open(".local/session/outputs.json"))["website_url"])')
curl --cacert "$s"/.aws/emulator/*/ca.pem "$url/api/config"
curl --cacert "$s"/.aws/emulator/*/ca.pem -i "$url/api/map"   # 401
printf 'X-Weather-Token: Bearer %s\n' "$(cat "$s/access.token")" | \
  curl --cacert "$s"/.aws/emulator/*/ca.pem -H @- "$url/api/map?history=1"
```

[launch.py](launch.py) builds the simulator and runs [the shared builder](../scripts/build.py) into the session directory. [run.py](run.py) checks STS for account `000000000000` and assembles an isolated root from an explicit list of [infra](../infra/) files. The [provider](providers.tf) pins services to loopback and restricts the account. [Local overrides](emulator.tf) only change Cognito and JWT settings. [Local routing](routing.tf) supplies the archive switch and staging write permission for the [shared rule](../infra/routing.tf). Add new shared Terraform files to `terraform_root`.

## Simulation

`STATIONS` selects 1–30,000 simulated devices. The default 15,000 includes the original 3,000 Polish devices and 12,000 additional sensors. The simulator interleaves the Polish network with rounds through the other cities, starting with capitals. Smaller runs preserve the same station identities and positions. The local gateway is restricted to topics for `pl-*` and `eu-*` instruments.

The source is © [GeoNames](https://www.geonames.org/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). [poland.csv](../internal/simulate/poland.csv) contains 3,000 sites from the [Poland extract](https://download.geonames.org/export/dump/PL.zip). The original urban layout distributes their IDs around 18 city centres. [europe.csv](../internal/simulate/europe.csv) adds 286 other centres from [cities15000.zip](https://download.geonames.org/export/dump/cities15000.zip). The sample includes islands, microstates and parts of transcontinental countries. It uses geographic limits and approximate spacing, so territorial boundaries are illustrative. Slugs, elevations and coordinates come from the extract. Sectors, streets, sensor offsets and readings are synthetic. To update the checked-in sample, run `python3 scripts/europe.py /path/to/cities15000.zip` and verify the resulting coverage. Running the simulator requires no geographic download.

The [Go model](../internal/simulate/simulate.go) combines seasonal and daily temperature cycles, a smaller seasonal range near the Atlantic, elevation, a moving low and a narrower band of cooler, moist air. Wind speed rises near fronts, humidity responds to cloud and daylight, and sensor exposure contributes small local variations. Humidity and frontal lift determine intermittent precipitation in mm/h. Event time and position determine all phases. The dashboard reads its history from the same Python API and DynamoDB page format as AWS. The simulator is illustrative and cannot forecast actual weather.

## Verification

```sh
python3 -m unittest discover -s cmd/lambda
python3 local/check_store.py  # disposable DynamoDB table, no Terraform
./local-deploy.sh --test      # fresh emulator, two device certificates, both paths
./local-deploy.sh --native    # same test without staging, fails on 1.0.1046
```

[The integration test](check.py) compares S3 objects and files served by CloudFront with the Vite build, verifies that API Gateway returns 404 for static files, checks the issuer, client and JWT enforcement, then publishes two identifiable readings via MQTT. It checks full raw observations in DynamoDB, waits for scheduled snapshots and checks station timestamps, temperature and rain through authenticated API Gateway requests. It also checks the IoT projection, Parquet markers, the malformed-record prefix and both event IDs and topic identities in Athena. It never directly invokes the Lambdas.

The database test exercises duplicate writes, conditional manifest updates, history, pagination and a full 15,000-device snapshot with a Berlin street lookup. It measures no MQTT throughput.

### Browser tests without an AWS account

With Go, Node, npm, Python and uv installed, run the following from the repository root.

```sh
npm --prefix web ci
python3 scripts/build.py
uv run --with playwright python -m playwright install chromium
uv run --with playwright python scripts/check_map.py
```

[The browser test](../scripts/check_map.py) loads `bin/site` directly through Playwright. It validates one Go simulator sweep with the Python ingest code, aggregates the readings and replays the snapshot at one-minute intervals through the API handler with mocked DynamoDB responses. The tests cover the emulator token link, a signed-in AWS session, both authorization headers, navigation, playback, missing gauges and mobile gestures. CloudFront, Cognito and map tiles are simulated in the browser test. Use `./local-deploy.sh --test` for the deployed emulator services.

### AWS Emulator 1.0.1046 probes

The following results were observed on Linux with authentication enabled, build `b781565`, on 2026-12-15. Repeat the probes after upgrading.

| Connection or feature | Observation and local treatment |
|---|---|
| Lambda runtime | Invocation of `provided.al2023` returned `InvalidRuntimeException`. A packaged executable could not run, and the Lambda HTTP client rejected a loopback Runtime Interface Emulator invocation URL as an unknown service. Both targets use the same Python 3.13 handlers and Vite assets. |
| IoT → Lambda → DynamoDB | Native. The rule invoked ingest and both projected observations appeared under `RAW#`. A write outside the permitted key prefix was denied. |
| EventBridge → Lambda | Native. Scheduled events invoked aggregate and advanced the manifest without any launcher timer. |
| CloudFront → S3 | Native. Signed requests served HTML and assets with the SecureTransport deny enabled. Anonymous S3 access to `index.html` returned 403. With UseOriginCacheControlHeaders, module requests carrying the browser’s `Origin` header failed with 403 `InvalidAccessKeyId`. CachingOptimized served the same files successfully. The integration test sends this header on asset requests. |
| CloudFront → API Gateway → Lambda | Native routing for configuration, history and map pages. CloudFront stripped `Authorization` from GETs even with AllViewerExceptHostHeader, causing 401. The same JWT in `X-Weather-Token` returned 200. This header and the matching authorizer identity source apply only to the emulator. AWS uses `Authorization`. |
| Cognito and JWT | Native pool, user, token and JWT validation. Missing and malformed tokens returned 401. The advertised hosted authorization URL returned 404 `UnknownService`. Password login issued only `aws.cognito.signin.user.admin`, rejected with 403 by the AWS route’s `openid` requirement. The emulator alone accepts the password-flow scope. This leaves hosted sign-in, PKCE, refresh and logout untested. |
| IoT device policies | Two separate certificates worked. A Warsaw certificate also delivered a Gdańsk-topic message to ingest. Do not infer topic isolation from this emulator. |
| IoT → Firehose | The native rule produced no telemetry after 136 seconds, while a malformed record submitted directly to Firehose reached the error prefix. The rule stages only the archive copy in `relay/`. [relay.py](relay.py) forwards projected bytes via PutRecordBatch and removes acknowledged keys. Retries can duplicate archive rows. |
| Firehose → S3 and Athena | Conversion and queries work natively. With the AWS SecureTransport deny applied, Firehose logged rejected writes and Athena failed to write query results. The local telemetry and query results buckets omit those two policies. Clients still verify TLS. The AWS root keeps both policies, native Firehose delivery, IAM conditions and hosted Cognito login. |
