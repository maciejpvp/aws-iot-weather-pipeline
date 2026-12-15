locals {
  functions = {
    ingest = {
      dynamodb = {
        "RAW#*" = ["dynamodb:PutItem"]
      }
      memory_size = 256
      timeout     = 10
      environment = {}
    }
    aggregate = {
      dynamodb = {
        "RAW#*"      = ["dynamodb:Query"]
        "MAP#*"      = ["dynamodb:BatchWriteItem"]
        "MAP#latest" = ["dynamodb:GetItem", "dynamodb:PutItem"]
      }
      memory_size = 1024
      timeout     = 55
      environment = {}
    }
    api = {
      dynamodb = {
        "MAP#*" = ["dynamodb:GetItem", "dynamodb:BatchGetItem"]
      }
      memory_size = 256
      timeout     = 10
      environment = {
        ISSUER    = local.viewer_issuer
        CLIENT_ID = aws_cognito_user_pool_client.web.id
        DOMAIN    = "https://${aws_cognito_user_pool_domain.web.domain}.auth.${var.aws_region}.amazoncognito.com"
      }
    }
  }
}

resource "aws_cloudwatch_log_group" "function" {
  for_each = local.functions

  name              = "/aws/lambda/${local.name}-${each.key}"
  retention_in_days = 30
}

resource "aws_iam_role" "function" {
  for_each = local.functions

  name = "${local.name}-${each.key}"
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

  role = aws_iam_role.function[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat(
      [for key, actions in each.value.dynamodb : {
        Effect   = "Allow"
        Action   = actions
        Resource = aws_dynamodb_table.weather.arn
        Condition = {
          "ForAllValues:StringLike" = { "dynamodb:LeadingKeys" = [key] }
          Null                      = { "dynamodb:LeadingKeys" = "false" }
        }
      }],
      [{
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.function[each.key].arn}:*"
      }]
    )
  })
}

resource "aws_lambda_function" "weather" {
  for_each = local.functions

  function_name = "${local.name}-${each.key}"
  role          = aws_iam_role.function[each.key].arn

  filename         = "${path.module}/../bin/${each.key}.zip"
  source_code_hash = filebase64sha256("${path.module}/../bin/${each.key}.zip")

  handler       = "${each.key}.handler"
  runtime       = "python3.13"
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
  for_each = aws_lambda_function.weather

  alarm_name          = "${local.name}-${each.key}-errors"
  namespace           = "AWS/Lambda"
  dimensions          = { FunctionName = each.value.function_name }
  metric_name         = "Errors"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
}
