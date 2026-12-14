package main

import (
	"context"
	"time"

	"github.com/aws/aws-lambda-go/lambda"

	"weatheriot/internal/aggregate"
	"weatheriot/internal/bootstrap"
)

func main() {
	db := bootstrap.OpenStore()
	lambda.Start(func(ctx context.Context) error {
		return aggregate.Refresh(ctx, db, time.Now())
	})
}
