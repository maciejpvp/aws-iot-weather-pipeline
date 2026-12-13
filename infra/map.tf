locals {
  functions = {
    ingest = {
      actions     = ["dynamodb:PutItem"]
      prefix      = "RAW#*"
      memory_size = 256
      timeout     = 10
      environment = {}
    }
    aggregate = {
      actions     = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:BatchWriteItem", "dynamodb:PutItem"]
      prefix      = "*"
      memory_size = 1024
      timeout     = 55
      environment = {}
    }
    api = {
      actions     = ["dynamodb:GetItem", "dynamodb:BatchGetItem"]
      prefix      = "MAP#*"
      memory_size = 256
      timeout     = 10
      environment = {
        ISSUER    = "https://${aws_cognito_user_pool.viewers.endpoint}"
        CLIENT_ID = aws_cognito_user_pool_client.web.id
        DOMAIN    = "https://${aws_cognito_user_pool_domain.web.domain}.auth.${var.aws_region}.amazoncognito.com"
      }
    }
  }
  map_actions = [aws_lambda_function.weather["ingest"].arn]
}

resource "aws_cloudwatch_log_group" "function" {
  for_each          = local.functions
  name              = "/aws/lambda/${local.name}-${each.key}"
  retention_in_days = 30
}

resource "aws_iam_role" "function" {
  for_each = local.functions
  name     = "${local.name}-${each.key}"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "function" {
  for_each = local.functions
  role     = aws_iam_role.function[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = each.value.actions
        Resource = aws_dynamodb_table.weather.arn
        Condition = {
          "ForAllValues:StringLike" = { "dynamodb:LeadingKeys" = [each.value.prefix] }
        }
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.function[each.key].arn}:*"
      }
    ]
  })
}

resource "aws_lambda_function" "weather" {
  for_each = local.functions

  function_name = "${local.name}-${each.key}"
  role          = aws_iam_role.function[each.key].arn

  filename         = "${path.module}/../bin/${each.key}.zip"
  source_code_hash = filebase64sha256("${path.module}/../bin/${each.key}.zip")

  handler       = "bootstrap"
  runtime       = "provided.al2023"
  architectures = ["arm64"]
  memory_size   = each.value.memory_size
  timeout       = each.value.timeout

  environment {
    variables = merge(
      { TABLE = aws_dynamodb_table.weather.name },
      each.value.environment
    )
  }

  depends_on = [aws_iam_role_policy.function]
}

resource "aws_lambda_permission" "iot" {
  action         = "lambda:InvokeFunction"
  function_name  = aws_lambda_function.weather["ingest"].function_name
  principal      = "iot.amazonaws.com"
  source_account = local.account
  source_arn     = "${local.iot_arn}:rule/${local.rule}"
}

resource "aws_cloudwatch_event_rule" "refresh" {
  name                = "${local.name}-refresh"
  schedule_expression = "rate(1 minute)"
}

resource "aws_lambda_permission" "refresh" {
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.weather["aggregate"].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.refresh.arn
}

resource "aws_cloudwatch_event_target" "refresh" {
  rule       = aws_cloudwatch_event_rule.refresh.name
  arn        = aws_lambda_function.weather["aggregate"].arn
  depends_on = [aws_lambda_permission.refresh]
}

resource "aws_cloudwatch_metric_alarm" "function" {
  for_each            = local.functions
  alarm_name          = "${local.name}-${each.key}-errors"
  namespace           = "AWS/Lambda"
  dimensions          = { FunctionName = aws_lambda_function.weather[each.key].function_name }
  metric_name         = "Errors"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
}
