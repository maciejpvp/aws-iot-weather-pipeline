package main

import (
	"context"
	"encoding/json"
	"time"

	"weatheriot/internal/store"
	"weatheriot/internal/weather"
)

type recorder interface {
	Record(context.Context, store.RawObservation) error
}

func ingest(db recorder) func(context.Context, json.RawMessage) error {
	return func(ctx context.Context, data json.RawMessage) error {
		now := time.Now()
		reading, err := weather.Decode(data)
		if err != nil {
			return err
		}
		if err := reading.ValidateAt(now); err != nil {
			return err
		}
		observation := store.RawObservation{Reading: reading}
		return db.Record(ctx, observation)
	}
}
