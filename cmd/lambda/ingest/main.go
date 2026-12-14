package main

import (
	"github.com/aws/aws-lambda-go/lambda"

	"weatheriot/internal/bootstrap"
)

func main() {
	lambda.Start(ingest(bootstrap.OpenStore()))
}
