locals {
  rule    = "weather_${local.environment}"
  iot_arn = "arn:aws:iot:${local.region_arn}"
}

data "aws_iot_endpoint" "mqtt" {
  endpoint_type = "iot:Data-ATS"
}

resource "aws_iot_thing" "station" {
  for_each   = var.stations
  name       = each.key
  attributes = { city = each.value.city }
}

resource "aws_iot_thing_principal_attachment" "station" {
  for_each  = var.stations
  thing     = aws_iot_thing.station[each.key].name
  principal = each.value.certificate_arn

  lifecycle {
    precondition {
      condition     = startswith(each.value.certificate_arn, "${local.iot_arn}:cert/")
      error_message = "Station certificate must be in the deployment account."
    }
  }
}

resource "aws_iot_policy" "station" {
  for_each = var.stations
  name     = "${local.name}-${each.key}"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "iot:Connect"
        Resource = "${local.iot_arn}:client/${each.key}"
      },
      {
        Effect   = "Allow"
        Action   = "iot:Publish"
        Resource = "${local.iot_arn}:topic/weather/${each.value.city}/${each.key}/telemetry"
      }
    ]
  })
}

resource "aws_iot_policy_attachment" "station" {
  for_each = var.stations
  policy   = aws_iot_policy.station[each.key].name
  target   = aws_iot_thing_principal_attachment.station[each.key].principal
}

resource "aws_cloudwatch_log_group" "rule" {
  name              = "/aws/iot/${local.name}/errors"
  retention_in_days = 30
}

resource "aws_iam_role" "rule" {
  name = "${local.name}-rule"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "iot.amazonaws.com" }
      Action    = "sts:AssumeRole"
      Condition = {
        StringEquals = { "aws:SourceAccount" = local.account }
        ArnEquals    = { "aws:SourceArn" = "${local.iot_arn}:rule/${local.rule}" }
      }
    }]
  })
}

resource "aws_iam_role_policy" "rule" {
  role = aws_iam_role.rule.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "firehose:PutRecord"
        Resource = aws_kinesis_firehose_delivery_stream.weather.arn
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:DescribeLogStreams", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.rule.arn}:*"
      }
    ]
  })
}

resource "aws_iot_topic_rule" "weather" {
  name        = local.rule
  enabled     = true
  sql_version = "2016-03-23"
  sql         = <<-SQL
    SELECT event_id, topic(3) AS station_id, topic(2) AS city, timestamp,
           latitude, longitude, temperature, humidity, pressure, wind_speed, wind_direction, rain_mm_h, district, street, country,
           topic(2) AS topic_city, topic(3) AS topic_station_id
    FROM 'weather/+/+/telemetry'
  SQL

  dynamic "lambda" {
    for_each = local.map_actions
    content {
      function_arn = lambda.value
    }
  }
  dynamic "firehose" {
    for_each = local.relay ? [] : [1]
    content {
      delivery_stream_name = aws_kinesis_firehose_delivery_stream.weather.name
      role_arn             = aws_iam_role.rule.arn
    }
  }
  dynamic "s3" {
    for_each = local.relay ? [1] : []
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
  depends_on = [aws_iam_role_policy.rule]
}

output "mqtt_endpoint" {
  value = data.aws_iot_endpoint.mqtt.endpoint_address
}
