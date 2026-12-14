package main

import (
	"context"
	"time"

	"github.com/aws/aws-lambda-go/lambda"

	"weatheriot/internal/aggregate"
	"weatheriot/internal/bootstrap"
	"weatheriot/internal/mapdata"
	"weatheriot/internal/weather"
)

type snapshotStore interface {
	Recent(context.Context, time.Time) ([]weather.Reading, error)
	Publish(context.Context, time.Time, mapdata.Pages) error
}

func handler(db snapshotStore) func(context.Context) error {
	return func(ctx context.Context) error {
		at := time.Now().UTC().Truncate(time.Millisecond)
		readings, err := db.Recent(ctx, at)
		if err != nil {
			return err
		}
		pages := aggregate.Build(at, readings)
		return db.Publish(ctx, at, pages)
	}
}

func main() {
	lambda.Start(handler(bootstrap.OpenStore()))
}
