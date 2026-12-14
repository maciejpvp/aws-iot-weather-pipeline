package main

import (
	"context"
	"encoding/json"
	"time"

	"weatheriot/internal/weather"
)

type recorder interface {
	Record(context.Context, weather.Reading) error
}

func ingest(db recorder) func(context.Context, json.RawMessage) error {
	return func(ctx context.Context, data json.RawMessage) error {
		r, err := weather.Decode(data, time.Now())
		if err != nil {
			return err
		}
		return db.Record(ctx, r)
	}
}
