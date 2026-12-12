# Weather Telemetry Platform — AWS Architecture

## Goal

Build a managed AWS IoT analytics platform for weather stations. Implement only the cold path in the first version. Use Terraform for infrastructure, Go for the device simulator, and Amazon Managed Grafana for visualization. Do not introduce a custom application backend or frontend unless explicitly requested.

## Architecture

```mermaid
flowchart TD
    Device[Weather stations / Go simulator] -->|MQTT over TLS| Broker[IoT Core MQTT Broker]
    subgraph IoT[AWS IoT Core]
        Broker --> Rule[IoT Rules Engine]
    end
    Rule -->|Direct PUT| Firehose[Amazon Data Firehose]
    Firehose -->|Batched Parquet| S3[(S3 telemetry data lake)]
    Firehose -->|Failed records| Errors[S3 error prefix]
    Glue[AWS Glue Data Catalog] -. Schema .-> Firehose
    Glue -. Table metadata .-> Athena[Amazon Athena]
    Athena -->|Read telemetry| S3
    Athena -->|Query results| Results[(S3 query results)]
    Grafana[Amazon Managed Grafana] -->|Athena data source| Athena
    Users[Dashboard users] --> Grafana
```

Glue is a metadata dependency, not an ingestion stage. Athena queries S3 on demand; S3 does not push telemetry to Athena.

## 1. Ingestion — AWS IoT Core

- Use MQTT over TLS with device-specific X.509 certificates and least-privilege IoT policies.
- Register IoT Things for stations; scope publish permissions to each station's authorized topic and client ID.
- Topic: `weather/{city}/{stationId}/telemetry`.
- Use QoS 1 where appropriate; consumers must account for possible duplicate deliveries.
- Configure a native Firehose rule action and an IAM role allowing writes to the designated delivery stream. Configure rule error logging/action.
- Do not use Lambda or Kinesis Data Streams between IoT Core and Firehose.

Example IoT SQL:

```sql
SELECT *, topic(2) AS topic_city, topic(3) AS topic_station_id
FROM 'weather/+/+/telemetry'
```

Ensure topic and payload identity cannot conflict; use authorized topic identity as canonical or validate it. Keep the final schema consistent with the rule output.

Example payload (illustrative values):

```json
{
  "event_id": "warsaw-001-20261212T120000Z",
  "station_id": "warsaw-001",
  "city": "warsaw",
  "timestamp": "2026-12-12T12:00:00Z",
  "latitude": 52.2297,
  "longitude": 21.0122,
  "temperature": 25.4,
  "humidity": 64.0,
  "pressure": 1013.2,
  "wind_speed": 12.5
}
```

Units: Celsius, relative humidity percent, hPa, km/h. Event timestamps are UTC ISO 8601. Generate a unique stable event ID for each measurement, including across retries.

## 2. Delivery — Amazon Data Firehose

- Source: Direct PUT; destination: S3.
- Native JSON-to-Parquet format conversion using Glue Data Catalog schema, with Snappy compression.
- Initial buffering hints: 64 MiB / 60 seconds; confirm compatibility with the chosen provider and conversion settings. These are hints, not a latency guarantee.
- Use time-based S3 prefixes and a separate error output prefix.
- Enable CloudWatch error logging and IAM permissions for S3, Glue and logging.
- Avoid dynamic partitioning by city initially; low-volume partitions would increase small-file overhead.

## 3. Storage — Amazon S3

Use separate private buckets for telemetry and Athena query results. Names must be globally unique.

```text
weather-telemetry-<account>-<env>/
  telemetry/year=2026/month=12/day=12/hour=12/*.parquet
  errors/<error-type>/...
weather-athena-results-<account>-<env>/
  query-results/...
```

Configure Firehose custom prefix with arrival timestamp expressions and an error prefix with the Firehose error output type expression. Partition time is ingestion time (UTC), not device event time. Late arrivals must be considered when querying event-time ranges.

Enable public access blocks, server-side encryption, TLS-only access, and lifecycle rules. Proposed initial retention: telemetry retained indefinitely until a policy is agreed; query results expire after 7 days; error records after 30 days. Do not automatically delete telemetry without an explicit decision.

## 4. Metadata — AWS Glue Data Catalog

Create a Glue database `weather` and external table `telemetry` using Terraform. Configure Parquet format, S3 location and compatible schema for Firehose and Athena. Glue stores metadata, not telemetry.

| Column | Type |
|---|---|
| event_id | string |
| station_id | string |
| city | string |
| timestamp | string |
| latitude | double |
| longitude | double |
| temperature | double |
| humidity | double |
| pressure | double |
| wind_speed | double |
| topic_city | string |
| topic_station_id | string |

Partition columns: `year`, `month`, `day`, `hour` (strings). Configure Athena partition projection with matching ranges, zero padding and `storage.location.template` matching the Firehose prefix exactly. Do not include partition columns as ordinary payload columns. Verify the table works with Firehose format conversion. No Glue Crawlers, ETL Jobs or Schema Registry in v1.

## 5. Analytics — Amazon Athena

- Use a dedicated workgroup, enforce encrypted S3 query results and configure a per-query scan limit.
- Use partition predicates on every dashboard query to reduce scans. Filter by event timestamp separately.
- Use SQL for recent measurements, historical time series, city/station comparisons and min/max/avg aggregations.
- For current city conditions, select the latest valid measurement per station within a freshness window, then average across stations. Do not average all recent samples indiscriminately, as stations with different reporting rates would be weighted differently.
- Deduplicate by event ID where relevant. Handle stale stations and empty results explicitly.

Illustrative current city query (partition values shown for an example hour; generate the relevant partition predicates dynamically, including adjacent hours/days and allowed late arrival window):

