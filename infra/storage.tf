locals {
  buckets = {
    telemetry      = { prefix = "errors/", days = 30 }
    athena-results = { prefix = "query-results/", days = 7 }
  }
}

resource "aws_s3_bucket" "lake" {
  for_each = local.buckets
  bucket   = "weather-${each.key}-${local.account}-${local.environment}"

  lifecycle {
    precondition {
      condition     = contains(["default", "prod"], terraform.workspace)
      error_message = "Use the default workspace for dev or prod for production."
    }
  }
}

resource "aws_s3_bucket_public_access_block" "lake" {
  for_each                = aws_s3_bucket.lake
  bucket                  = each.value.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "lake" {
  for_each = aws_s3_bucket.lake
  bucket   = each.value.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_policy" "tls" {
  for_each = local.tls_buckets
  bucket   = each.value.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [each.value.arn, "${each.value.arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })
}

resource "aws_s3_bucket_lifecycle_configuration" "expiry" {
  for_each = local.buckets
  bucket   = aws_s3_bucket.lake[each.key].id
  rule {
    id     = "expire-${each.key}-auxiliary-data"
    status = "Enabled"
    filter { prefix = each.value.prefix }
    expiration { days = each.value.days }
  }
}
