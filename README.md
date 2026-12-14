# WeatherIoT

An interactive world weather map with 15,000 simulated sensors in 304 cities across 58 countries and territories, including 3,000 sensors in Poland. The React and TypeScript dashboard uses MapLibre GL JS through react-map-gl, OpenFreeMap, deck.gl, Tailwind CSS and shadcn/ui. Go handles MQTT simulation, aggregation and the HTTP API. [Terraform](infra/) configures AWS. See [ARCHITECTURE.md](ARCHITECTURE.md) for the data model, assumptions and cost considerations.

The [interactive Laytrace report](docs/infrastructure/laytrace.html) shows an offline Terraform plan generated from the AWS configuration with an empty state and example inputs. Download the HTML and open it in a browser. The plan does not reflect deployed AWS resources.

## Try the map without AWS

Use Go 1.24+, Node 22.12+ and npm. From the repository root run

```sh
npm --prefix web ci
npm --prefix web run build
go run ./cmd/local
```

Open [the map](http://127.0.0.1:3000). Restart an older Go server after upgrading the API. If port 3000 is busy, use `go run ./cmd/local -port 3100` and open [port 3100](http://127.0.0.1:3100). The preview fills the last hour from the same model used by the MQTT simulator. The standalone preview also simulates a global background field. Weather and street placements are synthetic. The AWS and MQTT views only display weather from reporting sensors. Use a WebGL 2 browser with internet access for the [OpenFreeMap](https://openfreemap.org/quick_start/) basemap.

- Use **Świat** to fit the world and **Europa** to return. The target icon centres Poland. Scroll up to zoom in at the pointer, scroll down to zoom out, drag to pan, or pinch with two fingers. Click a marker or its label to inspect a location and use the details panel to zoom to the next level.
- Switch between temperature, precipitation in mm/h, temperature change and wind speed. The right-hand controls independently toggle shading, animated wind and IoT markers. Wind trails point downwind and use a visual speed scale. The animation starts paused if the browser requests reduced motion.
- Try **Niemcy → Berlin → Sektor 1 → Ulica 1 → station** or **Polska → Warszawa → Śródmieście → Marszałkowska → station**. The map loads the areas that enter the viewport. The selector includes places hidden to prevent label collisions. A loading skeleton appears while details arrive.
- Scrub the timeline, step through samples, or play the last 15, 30 or 60 minutes. Click the temperature chart to inspect a time. **Na żywo** returns to the latest observation. The selected timestamp stays in place while zooming.
- **Zmiana** compares the selected frame with the start of the displayed interval. The panel highlights wind alignment with warming at another site. It cannot establish how heat travelled.
- For hot reload run `npm --prefix web run dev` alongside the Go server. Vite proxies `/api` to loopback.

For the MQTT, AWS Emulator, DynamoDB, Firehose and Athena workflow see [local development](local/README.md). The local preview and emulator both bind to port 3000. Stop one before starting the other.

## Simulator

```sh
go run ./cmd/weather-sim
go run ./cmd/weather-sim -fleet -once
go run ./cmd/weather-sim -fleet -count 500 -once
go run ./cmd/weather-sim -simulate -interval 120 -city warsaw -station warsaw-001 \
  -district Śródmieście -street Marszałkowska -latitude 52.23 -longitude 21.01
```

Without an endpoint, the simulator prints JSON. The default manual sample accepts `-temperature`, `-rain` (mm/h) and `-wind-direction` (degrees clockwise from north, pointing **toward** the destination). Repeated simulation calculates its own values. The European fleet is the default for `-fleet` and `-fleet -urban`. Use `-count 1..30000` with the fleet or standalone server, e.g. `go run ./cmd/local -count 20000`. Select `-fleet -poland` for the previous Polish locality sample or `-fleet -poland -urban` for the 18 Polish city clusters. Both Polish modes default to 3,000 sites. The [data notes](local/README.md#simulation) explain the GeoNames selection and synthetic station locations. The fleet gateway is for the local emulator.

On AWS, use a unique active regional IoT certificate for each device. Keep keys outside Terraform and supply only certificate ARNs in `stations`. An empty map creates no device access. Set the MQTT client ID to the station ID and use QoS 1. After an approved deployment, add the following flags to the single-device command.

```sh
-endpoint "$(terraform -chdir=infra output -raw mqtt_endpoint):8883" \
-cert /path/to/station.crt -key /path/to/station.key
```

## Build and validate

The Python builder bundles the site with the API Lambda and writes three Linux/arm64 ZIPs under ignored `bin/`. Run it before Terraform plans and tests, including after changes to Go or the site. Python 3.10+ and Terraform 1.10–1.x are required.

```sh
go test ./...
go vet ./...
npm --prefix web ci
python3 scripts/build.py
terraform -chdir=infra init -lockfile=readonly
terraform -chdir=infra fmt -check -recursive
terraform -chdir=infra validate
terraform -chdir=infra test
```

Terraform tests plan with a mocked AWS provider. For local database and browser tests see [verification](local/README.md#verification).

## Plan for AWS

Use a dedicated deployment role. Verify the AWS account and region, remove emulator endpoint overrides, and review the plan and costs. The provider enforces the expected account. Never commit state, plans, credentials, private keys or real tfvars.

```sh
export AWS_PROFILE=weather-dev
aws sts get-caller-identity
terraform -chdir=infra workspace show
cp -n infra/terraform.tfvars.example infra/dev.tfvars
# Replace the example account, address and station entries.
terraform -chdir=infra plan -var-file=dev.tfvars
```

The `default` workspace maps to dev. The only other supported workspace is `prod`. Use a separate account or region for prod because Glue uses the fixed name `weather.telemetry` and both IoT rules would consume the same MQTT topics. The repository uses local state. Before sharing deployment access, arrange private remote state with locking and recovery for each environment.

Treat `stations` as the complete device inventory. Omitting it defaults to an empty map and can plan removal of every managed thing, policy and certificate attachment. The certificates themselves are managed outside Terraform. On an existing installation, remove obsolete workspace administration inputs from private tfvars and inspect all planned deletions before approval.

After deployment, invite users in the Cognito pool identified by `viewer_pool_id` and open `website_url`. Confirm the SNS email subscription. Verify anonymous map requests return 401, sign in, publish two authorized station events, and verify both data paths. Allow several refresh cycles to build a timeline. Check rejected topics, IAM restrictions, alarm delivery and actual DynamoDB consumption in AWS.
