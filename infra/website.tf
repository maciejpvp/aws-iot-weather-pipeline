locals {
  site_dir = "${path.module}/../bin/site"
  site_types = {
    js      = "text/javascript"
    css     = "text/css"
    svg     = "image/svg+xml"
    geojson = "application/geo+json"
    woff2   = "font/woff2"
  }
  website_url = "https://${aws_cloudfront_distribution.website.domain_name}"
}

# CloudFront signs requests to the S3 REST origin. The bucket has no public endpoint.
resource "aws_s3_bucket" "website" {
  bucket = "weather-site-${local.account}-${var.aws_region}-${local.environment}"
}

resource "aws_s3_bucket_public_access_block" "website" {
  bucket                  = aws_s3_bucket.website.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_policy" "website" {
  bucket = aws_s3_bucket.website.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect    = "Allow"
        Principal = { Service = "cloudfront.amazonaws.com" }
        Action    = "s3:GetObject"
        Resource  = "${aws_s3_bucket.website.arn}/*"
        Condition = { StringEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.website.arn } }
      },
      {
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:*"
        Resource  = [aws_s3_bucket.website.arn, "${aws_s3_bucket.website.arn}/*"]
        Condition = { Bool = { "aws:SecureTransport" = "false" } }
      }
    ]
  })
}

resource "aws_s3_object" "assets" {
  for_each = fileset(local.site_dir, "assets/**")

  bucket        = aws_s3_bucket.website.id
  key           = each.key
  source        = "${local.site_dir}/${each.key}"
  source_hash   = filesha256("${local.site_dir}/${each.key}")
  content_type  = local.site_types[reverse(split(".", each.key))[0]]
  cache_control = "public,max-age=31536000,immutable"
}

resource "aws_s3_object" "index" {
  bucket        = aws_s3_bucket.website.id
  key           = "index.html"
  source        = "${local.site_dir}/index.html"
  source_hash   = filesha256("${local.site_dir}/index.html")
  content_type  = "text/html; charset=utf-8"
  cache_control = "no-cache"
  depends_on    = [aws_s3_object.assets]
}

resource "aws_cloudfront_origin_access_control" "website" {
  name                              = "${local.name}-${var.aws_region}-site"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

resource "aws_cloudfront_distribution" "website" {
  enabled             = true
  default_root_object = "index.html"

  origin {
    origin_id                = "site"
    domain_name              = aws_s3_bucket.website.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.website.id
  }

  origin {
    origin_id   = "api"
    domain_name = "${aws_apigatewayv2_api.weather.id}.execute-api.${var.aws_region}.amazonaws.com"
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  default_cache_behavior {
    target_origin_id       = "site"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true
    cache_policy_id        = "658327ea-f89d-4fab-a63d-7e88639e58f6" # Managed-CachingOptimized
  }

  ordered_cache_behavior {
    path_pattern             = "/api/*"
    target_origin_id         = "api"
    viewer_protocol_policy   = "https-only"
    allowed_methods          = ["GET", "HEAD"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad" # Managed-CachingDisabled
    origin_request_policy_id = "b689b0a8-53d0-40ab-baf2-68738e2966ac" # Managed-AllViewerExceptHostHeader
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }
}

output "website_url" {
  value = local.website_url
}
