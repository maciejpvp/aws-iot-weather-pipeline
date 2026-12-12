locals {
  grafana_count = var.grafana_admin_group_id == null ? 0 : 1
}

resource "aws_iam_role" "grafana" {
  count = local.grafana_count
  name  = "${local.name}-grafana"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "grafana.amazonaws.com" }
      Action    = "sts:AssumeRole"
      Condition = {
        StringEquals = { "aws:SourceAccount" = local.account }
        ArnLike      = { "aws:SourceArn" = "arn:aws:grafana:${local.region_arn}:/workspaces/*" }
      }
    }]
  })
}

resource "aws_iam_role_policy" "grafana" {
  count = local.grafana_count
  role  = aws_iam_role.grafana[0].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["athena:GetWorkGroup", "athena:StartQueryExecution", "athena:StopQueryExecution", "athena:GetQueryExecution", "athena:GetQueryResults", "athena:GetQueryResultsStream"]
        Resource = aws_athena_workgroup.weather.arn
      },
      {
        Effect   = "Allow"
        Action   = ["athena:ListWorkGroups", "athena:ListDataCatalogs"]
        Resource = "*"
      },
      {
        Effect   = "Allow"
        Action   = ["athena:GetDataCatalog", "athena:ListDatabases", "athena:GetDatabase", "athena:ListTableMetadata", "athena:GetTableMetadata"]
        Resource = "arn:aws:athena:${local.region_arn}:datacatalog/AwsDataCatalog"
      },
      {
        Effect   = "Allow"
        Action   = ["glue:GetDatabase", "glue:GetDatabases", "glue:GetTable", "glue:GetTables", "glue:GetPartitions", "glue:GetPartition", "glue:BatchGetPartition"]
        Resource = local.glue_resources
      },
      {
        Effect   = "Allow"
        Action   = ["s3:GetBucketLocation", "s3:ListBucket"]
        Resource = [for bucket in aws_s3_bucket.lake : bucket.arn]
      },
      {
        Effect   = "Allow"
        Action   = "s3:GetObject"
        Resource = "${aws_s3_bucket.lake["telemetry"].arn}/telemetry/*"
      },
      {
        Effect   = "Allow"
        Action   = "s3:ListBucketMultipartUploads"
        Resource = aws_s3_bucket.lake["athena-results"].arn
      },
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"]
        Resource = "${aws_s3_bucket.lake["athena-results"].arn}/query-results/*"
      }
    ]
  })
}

resource "aws_grafana_workspace" "weather" {
  count                    = local.grafana_count
  name                     = local.name
  account_access_type      = "CURRENT_ACCOUNT"
  authentication_providers = ["AWS_SSO"]
  permission_type          = "CUSTOMER_MANAGED"
  role_arn                 = aws_iam_role.grafana[0].arn
  grafana_version          = "10.4"
  configuration            = jsonencode({ plugins = { pluginAdminEnabled = true } })
}

resource "aws_grafana_role_association" "admins" {
  count        = local.grafana_count
  workspace_id = aws_grafana_workspace.weather[0].id
  role         = "ADMIN"
  group_ids    = [var.grafana_admin_group_id]
}

output "grafana_endpoint" {
  value = one(aws_grafana_workspace.weather[*].endpoint)
}

output "station_cities" {
  value = { for id, station in var.stations : id => station.city }
}
