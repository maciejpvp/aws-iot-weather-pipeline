# Local development

[Launch commands](../README.md#run-poland-locally) · [AWS architecture](../ARCHITECTURE.md)

## What runs

`local-deploy.sh` owns the processes. It starts the installed AWS Emulator on a free loopback port with request signing enabled, a fresh home and telemetry disabled. This keeps other local emulator sessions untouched. The local Grafana server binds only to 127.0.0.1 on port 3000 with anonymous Viewer access. Anyone with access to that port can read local data. Do not expose it externally. The default map may fetch public basemap tiles in your browser.

| Component | Responsibility |
|---|---|
| [run.py](run.py) | Bootstrap certificates, verify emulator STS, prepare the shared root, run Terraform init, validate, plan and apply, then write non-secret outputs and exit. |
| [Go simulator](../cmd/weather-sim/) | Publish QoS 1 readings over mutual TLS on each station's topic. The gateway has one local certificate and MQTT connection. It simulates thousands of sensors without creating thousands of device credentials or testing thousands of concurrent connections. |
| [relay.py](relay.py) | Read the exact IoT SQL output from `relay/<event_id>`, batch up to 500 records into Firehose, and delete only successful staging objects. A retry can cause duplicates. |
| [grafana.py](grafana.py) | Provision Grafana OSS and the [official Athena data source](https://grafana.com/docs/plugins/grafana-athena-datasource/latest/configure/) using the emulator URL, CA and signing keys. Queries go directly to Athena. No simulated query backend or alternate database runs. |

A private `.local/session` holds the active state, logs and keys. The launcher's separate Python environment and binary downloads stay in ignored `.local/`. The temporary Terraform root links to shared resources and dashboards, copies the provider lockfile and uses [local provider settings](providers.tf) in place of AWS settings. AWS-only provider and backend configuration belong in `infra/providers.tf`. The AWS root keeps its resource addresses, state locations and workspace conventions. The launcher never loads AWS tfvars or a real AWS profile. It verifies the emulator account and pins every service to loopback.

For a separate publisher use `./local-deploy.sh --no-sim`, then run `STATIONS=3000 INTERVAL=120 ./local-deploy.sh --publish` in another terminal. Keep one publisher per session because the gateway has a fixed client ID. Use the same station count for deployment and simulation. The dashboard refreshes once per minute. A station becomes stale after five minutes. The table shows stations seen within one hour. The active fleet count ignores filters so you can compare coverage with the total configured by `STATIONS`. The city and station filters list values Athena has within the dashboard time range. The map, charts, readings and means honor these filters.

## Station data

[poland.csv](../cmd/weather-sim/simulate/poland.csv) contains 3,000 synthetic sites based on the [GeoNames Poland extract](https://download.geonames.org/export/dump/PL.zip), © [GeoNames](https://www.geonames.org/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The sample uses populated places across a geographic grid, favors larger localities within cells, normalizes names into topic slugs and substitutes zero for unavailable elevations. These are unrelated to any official station network. The model combines seasonal and daily cycles, latitude, local elevation, a moving weather front and persistent site variation. It does not retrieve live conditions.

## Verification and limits

```sh
./local-deploy.sh --test     # independent two-certificate Go MQTT integration test
./local-deploy.sh --native   # same probe without relay, expected to fail on 1.0.1046
```

Both tests use disposable sessions separate from the dashboard. They check exact event IDs and topic identity in Athena, Parquet markers and a malformed direct record reaching the Firehose conversion error prefix. No valid reading is injected directly. After emulator upgrades, require the native test to pass before removing the relay.

Observed with AWS Emulator 1.0.1046 and AWS provider 6.8.0 in eu-central-1.

- **IoT** accepted the native Firehose action but delivered neither test event. The [rules engine](https://github.com/aws/aws-emulator/blob/a55c379d846592343398ca4744c4036ad03114a3/services/service-com-amazonaws-iot-awsiotservice/src/state/rules_engine.rs#L55-L80) lists this action as unimplemented. A Warsaw certificate could also publish to a Gdańsk topic despite the exact policy. Verify device authorization separately on AWS.
- **S3** rejected internal Firehose and Athena writes with the TLS-only policy. Only the emulator omits these two denies. Clients still use verified TLS.
- **Athena** reads emulator Firehose Parquet via Glue. For known-valid simulator timestamps the renderer unwraps TRY, uses the dashboard range end for current time, replaces GREATEST with scalar max and returns timestamps directly instead of TO_ISO8601. Large inline VALUES inventories failed in emulator SQL. The fleet view uses recent telemetry instead. The standard AWS dashboard and SQL remain available unchanged.
- **Grafana** runs locally as Grafana OSS 13.4.0 with the Athena plugin 3.4.3. This tests browser rendering and the real data source. Managed Grafana login, IAM, production SQL, cost controls and monitoring require [separately approved AWS verification](../README.md#live-checks-after-a-separately-authorized-deployment).
