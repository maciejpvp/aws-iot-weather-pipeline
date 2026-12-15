# Open Weather

An interactive world weather map with 15,000 simulated sensors in 304 cities across 58 countries and territories, including 3,000 sensors in Poland. The React and TypeScript dashboard uses MapLibre GL JS through react-map-gl, OpenFreeMap, deck.gl, Tailwind CSS and shadcn/ui. Go runs the MQTT simulator and standalone preview. Shared Python Lambdas ingest, aggregate and serve the map on AWS and AWS Emulator. [Terraform](infra/) configures AWS. See [ARCHITECTURE.md](ARCHITECTURE.md) for the data model, assumptions and cost considerations.

The [interactive Laytrace report](docs/infrastructure/laytrace.html) shows an offline Terraform plan generated from the AWS configuration with an empty state and example inputs. Download the HTML and open it in a browser. The plan does not reflect deployed AWS resources.

## Try the map without AWS

Use Go 1.24+, Node 22.12+ and npm. From the repository root run

```sh
npm --prefix web ci
npm --prefix web run build
go run ./cmd/local
```

Open [the map](http://127.0.0.1:3000). Restart an older Go server after upgrading the API. If port 3000 is busy, use `go run ./cmd/local -port 3100` and open [port 3100](http://127.0.0.1:3100). The preview fills the last hour from the same model used by the MQTT simulator. The default local mock serves synthetic sensor history through the Lambda-compatible `/api/map` interface and draws bundled boundaries offline. It needs WebGL 2 and no AWS credentials. Append `?model=global` to opt into the additional synthetic background field. The deployed AWS view uses [OpenFreeMap](https://openfreemap.org/quick_start/) for the basemap.

- Use **Świat** to fit the world and **Europa** to return. The target icon centres Poland. Scroll up to zoom in at the pointer, scroll down to zoom out, drag to pan, or pinch with two fingers. Hover over a marker or area to preview its outline. Click a marker, label or mapped area to inspect a location and use the details panel to zoom to the next level.
- Switch between temperature, precipitation in mm/h, temperature change and wind speed. The right-hand controls independently toggle shading, animated wind and IoT markers. Wind trails point downwind and use a visual speed scale. The animation starts paused if the browser requests reduced motion.
- Try **Niemcy → Berlin → Sektor 1 → Ulica 1 → station** or **Polska → Warszawa → Śródmieście → Marszałkowska → station**. The map loads the areas that enter the viewport. The selector includes places hidden to prevent label collisions. The inspector keeps existing observations visible while more detailed measurements load. On mobile, use **Szczegóły pomiaru** to collapse or expand the inspector.
- Scrub the timeline, step through samples, or play the last 15, 30 or 60 minutes. Click the temperature chart to inspect a time. **Na żywo** returns to the latest observation. The historical window stays fixed while zooming and receiving background updates. The color scale for each layer stays fixed across regions and zoom levels.
- **Zmiana** compares the selected frame with the start of the displayed interval. The panel highlights wind alignment with warming at another site. It cannot establish how heat travelled.
- For hot reload run `npm --prefix web run dev` alongside the Go server. Vite proxies `/api` to loopback.

## Run the deployed application on AWS Emulator

On Linux, install the [local prerequisites](local/README.md) and run these commands from the repository root.

```sh
./local-deploy.sh --no-sim                       # keep this terminal running
STATIONS=3 ./local-deploy.sh --publish --once   # in another terminal
./local-deploy.sh --stop                        # discard the session when finished
```

Open the **full private HTTPS link** printed by the launcher. It points to CloudFront on a random loopback port and includes the disposable viewer’s Cognito JWT in the URL fragment. Keep the link private. The emulator generates a session CA, so a browser may show a certificate warning. See [TLS and API access](local/README.md#tls-and-api-access). Allow a minute for EventBridge and up to 30 seconds for the dashboard poll. The dashboard starts with an empty history. Port 3000 is only used by the standalone preview.

The same Terraform definitions deploy all three Lambdas, a private S3 site behind CloudFront, API Gateway, Cognito, IoT, EventBridge, DynamoDB and the archive. On emulator 1.0.1046 the archive uses an S3 staging relay to Firehose and login uses Cognito password authentication. See the [integration results and limits](local/README.md#verification) for the other differences. Run `./local-deploy.sh --test` for a disposable two-certificate end-to-end check.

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

The builder writes the Vite site to `bin/site/` and three separate Python 3.13 Lambda ZIPs under ignored `bin/`. Terraform uploads the site to S3. Rebuild before Terraform plans and tests, especially when replacing older Go archives. The Lambda runtime supplies boto3. Python 3.10+ and Terraform 1.10–1.x are required.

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

After deployment, invite users in the Cognito pool identified by `viewer_pool_id` and open `website_url` (CloudFront). The `api_url` output points to the HTTP API, which only serves `GET /api/config` and `GET /api/map`. Confirm the SNS email subscription. Verify anonymous map requests return 401, sign in, publish two authorized station events, and verify both data paths. Allow several refresh cycles to build a timeline. Check rejected topics, IAM restrictions, alarm delivery and actual DynamoDB consumption in AWS.
