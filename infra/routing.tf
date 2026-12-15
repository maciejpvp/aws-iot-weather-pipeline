resource "aws_lambda_permission" "iot" {
  action         = "lambda:InvokeFunction"
  function_name  = aws_lambda_function.weather["ingest"].function_name
  principal      = "iot.amazonaws.com"
  source_account = local.account
  source_arn     = local.rule_arn
}

resource "aws_iot_topic_rule" "weather" {
  name        = local.rule
  enabled     = true
  sql_version = "2016-03-23"
  sql         = local.telemetry_sql

  lambda {
    function_arn = aws_lambda_function.weather["ingest"].arn
  }

  dynamic "firehose" {
    for_each = local.archive_staging ? [] : [1]
    content {
      delivery_stream_name = aws_kinesis_firehose_delivery_stream.weather.name
      role_arn             = aws_iam_role.rule.arn
    }
  }

  dynamic "s3" {
    for_each = local.archive_staging ? [1] : []
    content {
      bucket_name = aws_s3_bucket.lake["telemetry"].bucket
      key         = "relay/$${event_id}"
      role_arn    = aws_iam_role.rule.arn
    }
  }

  error_action {
    cloudwatch_logs {
      log_group_name = aws_cloudwatch_log_group.rule.name
      role_arn       = aws_iam_role.rule.arn
    }
  }

  depends_on = [aws_iam_role_policy.rule, aws_lambda_permission.iot]
}
