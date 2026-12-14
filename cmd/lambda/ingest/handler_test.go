package main

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"weatheriot/internal/weather"
)

type testRecorder struct {
	id  string
	err error
}

func (db *testRecorder) Record(_ context.Context, r weather.Reading) error {
	db.id = r.ID
	return db.err
}

func TestIngest(t *testing.T) {
	db := &testRecorder{err: errors.New("write failed")}
	handle := ingest(db)
	if err := handle(t.Context(), json.RawMessage(`{}`)); err == nil || err == db.err {
		t.Fatal("invalid reading reached storage", err)
	}
	data, err := json.Marshal(weather.Reading{
		Station: weather.Station{ID: "one", City: "warsaw", District: "Wola", Street: "Prosta"},
		EventID: "x", Timestamp: time.Now(), Pressure: 1000,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := handle(t.Context(), data); err != db.err || db.id != "one" {
		t.Fatal("missing reading or write error", db.id, err)
	}
}
