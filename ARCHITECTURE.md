# Weather telemetry architecture

## Data flow

```mermaid
flowchart LR
    Station[MQTT device] -->|mTLS| IoT[IoT Core rule]
    IoT -->|Direct PUT| Firehose
    Glue -. schema .-> Firehose
    Firehose -->|Parquet| Lake[(S3)]
    Lake --> Athena
    Glue -. partitions .-> Athena
    Athena --> Results[(S3 results)]
    IoT --> Ingest[ingest Lambda]
    Ingest --> Raw[(DynamoDB observations)]
    Timer[EventBridge every minute] --> Aggregate[aggregate Lambda]
    Raw --> Aggregate
    Aggregate --> Pages[(DynamoDB map pages)]
    Browser[React map] --> CDN[CloudFront]
    CDN -->|Static files via OAC| Site[(Private S3 website bucket)]
    CDN -->|/api/* without caching| Gateway[HTTP API Gateway]
    Browser --> Cognito
    Cognito -. JWT .-> Gateway
    Gateway --> API[api Lambda]
    Pages --> API
```

The two DynamoDB boxes represent key families in one on-demand table. The archive is independent of map processing. An API request does no aggregation and has no access to raw observations, S3 or Athena.

## Device contract

Publish to `weather/{city}/{stationId}/telemetry`. Each device has its own X.509 certificate and exact client/topic policy. The IoT SQL projection derives city and station ID from the topic, preserving topic aliases for archive audits. Each station has a stable, globally unique ID and a fixed address. Coordinates and address labels are device-supplied metadata. Validate or provision them separately before relying on them for official geographic attribution.

```json
{
  "event_id": "warsaw-001-20261212T120000Z",
  "station_id": "warsaw-001",
  "country": "PL",
  "city": "warsaw",
  "district": "Śródmieście",
  "street": "Marszałkowska",
  "timestamp": "2026-12-12T12:00:00Z",
  "latitude": 52.2297,
  "longitude": 21.0122,
  "temperature": 19,
  "humidity": 64,
  "pressure": 1013.2,
  "wind_speed": 12.5,
  "wind_direction": 145,
  "rain_mm_h": 0.6
}
```

Use UTC RFC 3339 event time and reuse the event ID, timestamp and payload across QoS 1 retries. Units are Celsius, percent relative humidity, hPa, km/h and degrees clockwise from north **toward** the destination. Convert meteorological source bearings with `(from + 180) % 360`. Devices must send district, street and wind direction for the map. The optional `rain_mm_h` is instantaneous precipitation intensity in mm/h. Other missing numeric observations are rejected on ingestion. Legacy Parquet columns remain in place and the new fields are appended.

The optional `country` field uses a two-letter uppercase code. It adds a country group above cities. A leading `@` in the map key separates these groups from legacy city slugs. Readings without this field retain their original city-first paths.

## Deployment and runtime

[Terraform](infra/) defines the application, including [IoT routing](infra/routing.tf), [Lambda roles and schedule](infra/map.tf) and [API routes and authorization](infra/api.tf). [The builder](scripts/build.py) produces the same three Python 3.13 packages for both environments. Each contains its handler and [DynamoDB helpers](cmd/lambda/storage.py). The Vite build is a separate artifact published to the [website bucket](infra/website.tf). The runtime supplies boto3 and the execution role. Existing Go Lambda ZIPs must be rebuilt before planning the runtime change.

AWS Emulator 1.0.1046 rejected `provided.al2023` on invocation. Its Lambda sandbox also rejected a request to a loopback Runtime Interface Emulator endpoint. The shared Python handlers run inside the deployed functions. The [Go MQTT simulator](cmd/weather-sim/) and [standalone demo](cmd/local/) share the [weather model](internal/simulate/). Only the demo uses [local HTTP](internal/localserver/), [synthetic history](internal/demo/) and its own refresh timer.

[Local deployment](local/README.md) assembles a private Terraform root with loopback endpoints and an emulator-only account guard. MQTT → IoT → ingest, EventBridge → aggregate and API Gateway → api all use native invocation. Only the archive action changes to IoT → S3 staging → [relay](local/relay.py) → Firehose. Only the archive and Athena results buckets omit the SecureTransport deny locally. The website bucket requires TLS in both environments. The local JWT authorizer checks the emulator issuer, client and password-flow scope. The emulator strips `Authorization` from CloudFront GET requests, so the loopback dashboard sends its JWT in `X-Weather-Token`. AWS retains `Authorization`, hosted login, PKCE, `openid` and all bucket policies.

## Map storage and computation

One snapshot uses one UTC timestamp at millisecond precision for the query window, every page and the manifest. The manifest contains Unix milliseconds. A missing version selects the latest published generation. Only a complete generation can advance the manifest.

