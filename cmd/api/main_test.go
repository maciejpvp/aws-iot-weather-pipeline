package main

import (
	"context"
	"encoding/base64"
	"os"
	"strings"
	"testing"

	"github.com/aws/aws-lambda-go/events"

	"weatheriot/internal/weather"
)

func TestRoutes(t *testing.T) {
	t.Chdir(t.TempDir())
	if err := os.MkdirAll("www/assets", 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile("www/assets/app.js", []byte("app()"), 0644); err != nil {
		t.Fatal(err)
	}
	event := events.APIGatewayV2HTTPRequest{RouteKey: "GET /assets/{file}", PathParameters: map[string]string{"file": "app.js"}}
	response := handle(t.Context(), nil, event)
	data, err := base64.StdEncoding.DecodeString(response.Body)
	if err != nil || string(data) != "app()" || !response.IsBase64Encoded || !strings.Contains(response.Headers["content-type"], "javascript") {
		t.Fatal(response)
	}
	event.PathParameters["file"] = "../../bootstrap"
	if handle(t.Context(), nil, event).StatusCode != 404 {
		t.Fatal("unexpected file access")
	}
	event.RouteKey = "GET /api/map"
	if handle(t.Context(), nil, event).StatusCode != 401 {
		t.Fatal("missing authorizer accepted")
	}
	event.RequestContext.Authorizer = &events.APIGatewayV2HTTPRequestContextAuthorizerDescription{JWT: &events.APIGatewayV2HTTPRequestContextAuthorizerJWTDescription{}}
	if handle(t.Context(), testReader{}, event).StatusCode != 200 {
		t.Fatal("authorized request failed")
	}
}

type testReader struct{}

func (testReader) Read(context.Context, string, int, string) ([]byte, error) {
	return []byte("{}"), nil
}

func (testReader) History(context.Context, string, int, int64) ([]weather.Page, error) {
	return []weather.Page{}, nil
}
