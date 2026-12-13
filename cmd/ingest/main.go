package main

import (
	"context"
	"encoding/json"
	"time"

	"github.com/aws/aws-lambda-go/lambda"

	"weatheriot/internal/store"
	"weatheriot/internal/weather"
)

func main() {
	db := store.Open()
	lambda.Start(func(ctx context.Context, data json.RawMessage) error {
		r, err := weather.Decode(data, time.Now())
		if err != nil {
			return err
		}
		return db.Record(ctx, r)
	})
}