| DynamoDB partition key | Sort key | Body | TTL target |
|---|---|---|---|
| `RAW#00` … `RAW#15` | padded epoch ms + station ID + event ID | Validated reading | Event + 30 min |
| `MAP#` | generation + page index | Countries and ungrouped cities | Generation + 61 min |
| `MAP#@PL` | generation + page index | Polish cities | Generation + 61 min |
| `MAP#@PL/warsaw` | generation + page index | Warsaw districts | Generation + 61 min |
| `MAP#@PL/warsaw/Śródmieście` | generation + page index | Streets | Generation + 61 min |
| `MAP#@PL/warsaw/Śródmieście/Marszałkowska` | generation + page index | Stations | Generation + 61 min |
| `MAP#latest` | `current` | Latest generation and ordered list of committed timestamps | Generation + 61 min |

1. [Ingest](cmd/lambda/ingest.py) validates a projected message. The function uses FNV-1a to assign a station to one of 16 partitions and writes an idempotent key. The map accepts events up to five minutes old and one minute ahead. The archive can retain late events.
2. The aggregation Lambda runs each minute. [The aggregator](cmd/lambda/aggregate.py) queries each shard by sort-key range and follows DynamoDB continuation keys. It selects the latest event for each station in `(T−5min, T]`. This freshness limit does not determine the timeline duration. Future samples wait until their event time. The larger event ID breaks timestamp ties. Different reporting rates never give a station extra weight.
3. At each level, compute count, centroid, geographic bounds, latest event time, mean/min/max temperature, mean humidity, pressure and wind speed. Average precipitation across reporting gauges only, including dry readings. Expose `rain: null` and `gauges: 0` when no gauge reports. Average east and north wind components separately using speed times sine and cosine of the bearing. Opposing winds may cancel even when mean scalar speed is high. Only fresh stations contribute to a snapshot. Older snapshots remain available until the history expires. Different station coverage across frames may influence the temperature change.
4. [The publisher](cmd/lambda/aggregate.py) writes sorted pages of up to 50 points (64 for the country overview) using batches of up to 25 items. Retry unprocessed writes before conditionally advancing the generation pointer. Only complete generations enter the timeline. The manifest tracks the latest 60 snapshots within one hour. TTL includes a one-minute grace period. The API reads strongly consistent items. TTL performs asynchronous housekeeping. Explicit time windows control membership even if expired raw items still exist.

## HTTP and display

[CloudFront](infra/website.tf) serves `index.html` at `/` and the hashed Vite assets at `/assets/*`. The S3 REST origin uses signed Origin Access Control requests. Public access is blocked and only this distribution receives a bucket policy grant to read objects. Terraform uploads assets before the index. Browsers revalidate the index. CloudFront uses a one-second minimum TTL for static files and can cache hashed assets for one year.

CloudFront sends `/api/*` to the regional [HTTP API](infra/api.tf) over HTTPS, forwards query parameters and viewer headers except Host, and disables response caching. The only gateway routes are `GET /api/config` and `GET /api/map`. Cognito uses the CloudFront root for callbacks and logout. Public `/api/config` contains only login metadata. On AWS, invited users sign in with Cognito authorization code and PKCE. The AWS map route requires a JWT and the openid scope. Use same-origin requests. No AWS credentials are embedded in the site.

```text
GET /api/map
GET /api/map?parent=%40DE&history=1
GET /api/map?parent=%40PL%2Fwarsaw&page=0&history=1
GET /api/map?parent=%40PL%2Fwarsaw%2F%C5%9Ar%C3%B3dmie%C5%9Bcie&history=1&after=<epoch-ms>
GET /api/map?parent=...&page=1&version=<epoch-ms>
```

A snapshot contains UTC `at`, `points` with `name` and `current` statistics, and an optional `next` page index. Single-snapshot clients can pin a generation with `version`. The dashboard uses `history=1` for an ascending array of snapshots from one geographic page. `after` is an exclusive timestamp in milliseconds. It cannot be combined with `version`. A missing page at a historical timestamp has empty points. No new snapshots gives an empty array. Invalid input returns 400, an absent single page returns 404 and storage failures return 503.

[History reads](cmd/lambda/api.py) fetch the manifest and use DynamoDB BatchGetItem for up to 60 exact page keys. The reader retries unprocessed keys and restores chronological order. The browser caches the hour for visited areas, with 15, 30 and 60 minute display ranges. It checks active branches every 30 seconds for newer generations only. Playback and layer switches use cached frames. When a new branch enters view, its initial request loads the retained hour for that page. Requests for branches that leave the viewport are cancelled. Cache eviction targets 36 recently used pages.

