package main

import (
	"context"
	"encoding/base64"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/aws/aws-lambda-go/events"

	"weatheriot/internal/mapdata"
)

func TestRoutes(t *testing.T) {
	routes := newRoutes(testReader{}, map[string]string{"authority": "test"}, fstest.MapFS{
		"assets/app.js": {Data: []byte("app()")},
		"index.html":    {Data: []byte("home")},
	})
	handle := func(event request) response {
		t.Helper()
		res, err := routes.handle(t.Context(), event)
		if err != nil {
			t.Fatal(err)
		}
		return res
	}
	if res := handle(request{RouteKey: "GET /"}); res.Body != base64.StdEncoding.EncodeToString([]byte("home")) || res.Headers["cache-control"] != "no-store" {
		t.Fatal(res)
	}
	if res := handle(request{RouteKey: "GET /api/config"}); res.Body != `{"authority":"test"}` || res.Headers["content-type"] != "application/json" {
		t.Fatal(res)
	}
	if res := handle(request{RouteKey: "POST /api/map"}); res.StatusCode != 404 {
		t.Fatal(res)
	}
	event := events.APIGatewayV2HTTPRequest{RouteKey: "GET /assets/{file}", PathParameters: map[string]string{"file": "app.js"}}
	response := handle(event)
	data, err := base64.StdEncoding.DecodeString(response.Body)
	if err != nil || response.Headers["cache-control"] != "public,max-age=31536000,immutable" || string(data) != "app()" || !response.IsBase64Encoded || !strings.Contains(response.Headers["content-type"], "javascript") {
		t.Fatal(response)
	}
	event.PathParameters["file"] = "../../bootstrap"
	if handle(event).StatusCode != 404 {
		t.Fatal("unexpected file access")
	}
	event.RouteKey = "GET /api/map"
	if handle(event).StatusCode != 401 {
		t.Fatal("missing authorizer accepted")
	}
	event.RequestContext.Authorizer = &events.APIGatewayV2HTTPRequestContextAuthorizerDescription{JWT: &events.APIGatewayV2HTTPRequestContextAuthorizerJWTDescription{}}
	if handle(event).StatusCode != 200 {
		t.Fatal("authorized request failed")
	}
}

type testReader struct{}

func (testReader) Read(context.Context, string, int, int64) (*mapdata.Page, error) {
	return &mapdata.Page{}, nil
}

func (testReader) History(context.Context, string, int, int64) ([]mapdata.Page, error) {
	return []mapdata.Page{}, nil
}
