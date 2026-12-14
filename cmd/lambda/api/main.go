package main

import (
	"os"

	"github.com/aws/aws-lambda-go/lambda"

	"weatheriot/internal/bootstrap"
)

func main() {
	config := map[string]string{
		"authority": os.Getenv("ISSUER"),
		"clientId":  os.Getenv("CLIENT_ID"),
		"domain":    os.Getenv("DOMAIN"),
	}
	routes := newRoutes(bootstrap.OpenStore(), config, os.DirFS("www"))
	lambda.Start(routes.handle)
}
