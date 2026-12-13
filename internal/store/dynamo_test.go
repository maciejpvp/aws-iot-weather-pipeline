package store

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"weatheriot/cmd/weather-sim/simulate"
	"weatheriot/internal/weather"
)

// The harness starts a fresh, isolated AWS Emulator with only the test table.
func TestEmulator(t *testing.T) {
	if os.Getenv("WEATHER_TEST_EMULATOR") != "1" {
		t.Skip("run local/check_store.py")
	}
	if !strings.HasPrefix(os.Getenv("AWS_ENDPOINT_URL"), "https://127.0.0.1:") || os.Getenv("TABLE") != "weather-local-map" {
		t.Fatal("expected isolated emulator")
	}
	db := Open()
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Millisecond)
	for i := range 60 {
		r := weather.Reading{Station: weather.Station{ID: fmt.Sprintf("pl-%03d", i), City: "warsaw", District: "Śródmieście", Street: "Hoża"}, Timestamp: now, EventID: "x", Temperature: 19}
		for range 2 {
			if err := db.Record(ctx, r); err != nil {
				t.Fatal(err)
			}
		}
		r.Timestamp = now.Add(-2 * time.Minute)
		r.Temperature = 18
		if err := db.Record(ctx, r); err != nil {
			t.Fatal(err)
		}
	}
	for _, at := range []time.Time{now.Add(-time.Minute), now} {
		rows, err := db.Recent(ctx, at)
		if err != nil {
			t.Fatal(err)
		}
		if err := db.Publish(ctx, at, weather.Aggregate(at, rows)); err != nil {
			t.Fatal(err)
		}
	}
	history, err := db.History(ctx, "warsaw", 0, 0)
	if err != nil || len(history) != 2 || history[0].Points[0].Current.Temperature != 18 || history[1].Points[0].Current.Temperature != 19 {
		t.Fatal(err, history)
	}
	updates, err := db.History(ctx, "warsaw/Śródmieście/Hoża", 1, history[0].At.UnixMilli())
	if err != nil || len(updates) != 1 || len(updates[0].Points) != 10 {
		t.Fatal(err, updates)
	}
	if err := db.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	data, err := db.Read(ctx, "", 0, "")
	if err != nil {
		t.Fatal(err)
	}
	var page weather.Page
	if err := json.Unmarshal(data, &page); err != nil {
		t.Fatal(err)
	}
	if len(page.Points) != 1 || page.Points[0].Current.Count != 60 || page.Points[0].Current.Temperature != 19 {
		t.Fatal(string(data))
	}
	data, err = db.Read(ctx, "warsaw/Śródmieście/Hoża", 1, stamp(page.At))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, &page); err != nil || len(page.Points) != 10 || page.Points[0].Name != "pl-050" {
		t.Fatal(err, string(data))
	}

	// Publish the full European fixture and fetch a single street through
	// the same versioned keys that the API reads.
	sites, err := simulate.Europe(simulate.DefaultCount)
	if err != nil {
		t.Fatal(err)
	}
	at := page.At.Add(time.Second)
	readings := make([]weather.Reading, len(sites))
	for i, site := range sites {
		readings[i] = site.Reading(at)
	}
	if err := db.Publish(ctx, at, weather.Aggregate(at, readings)); err != nil {
		t.Fatal(err)
	}
	for _, parent := range []string{"", "@DE/berlin/Sektor 1/Ulica 1"} {
		frames, err := db.History(ctx, parent, 0, page.At.UnixMilli())
		if err != nil || len(frames) != 1 || len(frames[0].Points) == 0 {
			t.Fatal(parent, err)
		}
		if parent == "" {
			total := 0
			for _, p := range frames[0].Points {
				total += p.Current.Count
			}
			if total != simulate.DefaultCount {
				t.Fatalf("incomplete European overview %d", total)
			}
		} else if !strings.HasPrefix(frames[0].Points[0].Name, "eu-de-berlin-") {
			t.Fatal("wrong station")
		}
	}
}
