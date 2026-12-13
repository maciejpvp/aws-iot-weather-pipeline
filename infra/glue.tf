resource "aws_glue_catalog_database" "weather" {
  name = "weather"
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
      for_each = ["event_id", "station_id", "city", "timestamp", "latitude", "longitude", "temperature", "humidity", "pressure", "wind_speed", "topic_city", "topic_station_id", "district", "street", "wind_direction", "rain_mm_h", "country"]
      content {
        name = columns.value
        type = contains(["latitude", "longitude", "temperature", "humidity", "pressure", "wind_speed", "wind_direction", "rain_mm_h"], columns.value) ? "double" : "string"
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
