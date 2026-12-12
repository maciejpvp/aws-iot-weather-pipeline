# WeatherIoT

Simulate weather stations, stream readings over MQTT and explore temperature, humidity, pressure and wind speed in Grafana. The local demo uses 3,000 [Polish locations](local/README.md#station-data) and synthetic weather. You can run it without an AWS account.

On AWS, [Terraform](infra/) configures AWS IoT Core to send readings to Amazon Data Firehose. Firehose writes partitioned, Snappy-compressed Parquet files to S3. Athena queries them using the Glue Data Catalog and can serve an optional Amazon Managed Grafana workspace. See the [architecture](ARCHITECTURE.md) for the data model and design decisions.

To preview a single JSON reading with Go 1.24+ and no MQTT connection, run this from the repository root.

```sh
go run ./cmd/weather-sim
```

Use `-simulate` for repeated weather readings from one station with its own AWS certificate. Use `-fleet` for the Polish station inventory with a shared gateway identity. Both modes accept `-interval` in seconds (default 120) and `-once`. Omit the endpoint to preview JSON lines, for example `go run ./cmd/weather-sim -fleet -count 3 -once`.

## Run Poland locally

On Linux x86_64 install [AWS Emulator](https://docs.aws.amazon.com/emulator/latest/userguide/getting-started.html), AWS CLI v2, Terraform 1.10–1.x, Python 3.10+, uv, curl, tar unzip and Go 1.24+. Run from the repository root.

```sh
./local-deploy.sh
```

Open [Grafana on localhost](http://127.0.0.1:3000/d/weather-stations/poland-c2b7-simulated-weather) once the command prints the URL. The launcher downloads checksum-pinned Grafana OSS and the official Athena plugin on first use, starts an isolated emulator, applies Terraform to the emulator and publishes 3,000 synthetic readings every two minutes. Allow a few minutes for provisioning, Firehose buffering and the first dashboard refresh. Keep the command running. Ctrl+C or `./local-deploy.sh --stop` from another terminal discards the session, including its credentials and state. No AWS login is required.

```sh
STATIONS=500 INTERVAL=90 ./local-deploy.sh   # smaller continuous run
./local-deploy.sh --no-sim                 # infrastructure, relay and dashboard only
# In another terminal, with --no-sim running
./local-deploy.sh --publish --once
```

The simulator uses real Polish locality coordinates and synthetic conditions. A single local MQTT gateway publishes to all station topics over one connection. The emulator's IoT rule writes its projected JSON to a staging prefix and a local relay forwards those bytes to Firehose. AWS uses per-station certificates and the native direct action. [Local details and verification](local/README.md) cover the emulator gaps, separate native probe and integration tests.

## Validate and plan for AWS

Use Terraform 1.10 or later in the 1.x series. Keep the [AWS 6.8.0 provider](https://registry.terraform.io/providers/hashicorp/aws/6.8.0/docs) lockfile under version control. Run from the repository root.

```sh
terraform -chdir=infra init
terraform -chdir=infra fmt -check -recursive
terraform -chdir=infra validate
terraform -chdir=infra test
```

Tests use a mocked AWS provider and plan-only runs. For an AWS plan use an existing, dedicated deployment role via your AWS profile. Limit role passing to the stack's IoT, Firehose and Grafana roles. Check the target account and edit the example values before planning.

```sh
export AWS_PROFILE=weather-dev
aws sts get-caller-identity
terraform -chdir=infra workspace show
cp -n infra/terraform.tfvars.example infra/dev.tfvars
# Set aws_account_id to the intended account and replace example inputs.
terraform -chdir=infra plan -var-file=dev.tfvars
```

Terraform maps the `default` workspace to the `dev` environment. Do not create a separate `dev` workspace because it would target the same resource names with a different state. Use `terraform -chdir=infra workspace new prod` once for production, then `workspace select prod` and a separate `prod.tfvars`. Use a different account or region for prod because both need the fixed Glue name `weather.telemetry`. State is local and separate per workspace. Protect state, backups and plans on encrypted storage with restricted access. Never commit them or real credentials.

The provider checks the caller against the required `aws_account_id` and rejects the emulator account. Use a clean AWS shell without custom endpoint overrides. Check the workspace, account, plan and costs before any separately approved AWS apply. The local runner never selects an AWS workspace.

## Station access

Create each private key outside Terraform and register its public certificate in the target account and region. Use a unique active AWS IoT certificate per station without other policies granting broader access. Supply only certificate ARNs. An empty station map provisions no device access.

Use the `mqtt_endpoint` output over mutual TLS on port 8883, the exact station ID as MQTT client ID and QoS 1 on `weather/{city}/{stationId}/telemetry`. Send the JSON from [the ingestion specification](ARCHITECTURE.md#1-ingestion--aws-iot-core) with a new stable event ID per measurement, reused for retries. The rule takes the city and station ID from the topic, ignoring those fields in the payload. To publish after an authorized deployment, supply the endpoint and matching station key pair.

```sh
go run ./cmd/weather-sim -endpoint "$(terraform -chdir=infra output -raw mqtt_endpoint):8883" \
  -city warsaw -station warsaw-001 -cert /path/to/station.crt -key /path/to/station.key
```

Each invocation creates a new event. For other locations also pass `-latitude` and `-longitude`. The client checks the server against system roots or an explicit `-ca` file.

## Delivery, costs and alarms

- Firehose buffers up to a nominal 64 MiB or 60 seconds. [Format conversion](https://docs.aws.amazon.com/firehose/latest/dev/record-format-conversion.html) uses Parquet's internal Snappy compression. Arrival partitions use UTC through 2099. Telemetry has no expiry. Conversion errors expire after 30 days and Athena results after 7 days.
- Confirm the SNS email subscription after deployment. CloudWatch alarms cover rule errors, JSON parsing, conversion failures, S3 delivery, data older than 300 seconds in Firehose and failed Athena DML. Missing metrics alone do not trigger alerts. Logs expire after 30 days.
- Athena enforces encrypted results and a 1 GiB per-query scan cutoff. The monthly budget emails at over 80% of account-wide actual costs (default budget USD 25). It includes unrelated resources and does not cap spending. No query cache is assumed.

## Grafana bootstrap

Grafana is disabled until you set `grafana_admin_group_id`. Check [regional support](https://docs.aws.amazon.com/general/latest/gr/grafana-service.html), [pricing](https://aws.amazon.com/grafana/pricing/) including the minimum editor charge, and IAM Identity Center access first. The specified group receives workspace admin rights. Assign viewers separately through IAM Identity Center and Managed Grafana.

After deployment, sign in at `grafana_endpoint`. The following steps need an authenticated workspace administrator. Terraform stores no Grafana tokens.

1. Enable the [Amazon Athena plugin](https://grafana.com/docs/plugins/grafana-athena-datasource/latest/configure/) from the workspace plugin catalog. Add the Amazon Athena data source with the workspace IAM role (AWS SDK default), deployment region, catalog `AwsDataCatalog`, database `weather` and the `athena_workgroup` output. Leave the output location empty so the enforced workgroup setting applies. Save and test.
2. Generate the dashboard using Python 3 and a deployed inventory with at least one station. Import `weather.json` in Grafana and select that Athena data source. Regenerate and reimport when the station roster changes.

```sh
terraform -chdir=infra output -json station_cities | python3 dashboards/build.py > weather.json
```

For offline inspection, pipe `echo '{"warsaw-001":"warsaw","gdansk-001":"gdansk"}'` into the same Python command. The five-minute refresh is independent of ingestion latency. Stats, map and comparison use the latest valid reading per station in the last five minutes. The table distinguishes stale readings from stations without a valid reading in the past hour. History uses the selected time range, extends the arrival partition scan by one hour for late delivery, and weights deduplicated measurements equally. Longer delays can require a wider scan.

## Live checks after a separately authorized deployment

Publish readings from both stations, repeat one event ID and try a conflicting payload city. Verify the wrong topic is denied and the correct topic wins in Athena. Inspect the UTC S3 partition and run the saved current query in the dedicated workgroup. Check that the newest fresh sample per station determines the city mean. Verify an incompatible numeric value reaches the conversion error prefix and inspect the Firehose log and alarms. Confirm dashboard filters, stale handling and scan sizes in Athena query history.
