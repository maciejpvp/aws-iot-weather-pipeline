resource "aws_glue_catalog_database" "weather" {
  name = "weather"
}

locals {
  # Keep the existing Glue column order when updating the Parquet schema.
  telemetry_columns = [
    { name = "event_id", type = "string" },
    { name = "station_id", type = "string" },
    { name = "city", type = "string" },
    { name = "timestamp", type = "string" },
    { name = "latitude", type = "double" },
    { name = "longitude", type = "double" },
    { name = "temperature", type = "double" },
    { name = "humidity", type = "double" },
    { name = "pressure", type = "double" },
    { name = "wind_speed", type = "double" },
    { name = "topic_city", type = "string" },
    { name = "topic_station_id", type = "string" },
    { name = "district", type = "string" },
    { name = "street", type = "string" },
    { name = "wind_direction", type = "double" },
    { name = "rain_mm_h", type = "double" },
    { name = "country", type = "string" },
  ]
}

resource "aws_glue_catalog_table" "telemetry" {
  name          = "telemetry"
  database_name = aws_glue_catalog_database.weather.name
  table_type    = "EXTERNAL_TABLE"

  parameters = {
    EXTERNAL                    = "TRUE"
    classification              = "parquet"
    "projection.enabled"        = "true"
    "projection.year.type"      = "integer"
    "projection.year.range"     = "2026,2099"
    "projection.month.type"     = "integer"
    "projection.month.range"    = "1,12"
    "projection.month.digits"   = "2"
    "projection.day.type"       = "integer"
    "projection.day.range"      = "1,31"
    "projection.day.digits"     = "2"
    "projection.hour.type"      = "integer"
    "projection.hour.range"     = "0,23"
    "projection.hour.digits"    = "2"
    "storage.location.template" = "s3://${aws_s3_bucket.lake["telemetry"].bucket}/telemetry/year=$${year}/month=$${month}/day=$${day}/hour=$${hour}/"
  }

  dynamic "partition_keys" {
    for_each = ["year", "month", "day", "hour"]
    content {
      name = partition_keys.value
      type = "string"
    }
  }

  storage_descriptor {
    location      = "s3://${aws_s3_bucket.lake["telemetry"].bucket}/telemetry/"
    input_format  = "org.apache.hadoop.hive.ql.io.parquet.MapredParquetInputFormat"
    output_format = "org.apache.hadoop.hive.ql.io.parquet.MapredParquetOutputFormat"
    ser_de_info {
      serialization_library = "org.apache.hadoop.hive.ql.io.parquet.serde.ParquetHiveSerDe"
    }
    dynamic "columns" {
      for_each = local.telemetry_columns
      content {
        name = columns.value.name
        type = columns.value.type
      }
    }
  }
}

locals {
  glue_resources = [
    "arn:aws:glue:${local.region_arn}:catalog",
    aws_glue_catalog_database.weather.arn,
    aws_glue_catalog_table.telemetry.arn,
  ]
}
