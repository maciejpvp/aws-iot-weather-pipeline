variable "relay" { type = bool }

resource "aws_iam_role_policy" "relay" {
  count = var.relay ? 1 : 0
  role  = aws_iam_role.rule.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "s3:PutObject"
      Resource = "${aws_s3_bucket.lake["telemetry"].arn}/relay/*"
    }]
  })
}

resource "aws_iot_topic_rule" "weather" {
  name        = local.rule
  enabled     = true
  sql_version = "2016-03-23"
  sql         = local.telemetry_sql

  dynamic "firehose" {
    for_each = var.relay ? [] : [1]
    content {
      delivery_stream_name = aws_kinesis_firehose_delivery_stream.weather.name
      role_arn             = aws_iam_role.rule.arn
    }
  }

  dynamic "s3" {
    for_each = var.relay ? [1] : []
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

  depends_on = [aws_iam_role_policy.rule, aws_iam_role_policy.relay]
}