The [map camera](web/src/camera.ts) zooms continuously around the pointer or pinch midpoint. Aggregate bounds carry west, south, east and north coordinates of reporting sensors. As zoom increases, the browser resolves intersecting branches from countries to cities, districts, streets and stations, keeping coarser markers during loading. MapLibre GL JS and react-map-gl handle camera motion. The local mock draws the bundled geographic boundaries with no third-party requests. In production the browser requests [OpenFreeMap](https://tiles.openfreemap.org/planet) vector tiles and glyphs directly using a [local style](web/src/basemap.ts). This exposes the requested basemap areas to the tile provider. Weather data and login tokens stay on the application origin.

[Selection boundaries](web/src/Areas.tsx) use local GeoJSON. The [country outlines](web/areas/countries.geojson) cover 58 fleet countries and territories, simplified from [Natural Earth 1:50m](https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-admin-0-countries-2/) with Svalbard and Jan Mayen separated from Norway and Gibraltar from Overture. The [local outlines](web/areas/cities.geojson) cover 301 cities or municipalities and nine districts in Warsaw and Gdańsk. These simplified extracts of [Overture Maps divisions](https://docs.overturemaps.org/guides/divisions/) (2026-11-18.0, © OpenStreetMap contributors, [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)) match the fleet's geographic paths. Greater London combines the 32 boroughs and the City of London. The city file loads at city zoom. Longyearbyen, Shalkar, Visby, synthetic sectors and other paths without a matching outline use marker selection only. Bounds in the weather API describe sensor coverage and are never drawn as administrative borders.

City and district outlines fade in as their projected diameter grows from 28 to 48 pixels. Only the selected area gets a stroke. At intermediate scales its caption moves above the northern edge. After updating the local outlines, run `python3 scripts/city_sizes.py` to rebuild the [size index](web/areas/city-sizes.json).

The [deck.gl overlay](web/src/Map.tsx) uses BitmapLayer for [inverse-distance interpolation](web/src/field.ts), TripsLayer for downwind trails and ScatterplotLayer with TextLayer for measurements. [Hit testing](web/src/mapSites.ts) prioritizes the nearest dot, then the label, then the underlying MapLibre polygon. Trail geometry follows the vector field. The animation clock advances independently of the timeline. All four fields use fixed scales and perceptual color interpolation across zoom levels. During historical exploration the browser pins the selected window while continuing to poll for the latest observations. Changes compare each point with its first frame in the selected window. Missing baseline measurements give no delta. Sensor influence tapers with distance. On AWS and AWS Emulator the weather overlay remains transparent beyond sensor coverage.

The standalone server advertises `globalModel` in its configuration. The default preview uses only the mock sensor pages. The optional `?model=global` preview also requests `GET /api/field?z=4&x=8&y=5&at=<epoch-ms>`. The [Go model](internal/localserver/field.go) returns a synthetic Web Mercator grid for the requested minute. Cells are row-major tuples of temperature, east and north wind components and precipitation. Adjacent grids include shared edge samples. The [browser](web/src/tiles.ts) requests visible tiles at one zoom below the integer map zoom, wraps longitude, cancels obsolete loads and caches up to 180,000 samples keyed by tile and time. The change layer also requests the first frame of the selected interval. No additional AWS services are required.

The [alignment heuristic](web/src/weather.ts) uses a minimum 0.5°C difference between cities, at least 0.3°C warming in the cooler one, and a resultant wind of at least 15 km/h at the warmer one within 15° of the destination bearing. Among matches involving the selected city it chooses the strongest downwind component. These are display defaults. Inferring air-mass travel would require additional spatial and temporal evidence.

## Archive and operations

- On AWS, Firehose uses native Direct PUT, Glue schema conversion, Snappy Parquet and 64 MiB / 60 s buffering hints. Private TLS-only S3 buckets store telemetry and encrypted Athena results. UTC arrival prefixes follow `telemetry/year=YYYY/month=MM/day=DD/hour=HH/`. Glue projects those partitions. Filter event time separately. See [current.sql](infra/current.sql).
- Raw telemetry has no automatic expiry. Failed conversions expire after 30 days, query results after seven. Athena enforces a 1 GiB per-query scan cutoff. Deployment roles, station access and Lambda roles are separate. CloudWatch monitors ingestion, delivery, Athena and Lambda errors. SNS and the account-wide budget send notifications. The budget does not cap charges.
- Read volume on the website depends on the selected page. Refresh cost depends on ingestion rate and parent count. At 15,000 stations reporting every two minutes a five-minute freshness window averages roughly 37,500 observations across all shards. The complete European fleet produces 5,695 pages per refresh. The standalone preview indexes station membership once, retains only the overview history and regenerates details by event time. The DynamoDB pipeline publishes every page in each generation. Widely dispersed stations can generate many more. Watch duration, throttling, consumed capacity and snapshot age before scaling. The refresh timeout is 55 seconds. If growth requires incremental processing, preserve the per-station weighting and publication contract.
- Keep the provider lockfile, private state and per-environment workspaces. Use plans for review. Do not run `terraform apply` against AWS without explicit approval.
