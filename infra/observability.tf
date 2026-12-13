resource "aws_sns_topic" "alerts" {
  name = "${local.name}-alerts"
}

resource "aws_sns_topic_subscription" "alerts" {
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

resource "aws_cloudwatch_log_metric_filter" "rule_errors" {
  name           = "${local.name}-rule-errors"
  log_group_name = aws_cloudwatch_log_group.rule.name
  pattern        = ""
  metric_transformation {
    name      = "RuleErrors"
    namespace = "WeatherIoT/${local.environment}"
    value     = "1"
  }
}

locals {
  stream_dimensions = { DeliveryStreamName = aws_kinesis_firehose_delivery_stream.weather.name }
  alarms = {
    rule = {
      namespace           = aws_cloudwatch_log_metric_filter.rule_errors.metric_transformation[0].namespace
      metric              = aws_cloudwatch_log_metric_filter.rule_errors.metric_transformation[0].name
      dimensions          = {}
      statistic           = "Sum"
      threshold           = 0
      comparison_operator = "GreaterThanThreshold"
    }
    parse = {
      namespace           = "AWS/IoT"
      metric              = "ParseError"
      dimensions          = { RuleName = aws_iot_topic_rule.weather.name }
      statistic           = "Sum"
      threshold           = 0
      comparison_operator = "GreaterThanThreshold"
    }
    conversion = {
      namespace           = "AWS/Firehose"
      metric              = "FailedConversion.Records"
      dimensions          = local.stream_dimensions
      statistic           = "Sum"
      threshold           = 0
      comparison_operator = "GreaterThanThreshold"
    }
    delivery = {
      namespace           = "AWS/Firehose"
      metric              = "DeliveryToS3.Success"
      dimensions          = local.stream_dimensions
      statistic           = "Minimum"
      threshold           = 1
      comparison_operator = "LessThanThreshold"
    }
    freshness = {
      namespace           = "AWS/Firehose"
      metric              = "DeliveryToS3.DataFreshness"
      dimensions          = local.stream_dimensions
      statistic           = "Maximum"
      threshold           = 300
      comparison_operator = "GreaterThanThreshold"
    }
    query = {
      namespace           = "AWS/Athena"
      metric              = "TotalExecutionTime"
      dimensions          = { WorkGroup = aws_athena_workgroup.weather.name, QueryType = "DML", QueryState = "FAILED" }
      statistic           = "SampleCount"
      threshold           = 0
      comparison_operator = "GreaterThanThreshold"
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "weather" {
  for_each = local.alarms

  alarm_name          = "${local.name}-${each.key}"
  namespace           = each.value.namespace
  metric_name         = each.value.metric
  dimensions          = each.value.dimensions
  statistic           = each.value.statistic
  threshold           = each.value.threshold
  comparison_operator = each.value.comparison_operator
  period              = 300
  evaluation_periods  = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
}

resource "aws_budgets_budget" "monthly" {
  name         = "${local.name}-monthly"
  budget_type  = "COST"
  time_unit    = "MONTHLY"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.alert_email]
  }
}
