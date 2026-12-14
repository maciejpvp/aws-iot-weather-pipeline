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
    IoT --> Ingest[Go ingest Lambda]
    Ingest --> Raw[(DynamoDB observations)]
    Timer[EventBridge every minute] --> Aggregate[Go aggregate Lambda]
    Raw --> Aggregate
    Aggregate --> Pages[(DynamoDB map pages)]
    Browser[React map] --> Gateway[HTTP API Gateway]
    Browser --> Cognito
    Cognito -. JWT .-> Gateway
    Gateway --> API[Go API Lambda]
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

## Go packages

The [Lambda entry points](cmd/lambda/), [local server command](cmd/local/) and [simulator command](cmd/weather-sim/) wire their dependencies at startup. [Bootstrap](internal/bootstrap/) creates the DynamoDB client and passes it and the table name to [store](internal/store/).

[Weather](internal/weather/) defines and validates measurements. The [aggregation Lambda](cmd/lambda/aggregate/main.go) and local relay use one UTC timestamp at millisecond precision for `Store.Recent`, [`aggregate.Build`](internal/aggregate/aggregate.go) and `Store.Publish`. Only the first and last steps access DynamoDB. The [Lambda routes](cmd/lambda/api/routes.go) and [local HTTP server](internal/localserver/) share [map queries](internal/api/map.go), which accept either DynamoDB or the [demo timeline](internal/demo/) as a reader. The demo and the simulator use the same [weather model](internal/simulate/). Only the simulator command connects it to the [MQTT publisher](internal/device/).

## Map storage and computation

Callers wrap a validated `weather.Reading` in `store.RawObservation` for `Store.Record`. Given a complete `mapdata.Pages` snapshot, `Store.Publish` writes all `MapPage` records before updating the `MapManifest`. The manifest uses Go timestamps in memory and Unix milliseconds in DynamoDB. `Store.Read` returns a typed page or nil when absent. A version of zero selects the latest published generation. Only the [DynamoDB records](internal/store/records.go) define key formats, JSON fields, expiry times and the conditional update of the manifest.

| DynamoDB partition key | Sort key | Body | TTL target |
|---|---|---|---|
| `RAW#00` … `RAW#15` | padded epoch ms + station ID + event ID | Validated reading | Event + 30 min |
| `MAP#` | generation + page index | Countries and ungrouped cities | Generation + 61 min |
| `MAP#@PL` | generation + page index | Polish cities | Generation + 61 min |
| `MAP#@PL/warsaw` | generation + page index | Warsaw districts | Generation + 61 min |
| `MAP#@PL/warsaw/Śródmieście` | generation + page index | Streets | Generation + 61 min |
| `MAP#@PL/warsaw/Śródmieście/Marszałkowska` | generation + page index | Stations | Generation + 61 min |
| `MAP#latest` | `current` | Latest generation and ordered list of committed timestamps | Generation + 61 min |

1. [Ingest](cmd/lambda/ingest/) decodes and validates a projected message. `Store.Record` hashes the station ID across 16 partitions and writes an idempotent key. The map accepts events up to five minutes old and one minute ahead. The archive can retain late events.
2. The aggregation Lambda runs each minute. `Store.Recent` queries each shard by sort-key range and follows DynamoDB continuation keys. `aggregate.Build` selects the latest event for each station in `(T−5min, T]`. This freshness limit does not determine the timeline duration. Future samples wait until their event time. The larger event ID breaks timestamp ties. Different reporting rates never give a station extra weight.
3. At each level, compute count, centroid, geographic bounds, latest event time, mean/min/max temperature, mean humidity, pressure and wind speed. Average precipitation across reporting gauges only, including dry readings. Expose `rain: null` and `gauges: 0` when no gauge reports. Average east and north wind components separately using speed times sine and cosine of the bearing. Opposing winds may cancel even when mean scalar speed is high. Only fresh stations contribute to a snapshot. Older snapshots remain available until the history expires. Different station coverage across frames may influence the temperature change.
4. [Storage](internal/store/dynamo.go) writes sorted pages of up to 50 points (64 for the country overview) using batches of up to 25 items. Retry unprocessed writes before conditionally advancing the generation pointer. Only complete generations enter the timeline. The manifest tracks the latest 60 snapshots within one hour. TTL includes a one-minute grace period. The API reads strongly consistent items. TTL performs asynchronous housekeeping. Explicit time windows control membership even if expired raw items still exist.

## HTTP and display

The [HTTP API](infra/api.tf) serves the Vite build at `/` and `/assets/{file}` from the API Lambda package. Public `/api/config` contains only login metadata. Invited users sign in with Cognito authorization code and PKCE. The map route requires a JWT and the openid scope. Use same-origin requests. No AWS credentials are embedded in the site.

