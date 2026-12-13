package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"mime"
	"os"
	"path"
	"strings"

	"github.com/aws/aws-lambda-go/events"
	"github.com/aws/aws-lambda-go/lambda"

	"weatheriot/internal/api"
	"weatheriot/internal/store"
)

type response = events.APIGatewayV2HTTPResponse

func handle(ctx context.Context, db api.Reader, event events.APIGatewayV2HTTPRequest) response {
	headers := map[string]string{"content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff"}
	switch event.RouteKey {
	case "GET /api/map":
		if event.RequestContext.Authorizer == nil || event.RequestContext.Authorizer.JWT == nil {
			return response{StatusCode: 401}
		}
		status, body := api.Map(ctx, db, event.QueryStringParameters)
		return response{StatusCode: status, Body: body, Headers: headers}
	case "GET /api/config":
		data, _ := json.Marshal(map[string]string{"authority": os.Getenv("ISSUER"), "clientId": os.Getenv("CLIENT_ID"), "domain": os.Getenv("DOMAIN")})
		return response{StatusCode: 200, Body: string(data), Headers: headers}
	case "GET /", "GET /assets/{file}":
		file := "index.html"
		if event.RouteKey != "GET /" {
			name := event.PathParameters["file"]
			if name == "" || strings.Contains(name, "/") || strings.HasPrefix(name, ".") {
				return response{StatusCode: 404}
			}
			file = "assets/" + name
			headers["cache-control"] = "public,max-age=31536000,immutable"
		}
		data, err := os.ReadFile("www/" + file)
		if err != nil {
			return response{StatusCode: 404}
		}
		headers["content-type"] = mime.TypeByExtension(path.Ext(file))
		return response{StatusCode: 200, Body: base64.StdEncoding.EncodeToString(data), IsBase64Encoded: true, Headers: headers}
	}
	return response{StatusCode: 404}
}

func main() {
	db := store.Open()
	lambda.Start(func(ctx context.Context, event events.APIGatewayV2HTTPRequest) (response, error) {
		return handle(ctx, db, event), nil
	})
}
