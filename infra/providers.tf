variable "aws_account_id" {
  description = "Expected AWS deployment account."
  type        = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id)) && var.aws_account_id != "000000000000"
    error_message = "Specify the real 12-digit AWS account ID."
  }
}

locals {
  environment     = terraform.workspace == "default" ? "dev" : terraform.workspace
  archive_staging = false
  tls_buckets     = aws_s3_bucket.lake
}

provider "aws" {
  region              = var.aws_region
  allowed_account_ids = [var.aws_account_id]
  default_tags { tags = local.tags }
}
