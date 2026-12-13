# Local development

For a standalone demonstration use [the quick start](../README.md#try-the-map-without-aws). For MQTT integration on Linux install AWS Emulator, AWS CLI v2, Terraform 1.10–1.x, Python 3.10+, uv, Go 1.24+, Node 22.12+ and npm. Run from the repository root.

```sh
./local-deploy.sh --plan                   # isolated emulator plan only
./local-deploy.sh                          # apply locally and start 15,000 European stations
STATIONS=500 INTERVAL=90 ./local-deploy.sh # alternative smaller session
./local-deploy.sh --no-sim                 # start without publisher
./local-deploy.sh --publish --once          # another terminal, with --no-sim running
./local-deploy.sh --stop
```

Open [the map](http://127.0.0.1:3000). Allow for the first relay batch, one minute of aggregation and a browser refresh. Use WebGL 2 and internet access for OpenFreeMap. The emulator builds history as observations arrive. The global weather simulation is exclusive to the standalone preview. A station ages out of the current view after five minutes without a fresh reading. Its previous readings stay on the timeline for up to one hour. Keep one publisher per session because the gateway has a fixed client ID. Use Ctrl+C or `--stop` to discard the private session. The Python environment remains in ignored `.local/`.

[launch.py](launch.py) owns the subprocesses. [run.py](run.py) creates a disposable home, checks for emulator account 000000000000 and assembles a fresh Terraform root from an explicit list of shared files. It uses [loopback provider settings](providers.tf) and [local IoT routing](routing.tf). The [AWS rule](../infra/routing.tf) and local rule share the [MQTT projection](../infra/iot.tf), DynamoDB schema and archive. When adding a shared Terraform file, include it in `terraform_root`.

[relay.py](relay.py) forwards IoT rule output from S3 staging to the local Go receiver and to Firehose. Successful deliveries are deleted from staging. Retries can duplicate archive records. The standalone preview requires none of these services.

The Go server executes the same DynamoDB queries, aggregation and page handler as the Lambdas. It substitutes a timer for EventBridge and local HTTP for API Gateway. Local access is anonymous. Do not expose port 3000 externally. The dedicated fleet certificate tests one connection with many sensors. Verify individual device policies, Cognito, Lambda invocation and IAM separately in AWS.

## Simulation

`STATIONS` selects 1–30,000 simulated devices. The default 15,000 includes the original 3,000 Polish devices and 12,000 additional sensors. The simulator interleaves the Polish network with rounds through the other cities, starting with capitals. Smaller runs preserve the same station identities and positions. The local gateway is restricted to topics for `pl-*` and `eu-*` instruments.

The source is © [GeoNames](https://www.geonames.org/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). [poland.csv](../cmd/weather-sim/simulate/poland.csv) contains 3,000 sites from the [Poland extract](https://download.geonames.org/export/dump/PL.zip). The original urban layout distributes their IDs around 18 city centres. [europe.csv](../cmd/weather-sim/simulate/europe.csv) adds 286 other centres from [cities15000.zip](https://download.geonames.org/export/dump/cities15000.zip). The sample includes islands, microstates and parts of transcontinental countries. It uses geographic limits and approximate spacing, so territorial boundaries are illustrative. Slugs, elevations and coordinates come from the extract. Sectors, streets, sensor offsets and readings are synthetic. To update the checked-in sample, run `python3 scripts/europe.py /path/to/cities15000.zip` and verify the resulting coverage. Running the simulator requires no geographic download.

The [Go model](../cmd/weather-sim/simulate/simulate.go) combines seasonal and daily temperature cycles, a smaller seasonal range near the Atlantic, elevation, a moving low and a narrower band of cooler, moist air. Wind speed rises near fronts, humidity responds to cloud and daylight, and sensor exposure contributes small local variations. Humidity and frontal lift determine intermittent precipitation in mm/h. Event time and position determine all phases, so replay and MQTT simulation agree for the same site and timestamp. At startup the standalone preview calculates an hour of country summaries at one-minute intervals. It regenerates finer history only for requested branches. The simulator is illustrative and cannot forecast actual weather.

## Verification

```sh
python3 local/check_store.py  # isolated DynamoDB test, no Terraform
python3 scripts/check_map.py # requires running standalone demo, Python Playwright and Chromium
./local-deploy.sh --test     # separate two-certificate archive test with local Terraform apply
./local-deploy.sh --native   # archive probe without relay
```

The database test exercises duplicate writes, ordered history, incremental reads, batch publishing, pagination and a full 15,000-device snapshot with a Berlin street lookup. The browser check tests delayed responses, playback, layer switches, visible tiles, marker selection, wheel zoom, dragging, pinch and address navigation on desktop and mobile. A mocked relay configuration verifies that missing rain gauges remain distinguishable from dry conditions and no global weather requests are made. Set MAP_URL to use a different local port. Screenshots go to /tmp by default. The archive test checks MQTT identities in Athena, Parquet markers and malformed records in the error prefix.

The original integration probes on AWS Emulator 1.0.1046 found no delivery for native IoT → Firehose, incomplete IoT policy enforcement, and failed internal S3 writes with the SecureTransport deny. The emulator uses the staging relay and omits the two S3 deny policies. Clients still use verified TLS. Recheck the native probe after emulator upgrades.
