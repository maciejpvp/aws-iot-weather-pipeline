# Open Weather

An interactive weather map backed by an MQTT telemetry pipeline. A Go simulator feeds station readings into AWS, where three Python Lambdas ingest observations, publish map snapshots and serve the dashboard.

[Quick start](#quick-start) · [Architecture](#architecture) · [Cost estimate](#aws-cost-estimate) · [AWS setup](#aws-setup)

![Open Weather dashboard showing the European temperature map, Poland's measurements and the 60-minute timeline](docs/images/dashboard-europe.png)

| European demo fleet | Geographic coverage | Station cadence | Map snapshots | Browser polling | History |
| ---: | --- | ---: | ---: | ---: | ---: |
| 15,000 simulated stations | 304 cities across 58 countries and territories | 2 min | 1 min | 30 s per active page | 15, 30 or 60 min |

## Dashboard

| Explore | What you can see |
| --- | --- |
| Map layers | Temperature, precipitation in mm/h, temperature change and wind speed |
| Geographic detail | Country → city → district → street → station |
| Reading detail | Temperature, precipitation, wind, humidity, pressure and available history |
| Timeline | Play or scrub historical snapshots, then return to live |
| Display | Desktop and mobile layouts, light and dark themes, Polish and English |

<details>
<summary>Warsaw district view and mobile dashboard</summary>

| Warsaw · district detail | Mobile · map and reading details |
| --- | --- |
| <a href="docs/images/dashboard-warsaw.png"><img src="docs/images/dashboard-warsaw.png" width="650" alt="Light-mode dashboard with Śródmieście highlighted among Warsaw districts"></a> | <a href="docs/images/dashboard-mobile.png"><img src="docs/images/dashboard-mobile.png" width="200" alt="Mobile dashboard with a temperature map, timeline and expanded reading details"></a> |

</details>

Dashboard screenshots show simulated station data. See the [browser test harness](scripts/check_map.py) for the replay workflow.

## Architecture

| Laytrace · telemetry ingestion and archive | Laytrace · dashboard API path |
| --- | --- |
| <a href="docs/images/laytrace-telemetry.png"><img src="docs/images/laytrace-telemetry.png" width="750" alt="Laytrace IoT rule branching to the ingest Lambda and DynamoDB, and to Firehose, Glue and the S3 archive"></a> | <a href="docs/images/laytrace-dashboard-api.png"><img src="docs/images/laytrace-dashboard-api.png" width="230" alt="Laytrace CloudFront distribution, HTTP API Gateway, API Lambda and DynamoDB table"></a> |

| Workflow | Runtime path | Trigger |
| --- | --- | --- |
| Ingest | IoT Core → `ingest` Lambda → DynamoDB observations | MQTT publication |
| Publish map | EventBridge → `aggregate` Lambda → DynamoDB map pages and manifest | Every minute |
| Serve dashboard | CloudFront → private S3 for assets. Cognito handles viewer sign-in. | Page load and sign-in |
| Read map | CloudFront → HTTP API Gateway → `api` Lambda → DynamoDB | `GET /api/map` with a viewer JWT |
| Archive and query | IoT Core → Firehose → S3 Parquet. Firehose uses the Glue schema. Athena queries the archive. | MQTT publication or analyst query |
| Monitor | CloudWatch metrics and alarms → SNS email. AWS Budgets monitors spend. | Alarm or budget threshold |

Download the [interactive Laytrace report](docs/infrastructure/laytrace.html) and open it in a browser. Its synthetic Terraform baseline shows the architecture as **unchanged**. See [ARCHITECTURE.md](ARCHITECTURE.md) for the full data flow and storage model.

| Component | Implementation |
| --- | --- |
| Dashboard | React, TypeScript, Vite, MapLibre GL JS, deck.gl, Tailwind CSS and shadcn/ui |
| Station simulator | Go, MQTT over TLS, QoS 1 |
| Processing and API | Python 3.13 Lambda, DynamoDB on demand, API Gateway HTTP API |
| Deployment | Terraform. AWS uses OpenFreeMap and hosted Cognito login. The [local emulator](local/README.md#verification) uses bundled map boundaries, Cognito password authentication and an S3 relay to Firehose. |

## AWS cost estimate

USD per 30 days in `eu-central-1`, with CloudFront traffic in Europe and **1,000 monthly active viewers**.

| Stations | Before recurring allowances | With full recurring allowances |
| ---: | ---: | ---: |
| 2 | $19.02 | $1.63 |
| 100 | $40.68 | $21.34 |
| 1,000 | $185.70 | $160.24 |
| 3,000 | $428.98 | $400.01 |
| 15,000 | $1,557.91 | $1,525.24 |

These are scenario estimates. Session activity, Lambda duration, caching and Athena traffic are modeled inputs. Use **Cost scenarios** in Laytrace to vary stations and viewers independently, or see all 36 scenarios, formulas and rates in [cost-estimation.json](docs/infrastructure/cost-estimation.json). The native **Costs** panel uses the [six traced workflow assumptions](cost-assumptions.json).

## Quick start

Install the [AWS Emulator prerequisites](local/README.md) on Linux, then run from the repository root.

```sh
STATIONS=50 ./local-deploy.sh
```

Open the full private HTTPS link printed by the launcher in a WebGL 2 browser. Keep the link private. The first map snapshot can take about a minute, followed by up to 30 seconds for the browser to poll. Stop the session with Ctrl+C.

| Task | Command |
| --- | --- |
| Start the dashboard without publishing | `./local-deploy.sh --no-sim` |
| Publish one sweep from another terminal | `STATIONS=3 ./local-deploy.sh --publish --once` |
| Stop the emulator session | `./local-deploy.sh --stop` |
| Run the disposable end-to-end check | `./local-deploy.sh --test` |

### Simulator

| Output | Command |
| --- | --- |
| One manual observation | `go run ./cmd/weather-sim` |
| Default European fleet | `go run ./cmd/weather-sim -fleet -once` |
| Custom fleet size | `go run ./cmd/weather-sim -fleet -count 500 -once` |
| Polish urban fleet | `go run ./cmd/weather-sim -fleet -poland -urban -once` |

The simulator writes JSON when `-endpoint` is omitted. See the [MQTT device contract](ARCHITECTURE.md#device-contract) and [simulator data sources](local/README.md#simulation).

## Build and validate

| Prerequisites | Outputs |
| --- | --- |
| Go 1.24+, Node 22.12+, npm, Python 3.10+, Terraform 1.10–1.x | Vite dashboard in `bin/site/` and three Python 3.13 Lambda ZIPs in `bin/` |

```sh
go test ./...
go vet ./...
python3 -m unittest discover -s cmd/lambda
npm --prefix web ci
python3 scripts/build.py
terraform -chdir=infra init -lockfile=readonly
terraform -chdir=infra fmt -check -recursive
terraform -chdir=infra validate
terraform -chdir=infra test
```

See [browser and emulator verification](local/README.md#verification) for the remaining checks.

## AWS setup

Run the build before planning. Use a dedicated AWS role and set the real account ID, alert email and authorized station certificate ARNs in your private variables file.

```sh
export AWS_PROFILE=weather-dev
aws sts get-caller-identity
terraform -chdir=infra workspace show
cp -n infra/terraform.tfvars.example infra/dev.tfvars
# Fill in the example variables before planning.
terraform -chdir=infra plan -var-file=dev.tfvars
```

| Configuration | Details |
| --- | --- |
| Environment | Terraform `default` maps to dev. Use a separate account or region for `prod`. |
| Station access | `stations` is the complete inventory. Use one active regional IoT certificate per station and its station ID as MQTT client ID. |
| Viewer access | Invite viewers in the Cognito pool from `viewer_pool_id` and open the CloudFront `website_url`. |
| HTTP routes | Public `GET /api/config` for login configuration. Authenticated `GET /api/map` for the latest snapshot and history. |
| Alerts | Confirm the SNS email subscription and review the AWS Budgets threshold. |

Keep private keys, variables, Terraform state and saved plans out of Git. Configure private remote state and locking before sharing deployment access.

---

Diagrams generated by [Laytrace](https://github.com/maciejpvp/Laytrace).
