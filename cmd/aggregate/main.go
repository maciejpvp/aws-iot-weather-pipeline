package main

import (
	"github.com/aws/aws-lambda-go/lambda"

	"weatheriot/internal/store"
)

func main() {
	db := store.Open()
	lambda.Start(db.Refresh)
}
