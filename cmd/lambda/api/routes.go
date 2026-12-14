package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"io/fs"
	"mime"
	"path"
	"strings"

	"github.com/aws/aws-lambda-go/events"

	"weatheriot/internal/api"
)

type request = events.APIGatewayV2HTTPRequest
type response = events.APIGatewayV2HTTPResponse
type handler func(context.Context, request) response
type routes map[string]handler

func newRoutes(reader api.Reader, config map[string]string, www fs.FS) routes {
	return routes{
		"GET /api/map":       mapHandler(reader),
		"GET /api/config":    configHandler(config),
		"GET /":              indexHandler(www),
		"GET /assets/{file}": assetHandler(www),
	}
}

func (r routes) handle(ctx context.Context, event request) (response, error) {
	h := r[event.RouteKey]
	if h == nil {
		return response{StatusCode: 404}, nil
	}
	return h(ctx, event), nil
}

func headers(contentType, cache string) map[string]string {
	return map[string]string{"content-type": contentType, "cache-control": cache, "x-content-type-options": "nosniff"}
}

func mapHandler(reader api.Reader) handler {
	return func(ctx context.Context, event request) response {
		auth := event.RequestContext.Authorizer
		if auth == nil || auth.JWT == nil {
			return response{StatusCode: 401}
		}
		status, body := api.Map(ctx, reader, event.QueryStringParameters)
		return response{StatusCode: status, Body: body, Headers: headers("application/json", "no-store")}
	}
}

func configHandler(config map[string]string) handler {
	data, _ := json.Marshal(config)
	return func(context.Context, request) response {
		return response{StatusCode: 200, Body: string(data), Headers: headers("application/json", "no-store")}
	}
}

func indexHandler(www fs.FS) handler {
	return func(context.Context, request) response {
		return serveFile(www, "index.html", "no-store")
	}
}

func assetHandler(www fs.FS) handler {
	return func(_ context.Context, event request) response {
		name := event.PathParameters["file"]
		if name == "" || strings.ContainsAny(name, `/\`) || strings.HasPrefix(name, ".") {
			return response{StatusCode: 404}
		}
		return serveFile(www, "assets/"+name, "public,max-age=31536000,immutable")
	}
}

func serveFile(www fs.FS, file, cache string) response {
	data, err := fs.ReadFile(www, file)
	if err != nil {
		return response{StatusCode: 404}
	}
	return response{StatusCode: 200, Body: base64.StdEncoding.EncodeToString(data), IsBase64Encoded: true,
		Headers: headers(mime.TypeByExtension(path.Ext(file)), cache)}
}
