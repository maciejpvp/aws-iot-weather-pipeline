locals {
  viewer_issuer = "https://${aws_cognito_user_pool.viewers.endpoint}"
}

resource "aws_apigatewayv2_api" "weather" {
  name          = local.name
  protocol_type = "HTTP"
}

resource "aws_apigatewayv2_stage" "weather" {
  api_id      = aws_apigatewayv2_api.weather.id
  name        = "$default"
  auto_deploy = true

  default_route_settings {
    throttling_burst_limit = 100
    throttling_rate_limit  = 50
  }
}

resource "aws_cognito_user_pool" "viewers" {
  name = "${local.name}-viewers"
  admin_create_user_config {
    allow_admin_create_user_only = true
  }
}

resource "aws_cognito_user_pool_domain" "web" {
  domain       = "${local.name}-${local.account}-${var.aws_region}"
  user_pool_id = aws_cognito_user_pool.viewers.id
}

resource "aws_cognito_user_pool_client" "web" {
  name                                 = local.name
  user_pool_id                         = aws_cognito_user_pool.viewers.id
  generate_secret                      = false
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid"]
  supported_identity_providers         = ["COGNITO"]
  callback_urls                        = ["${aws_apigatewayv2_api.weather.api_endpoint}/"]
  logout_urls                          = ["${aws_apigatewayv2_api.weather.api_endpoint}/"]
}

resource "aws_apigatewayv2_authorizer" "viewers" {
  api_id           = aws_apigatewayv2_api.weather.id
  name             = "viewers"
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"]
  jwt_configuration {
    issuer   = local.viewer_issuer
    audience = [aws_cognito_user_pool_client.web.id]
  }
}

resource "aws_apigatewayv2_integration" "api" {
  api_id                 = aws_apigatewayv2_api.weather.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.weather["api"].invoke_arn
  integration_method     = "POST"
  payload_format_version = "2.0"

  # Auto-deployed routes can receive traffic as soon as the integration exists.
  depends_on = [aws_lambda_permission.api]
}

resource "aws_apigatewayv2_route" "assets" {
  for_each  = toset(["GET /", "GET /assets/{file}", "GET /api/config"])
  api_id    = aws_apigatewayv2_api.weather.id
  route_key = each.key
  target    = "integrations/${aws_apigatewayv2_integration.api.id}"
}

resource "aws_apigatewayv2_route" "map" {
  api_id               = aws_apigatewayv2_api.weather.id
  route_key            = "GET /api/map"
  target               = "integrations/${aws_apigatewayv2_integration.api.id}"
  authorization_type   = "JWT"
  authorizer_id        = aws_apigatewayv2_authorizer.viewers.id
  authorization_scopes = ["openid"]
}

resource "aws_lambda_permission" "api" {
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.weather["api"].function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.weather.execution_arn}/*/GET/*"
}

output "website_url" {
  value = aws_apigatewayv2_api.weather.api_endpoint
}

output "viewer_pool_id" {
  value = aws_cognito_user_pool.viewers.id
}
