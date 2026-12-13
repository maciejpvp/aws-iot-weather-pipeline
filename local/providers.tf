variable "port" { type = number }
variable "relay" { type = bool }

locals {
  map_actions = []
  environment = "local"
  relay       = var.relay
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
    dynamodb   = local.endpoint
    iot        = local.endpoint
    firehose   = local.endpoint
    glue       = local.endpoint
    iam        = local.endpoint
    sts        = local.endpoint
    s3         = local.endpoint
    athena     = local.endpoint
    sns        = local.endpoint
    budgets    = local.endpoint
    cloudwatch = local.endpoint
    logs       = local.endpoint
  }
}

resource "aws_iam_role_policy" "relay" {
  count = local.relay ? 1 : 0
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
