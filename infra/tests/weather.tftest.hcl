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
  command = plan

  assert {
    condition     = length(aws_iot_topic_rule.weather.firehose) == 1 && length(aws_iot_topic_rule.weather.s3) == 0 && length(aws_s3_bucket_policy.tls) == 2
    error_message = "AWS must use native delivery and TLS-only buckets."
  }
  assert {
    condition     = length(aws_iot_topic_rule.weather.lambda) == 1 && length(aws_iot_thing.station) == 0
    error_message = "Project readings to the map without creating implicit devices."
  }
  assert {
    condition     = one(aws_s3_bucket_lifecycle_configuration.expiry["telemetry"].rule).filter[0].prefix == "errors/"
    error_message = "Never expire raw telemetry."
  }
  assert {
    condition = alltrue([
      for bucket in aws_s3_bucket_public_access_block.lake :
      bucket.block_public_acls && bucket.ignore_public_acls && bucket.block_public_policy && bucket.restrict_public_buckets
    ]) && length(aws_s3_bucket_public_access_block.lake) == length(aws_s3_bucket.lake)
    error_message = "Block public access to every archive and query results bucket."
  }
  assert {
    condition     = aws_kinesis_firehose_delivery_stream.weather.extended_s3_configuration[0].buffering_size == 64 && aws_kinesis_firehose_delivery_stream.weather.extended_s3_configuration[0].buffering_interval == 60
    error_message = "Conversion requires the agreed buffering hints."
  }
  assert {
    condition     = aws_athena_workgroup.weather.configuration[0].enforce_workgroup_configuration && aws_athena_workgroup.weather.configuration[0].result_configuration[0].encryption_configuration[0].encryption_option == "SSE_S3"
    error_message = "Athena must enforce encrypted results."
  }
  assert {
    condition = (
      aws_cloudwatch_metric_alarm.weather["delivery"].comparison_operator == "LessThanThreshold" &&
      aws_cloudwatch_metric_alarm.weather["freshness"].comparison_operator == "GreaterThanThreshold"
    )
    error_message = "Alert when delivery success falls or delivery latency rises."
  }
}

run "two_stations" {
  command = plan
  variables {
    stations = {
      warsaw-001 = { city = "warsaw", certificate_arn = "arn:aws:iot:eu-central-1:123456789012:cert/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }
      gdansk-001 = { city = "gdansk", certificate_arn = "arn:aws:iot:eu-central-1:123456789012:cert/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" }
    }
  }
  assert {
    condition     = length(aws_iot_policy_attachment.station) == 2
    error_message = "Expected two device policies."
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

run "reject_foreign_certificate" {
  command = plan
  variables {
    stations = {
      station = { city = "warsaw", certificate_arn = "arn:aws:iot:eu-central-1:999999999999:cert/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }
    }
  }
  expect_failures = [var.stations]
}

run "reject_shared_certificate" {
  command = plan
  variables {
    stations = {
      first  = { city = "warsaw", certificate_arn = "arn:aws:iot:eu-central-1:123456789012:cert/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }
      second = { city = "gdansk", certificate_arn = "arn:aws:iot:eu-central-1:123456789012:cert/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }
    }
  }
  expect_failures = [var.stations]
}

run "reject_wrong_region" {
  command = plan
  variables {
    stations = {
      station = { city = "warsaw", certificate_arn = "arn:aws:iot:eu-west-1:123456789012:cert/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }
    }
  }
  expect_failures = [var.stations]
}

run "map" {
  command = plan
  assert {
    condition = (
      aws_lambda_function.weather["aggregate"].memory_size == 1024 &&
      aws_lambda_function.weather["aggregate"].timeout == 55 &&
      aws_lambda_function.weather["ingest"].memory_size == 256 &&
      aws_lambda_function.weather["api"].memory_size == 256
    )
    error_message = "Only the aggregator needs extra memory and must finish within the refresh interval."
  }
  assert {
    condition = (
      keys(aws_lambda_function.weather["api"].environment[0].variables) == tolist(["CLIENT_ID", "DOMAIN", "ISSUER", "TABLE"]) &&
      keys(aws_lambda_function.weather["ingest"].environment[0].variables) == tolist(["TABLE"]) &&
      keys(aws_lambda_function.weather["aggregate"].environment[0].variables) == tolist(["TABLE"])
    )
    error_message = "Only the API should receive Cognito settings alongside the table name."
  }
  assert {
    condition     = aws_dynamodb_table.weather.billing_mode == "PAY_PER_REQUEST" && aws_dynamodb_table.weather.ttl[0].enabled && aws_cloudwatch_event_rule.refresh.schedule_expression == "rate(1 minute)"
    error_message = "Serve temporary snapshots and refresh once per minute."
  }
  assert {
    condition = (
      aws_apigatewayv2_route.map.authorization_type == "JWT" &&
      aws_apigatewayv2_route.map.route_key == "GET /api/map" &&
      one(aws_apigatewayv2_route.map.authorization_scopes) == "openid" &&
      keys(aws_apigatewayv2_route.assets) == ["GET /", "GET /api/config", "GET /assets/{file}"] &&
      aws_cognito_user_pool.viewers.admin_create_user_config[0].allow_admin_create_user_only
    )
    error_message = "Only invited viewers can read the map."
  }
  assert {
    condition = { for name, config in local.functions : name => config.dynamodb } == {
      ingest = { "RAW#*" = ["dynamodb:PutItem"] }
      aggregate = {
        "RAW#*"      = ["dynamodb:Query"]
        "MAP#*"      = ["dynamodb:BatchWriteItem"]
        "MAP#latest" = ["dynamodb:GetItem", "dynamodb:PutItem"]
      }
      api = { "MAP#*" = ["dynamodb:GetItem", "dynamodb:BatchGetItem"] }
    }
    error_message = "Only ingest can write raw readings. Only aggregate can publish map pages and advance the manifest."
  }
}
