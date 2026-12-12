mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = { account_id = "123456789012" }
  }
}

variables {
  aws_account_id = "123456789012"
  alert_email    = "ops@example.invalid"
}

run "cold_path" {
  assert {
    condition     = length(aws_iot_topic_rule.weather.firehose) == 1 && length(aws_iot_topic_rule.weather.s3) == 0 && length(aws_s3_bucket_policy.tls) == 2
    error_message = "AWS must use native delivery and TLS-only buckets."
  }
  command = plan
  assert {
    condition     = length(aws_grafana_workspace.weather) == 0 && length(aws_iot_thing.station) == 0
    error_message = "No implicit Grafana charges or example stations."
  }
  assert {
    condition     = one(aws_s3_bucket_lifecycle_configuration.expiry["telemetry"].rule).filter[0].prefix == "errors/"
    error_message = "Never expire raw telemetry."
  }
  assert {
    condition     = aws_kinesis_firehose_delivery_stream.weather.extended_s3_configuration[0].buffering_size == 64 && aws_kinesis_firehose_delivery_stream.weather.extended_s3_configuration[0].buffering_interval == 60
    error_message = "Conversion requires the agreed buffering hints."
  }
  assert {
    condition     = aws_athena_workgroup.weather.configuration[0].enforce_workgroup_configuration && aws_athena_workgroup.weather.configuration[0].result_configuration[0].encryption_configuration[0].encryption_option == "SSE_S3"
    error_message = "Athena must enforce encrypted results."
  }
}

run "two_stations" {
  command = plan
  variables {
    grafana_admin_group_id = "12345678-1234-1234-1234-123456789012"
    stations = {
      warsaw-001 = { city = "warsaw", certificate_arn = "arn:aws:iot:eu-central-1:123456789012:cert/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }
      gdansk-001 = { city = "gdansk", certificate_arn = "arn:aws:iot:eu-central-1:123456789012:cert/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" }
    }
  }
  assert {
    condition     = length(aws_grafana_workspace.weather) == 1 && length(aws_iot_policy_attachment.station) == 2
    error_message = "Expected one workspace and two device policies."
  }
  assert {
    condition     = jsondecode(aws_iot_policy.station["warsaw-001"].policy).Statement[1].Resource == "arn:aws:iot:eu-central-1:123456789012:topic/weather/warsaw/warsaw-001/telemetry"
    error_message = "Station publish access must match its exact topic."
  }
}

run "reject_wildcard" {
  command = plan
  variables {
    stations = {
      station = { city = "*", certificate_arn = "arn:aws:iot:eu-central-1:123456789012:cert/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }
    }
  }
  expect_failures = [var.stations]
}

run "reject_emulator_account_in_aws_root" {
  command = plan
  variables {
    aws_account_id = "000000000000"
  }
  expect_failures = [var.aws_account_id]
}
