variable "port" { type = number }

locals {
  environment = "local"
  endpoint    = "https://127.0.0.1:${var.port}"
  # Both Firehose and Athena internal writes fail with the SecureTransport deny.
  tls_buckets = {}
}

provider "aws" {
  region              = var.aws_region
  allowed_account_ids = ["000000000000"]
  s3_use_path_style   = true
  default_tags { tags = local.tags }
  endpoints {
    cloudfront   = local.endpoint
    lambda       = local.endpoint
    apigatewayv2 = local.endpoint
    apigateway   = local.endpoint
    cognitoidp   = local.endpoint
    events       = local.endpoint
    dynamodb     = local.endpoint
    iot          = local.endpoint
    firehose     = local.endpoint
    glue         = local.endpoint
    iam          = local.endpoint
    sts          = local.endpoint
    s3           = local.endpoint
    athena       = local.endpoint
    sns          = local.endpoint
    budgets      = local.endpoint
    cloudwatch   = local.endpoint
    logs         = local.endpoint
  }
}

output "bucket" { value = aws_s3_bucket.lake["telemetry"].bucket }
output "stream" { value = aws_kinesis_firehose_delivery_stream.weather.name }

# One local load generator publishes the synthetic fleet. Real devices still
# use the per-station policy in infra/iot.tf.
variable "gateway_certificate" {
  type    = string
  default = null
}

resource "aws_iot_policy" "fleet" {
  count = var.gateway_certificate == null ? 0 : 1
  name  = "${local.name}-fleet"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "iot:Connect", Resource = "${local.iot_arn}:client/weather-fleet" },
      { Effect = "Allow", Action = "iot:Publish", Resource = ["${local.iot_arn}:topic/weather/*/pl-*/telemetry", "${local.iot_arn}:topic/weather/*/eu-*/telemetry"] }
    ]
  })
}

resource "aws_iot_policy_attachment" "fleet" {
  count  = length(aws_iot_policy.fleet)
  policy = aws_iot_policy.fleet[0].name
  target = var.gateway_certificate
}

output "map_table" { value = aws_dynamodb_table.weather.name }
output "viewer_client_id" { value = aws_cognito_user_pool_client.web.id }
output "website_bucket" { value = aws_s3_bucket.website.bucket }
