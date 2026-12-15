# Loaded as override.tf only by the disposable emulator root.
# 1.0.1046 advertises a hosted sign-in page that returns 404. USER_PASSWORD_AUTH
# issues a signed access token with the user-admin scope instead of openid.
locals {
  viewer_issuer = "${local.endpoint}/${aws_cognito_user_pool.viewers.id}"
}

resource "aws_cognito_user_pool_client" "web" {
  explicit_auth_flows   = ["ALLOW_USER_PASSWORD_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]
  access_token_validity = 24
  token_validity_units {
    access_token = "hours"
  }
}

resource "aws_apigatewayv2_route" "map" {
  authorization_scopes = ["aws.cognito.signin.user.admin"]
}

# 1.0.1046 drops Authorization on CloudFront GETs even with AllViewerExceptHostHeader.
resource "aws_apigatewayv2_authorizer" "viewers" {
  identity_sources = ["$request.header.X-Weather-Token"]
}
