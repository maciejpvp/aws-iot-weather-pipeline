resource "aws_athena_workgroup" "weather" {
  name = local.name
  configuration {
    enforce_workgroup_configuration    = true
    publish_cloudwatch_metrics_enabled = true
    bytes_scanned_cutoff_per_query     = 1073741824
    result_configuration {
      output_location = "s3://${aws_s3_bucket.lake["athena-results"].bucket}/query-results/"
      encryption_configuration {
        encryption_option = "SSE_S3"
      }
    }
  }
}

resource "aws_athena_named_query" "current" {
  name      = "${local.name}-current"
  database  = aws_glue_catalog_database.weather.name
  workgroup = aws_athena_workgroup.weather.name
  query     = file("${path.module}/../dashboards/current.sql")
}

output "athena_workgroup" {
  value = aws_athena_workgroup.weather.name
}
