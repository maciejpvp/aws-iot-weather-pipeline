data "aws_caller_identity" "current" {
  lifecycle {
    precondition {
      condition     = contains(["default", "prod"], terraform.workspace)
      error_message = "Use the default workspace for dev or prod for production."
    }
  }
}

locals {
  tags = {
    Project     = "WeatherIoT"
    Environment = local.environment
    ManagedBy   = "Terraform"
  }

  account    = data.aws_caller_identity.current.account_id
  name       = "weather-${local.environment}"
  region_arn = "${var.aws_region}:${local.account}"
}