```sql
WITH ranked AS (
  SELECT city, station_id, temperature, humidity,
         from_iso8601_timestamp("timestamp") AS event_time,
         row_number() OVER (
           PARTITION BY city, station_id
           ORDER BY from_iso8601_timestamp("timestamp") DESC, event_id DESC
         ) AS rn
  FROM weather.telemetry
  WHERE year = '2026' AND month = '12' AND day = '12' AND hour = '12'
    AND from_iso8601_timestamp("timestamp") >= current_timestamp - INTERVAL '5' MINUTE
    AND from_iso8601_timestamp("timestamp") <= current_timestamp
)
SELECT city, avg(temperature) AS avg_temperature,
       avg(humidity) AS avg_humidity, count(*) AS active_stations,
       max(event_time) AS latest_measurement
FROM ranked WHERE rn = 1 GROUP BY city;
```

For historical charts, use time buckets appropriate to the selected range. Define whether historical averages represent measurements or equally weighted stations.

## 6. Presentation — Amazon Managed Grafana

Provision a workspace, configure supported authentication (e.g. IAM Identity Center), and grant a dedicated least-privilege data source role access to Athena workgroup, Glue metadata, telemetry S3 reads and query-results S3 operations. Configure the Athena data source plugin and provision dashboard JSON where practical.

Dashboard panels:

| Panel | Visualization |
|---|---|
| Current city temperature | Stat |
| Humidity / pressure / wind | Stat or gauge |
| Station locations and latest readings | Geomap |
| Historical temperature | Time series |
| City comparisons | Bar chart |
| Active/stale stations and last measurement | Table |

Dashboard variables: city, station and time range. Default refresh: 2–5 minutes. Show data freshness and missing/stale readings rather than presenting them as live. Use built-in Grafana styling and Canvas first; custom plugins are optional and depend on workspace support.

Assumption: authenticated dashboard, not a public consumer weather application. Confirm workspace authentication and access requirements before deployment.

## 7. Query cost / caching strategy

Do not add an external cache in v1. Use Parquet, partition pruning, reasonable refresh intervals and Athena query result reuse where supported and eligible. Queries containing nondeterministic time expressions may not qualify. Do not assume that Grafana query caching is included or enabled.

If repeated dashboard queries become costly, consider scheduled materialized aggregates stored in S3 or a dedicated serving layer (e.g. DynamoDB). This is a future optimization, not part of v1. Keep raw ingestion unchanged.

## 8. Security, observability and costs

- IAM: separate scoped roles for IoT rule, Firehose, Grafana and deployment.
- Never commit device private keys, credentials, Grafana tokens or Terraform secrets; protect Terraform state. Prefer provisioning device private keys outside Terraform state.
- CloudWatch: monitor IoT rule failures, Firehose delivery failures/data freshness and Athena query metrics. Configure alarms and SNS notifications where useful.
- AWS Budgets: cost alerts; budgets are not a hard spending cap.
- Managed Grafana can introduce recurring user/workspace-related costs even for small telemetry volumes; verify regional availability and pricing before enabling it.
- No custom VPC, NAT Gateway or application servers are required for the proposed public AWS service endpoints.

## 9. Terraform implementation

Suggested layout for a new repository; if an existing repository is present, follow its conventions rather than restructuring unnecessarily.

```text
infrastructure/
  modules/
    iot/
    firehose/
    storage/
    glue/
    athena/
    grafana/
    observability/
  environments/
    dev/
    prod/
simulator/
  cmd/
  internal/
  go.mod
dashboards/
  weather.json
ARCHITECTURE.md
```

Use pinned provider constraints and a lockfile, configurable region (suggested `eu-central-1`, subject to service availability), environment and resource naming. Separate environment state. Do not duplicate module logic. Keep outputs limited to useful non-secret identifiers and endpoints.

Implementation order:

1. S3 buckets and Glue schema/partition projection.
2. Firehose and its IAM permissions.
3. IoT Core rule and device access configuration.
4. Athena workgroup and query validation.
5. Grafana workspace, data source and dashboards.
6. CloudWatch, SNS and budgets.
7. Go simulator and end-to-end testing.

Use actual dependency references, avoiding unnecessary explicit `depends_on`. Verify current AWS and Terraform provider documentation for exact arguments and constraints. Run `terraform fmt`, `terraform init`, `terraform validate` and `terraform plan`; do not apply or provision billable infrastructure without explicit approval. If workspace/data source bootstrap needs an additional provider or authentication step, document it rather than hardcoding credentials.

## 10. Acceptance criteria

- Simulator publishes authorized MQTT measurements from multiple stations and cities.
- IoT rule delivers telemetry to Firehose without intermediate compute.
- Firehose produces readable Parquet files under expected time partitions and routes conversion failures to the error prefix.
- Athena reads new data without running a Glue crawler or manually registering partitions.
- Current-condition query uses latest fresh measurement per station; historical queries prune partitions.
- Grafana displays current and historical data with city/station filters and freshness indicators.
- Error monitoring, scoped IAM and cost controls are configured.
- Terraform validation and plan succeed, or any external blockers are documented.

## Explicitly out of scope (v1)

Kinesis Data Streams, Apache Flink, IoT SiteWise, Lambda processing, DynamoDB, Redis/ElastiCache, API Gateway, WebSocket live updates, Step Functions, custom frontend/backend, ECS, and a separate hot path.

Do not add these services merely for architectural completeness. The objective is a minimal, maintainable cold-path analytics platform. Freshness is near-real-time at best and depends on delivery buffering, query execution and dashboard refresh; no guaranteed end-to-end latency has been established.
