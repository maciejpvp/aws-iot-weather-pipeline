# AWS Emulator 1.0.1046 accepts the Firehose action but never delivers it.
variable "relay" { type = bool }

locals {
  archive_staging = var.relay
}

resource "aws_iam_role_policy" "relay" {
  count = var.relay ? 1 : 0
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