```text
GET /api/map
GET /api/map?parent=%40DE&history=1
GET /api/map?parent=%40PL%2Fwarsaw&page=0&history=1
GET /api/map?parent=%40PL%2Fwarsaw%2F%C5%9Ar%C3%B3dmie%C5%9Bcie&history=1&after=<epoch-ms>
GET /api/map?parent=...&page=1&version=<epoch-ms>
```

A snapshot contains UTC `at`, `points` with `name` and `current` statistics, and an optional `next` page index. Single-snapshot clients can pin a generation with `version`. The dashboard uses `history=1` for an ascending array of snapshots from one geographic page. `after` is an exclusive timestamp in milliseconds. It cannot be combined with `version`. A missing page at a historical timestamp has empty points. No new snapshots gives an empty array. Invalid input returns 400, an absent single page returns 404 and storage failures return 503.

[History reads](internal/store/history.go) fetch the manifest and use DynamoDB BatchGetItem for up to 60 exact page keys. The reader retries unprocessed keys and restores chronological order. The browser caches the hour for visited areas, with 15, 30 and 60 minute display ranges. It checks active branches every 30 seconds for newer generations only. Playback and layer switches use cached frames. When a new branch enters view, its initial request loads the retained hour for that page. Requests for branches that leave the viewport are cancelled. Cache eviction targets 36 recently used pages.

The [map camera](web/src/camera.ts) zooms continuously around the pointer or pinch midpoint. Aggregate bounds carry west, south, east and north coordinates of reporting sensors. As zoom increases, the browser resolves intersecting branches from countries to cities, districts, streets and stations, keeping coarser markers during loading. MapLibre GL JS and react-map-gl handle camera motion. The browser requests the [OpenFreeMap dark style](https://tiles.openfreemap.org/styles/dark), vector tiles, glyphs and sprites directly. This exposes the requested basemap areas to the tile provider. Weather data and login tokens stay on the application origin.

The [deck.gl overlay](web/src/Map.tsx) uses BitmapLayer for [inverse-distance interpolation](web/src/field.ts), TripsLayer for downwind trails and ScatterplotLayer with TextLayer for pickable measurements. Trail geometry follows the vector field. The animation clock advances independently of the timeline. Temperature colors use a global scale at low zoom and a local scale spanning the selected history near sensors. Changes compare each point with its first frame in the selected window. Missing baseline measurements give no delta. Sensor influence tapers with distance. In AWS and relay mode the weather overlay remains transparent beyond sensor coverage.

The standalone server advertises `globalModel` in its configuration. Only this mode supports `GET /api/field?z=4&x=8&y=5&at=<epoch-ms>`. The [Go model](internal/localserver/field.go) returns a synthetic Web Mercator grid for the requested minute. Cells are row-major tuples of temperature, east and north wind components and precipitation. Adjacent grids include shared edge samples. The [browser](web/src/tiles.ts) requests visible tiles at one zoom below the integer map zoom, wraps longitude, cancels obsolete loads and caches up to 180,000 samples keyed by tile and time. The change layer also requests the first frame of the selected interval. No additional AWS services are required.

The [alignment heuristic](web/src/weather.ts) uses a minimum 0.5°C difference between cities, at least 0.3°C warming in the cooler one, and a resultant wind of at least 15 km/h at the warmer one within 15° of the destination bearing. Among matches involving the selected city it chooses the strongest downwind component. These are display defaults. Inferring air-mass travel would require additional spatial and temporal evidence.

## Archive and operations

- Firehose uses native Direct PUT, Glue schema conversion, Snappy Parquet and 64 MiB / 60 s buffering hints. Private TLS-only S3 buckets store telemetry and encrypted Athena results. UTC arrival prefixes follow `telemetry/year=YYYY/month=MM/day=DD/hour=HH/`. Glue projects those partitions. Filter event time separately. See [current.sql](infra/current.sql).
- Raw telemetry has no automatic expiry. Failed conversions expire after 30 days, query results after seven. Athena enforces a 1 GiB per-query scan cutoff. Deployment roles, station access and Lambda roles are separate. CloudWatch monitors ingestion, delivery, Athena and Lambda errors. SNS and the account-wide budget send notifications. The budget does not cap charges.
- Read volume on the website depends on the selected page. Refresh cost depends on ingestion rate and parent count. At 15,000 stations reporting every two minutes a five-minute freshness window averages roughly 37,500 observations across all shards. The complete European fleet produces 5,695 pages per refresh. The standalone preview indexes station membership once, retains only the overview history and regenerates details by event time. The DynamoDB pipeline publishes every page in each generation. Widely dispersed stations can generate many more. Watch duration, throttling, consumed capacity and snapshot age before scaling. The refresh timeout is 55 seconds. If growth requires incremental processing, preserve the per-station weighting and publication contract.
- Keep the provider lockfile, private state and per-environment workspaces. Use plans for review. Do not run `terraform apply` against AWS without explicit approval.
