package main

import (
	"context"
	"errors"
	"testing"
	"time"

	"weatheriot/internal/mapdata"
	"weatheriot/internal/weather"
)

type testStore struct {
	cutoff              time.Time
	version             time.Time
	pages               mapdata.Pages
	loadErr, publishErr error
}

func (s *testStore) Recent(_ context.Context, at time.Time) ([]weather.Reading, error) {
	s.cutoff = at
	return []weather.Reading{{Station: weather.Station{ID: "one", City: "warsaw"}, Timestamp: at}}, s.loadErr
}

func (s *testStore) Publish(_ context.Context, at time.Time, pages mapdata.Pages) error {
	s.version, s.pages = at, pages
	return s.publishErr
}

func TestHandler(t *testing.T) {
	db := &testStore{loadErr: errors.New("load failed")}
	handle := handler(db)
	if err := handle(t.Context()); err != db.loadErr || db.pages != nil {
		t.Fatal("published after a failed load", err)
	}
	db.loadErr = nil
	db.publishErr = errors.New("publish failed")
	if err := handle(t.Context()); err != db.publishErr {
		t.Fatal("publish error lost", err)
	}
	at := db.cutoff.UTC().Truncate(time.Millisecond)
	page := db.pages[""][0]
	if db.cutoff != at || db.version != at || page.At != at || page.Points[0].Name != "warsaw" {
		t.Fatal("inconsistent snapshot", db)
	}
}
