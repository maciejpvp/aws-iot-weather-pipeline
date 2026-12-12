data "aws_caller_identity" "current" {}

locals {
  tags       = { Project = "WeatherIoT", Environment = local.environment, ManagedBy = "Terraform" }
  account    = data.aws_caller_identity.current.account_id
  name       = "weather-${local.environment}"
  region_arn = "${var.aws_region}:${local.account}"
}
