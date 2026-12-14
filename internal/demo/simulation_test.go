package demo

import (
	"math"
	"testing"
	"time"

	"weatheriot/internal/aggregate"
	"weatheriot/internal/mapdata"
	"weatheriot/internal/simulate"
	"weatheriot/internal/weather"
)

func TestTimeline(t *testing.T) {
	sites, err := simulate.Urban(18)
	if err != nil {
		t.Fatal(err)
	}
	s := New(sites)
	now := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	s.Advance(now)
	frames, _ := s.History(t.Context(), "", 0, 0)
	if len(frames) != mapdata.MaxFrames || len(frames[0].Points) != len(sites) {
		t.Fatal("missing initial history")
	}
	for _, frame := range frames {
		station := sites[0]
		sample := station.Reading(frame.At)
		pages, _ := s.History(t.Context(), station.City+"/"+station.District+"/"+station.Street, 0, frame.At.UnixMilli()-1)
		if pages[0].Points[0].Current.Temperature != sample.Temperature {
			t.Fatal("demo diverged from MQTT")
		}
	}
	s.Advance(now.Add(2 * time.Minute))
	updates, _ := s.History(t.Context(), "", 0, now.UnixMilli())
	if len(updates) != 2 || len(s.frames) != mapdata.MaxFrames || !updates[1].At.Equal(now.Add(2*time.Minute)) {
		t.Fatal("unexpected rolling history")
	}
}

func TestEuropeanHistoryMatchesPublishedPages(t *testing.T) {
	sites, err := simulate.Europe(simulate.DefaultCount)
	if err != nil {
		t.Fatal(err)
	}
	at := time.Now().UTC().Truncate(time.Minute)
	rows := make([]weather.Reading, len(sites))
	for i, s := range sites {
		rows[i] = s.Reading(at)
	}
	published := aggregate.Build(at, rows)
	if len(published[""]) != 1 || len(published[""][0].Points) != 58 {
		t.Fatal("incomplete country overview")
	}
	for parent, pages := range published {
		if len(pages) != 1 {
			t.Errorf("%s unexpectedly split across pages", parent)
		}
	}
	t.Logf("%d geographic pages", len(published))
	demo := New(sites)
	demo.frames = []snapshot{{at: at.Add(-time.Minute)}}
	demo.Advance(at)
	for _, path := range []string{"", "@PL", "@DE", "@DE/berlin", "@DE/berlin/Sektor 1", "@DE/berlin/Sektor 1/Ulica 1", "@PL/warsaw/Śródmieście/Marszałkowska"} {
		frames, err := demo.History(t.Context(), path, 0, at.UnixMilli()-1)
		if err != nil || len(frames) != 1 || len(frames[0].Points) == 0 {
			t.Fatalf("missing %s: %v", path, err)
		}
		points := published[path][0].Points
		if len(points) != len(frames[0].Points) {
			t.Fatalf("missing children of %s", path)
		}
		for i, p := range frames[0].Points {
			q := points[i]
			if p.Name != q.Name || p.Current.Count != q.Current.Count || math.Abs(p.Current.Temperature-q.Current.Temperature) > 1e-8 {
				t.Fatalf("inconsistent point %s/%s", path, p.Name)
			}
		}
	}
}

func TestTimelineOwnsItsInputsAndCache(t *testing.T) {
	sites, err := simulate.Urban(1)
	if err != nil {
		t.Fatal(err)
	}
	timeline := New(sites)
	at := time.Now().UTC().Truncate(time.Minute)
	expected := sites[0].Reading(at)
	sites[0].Latitude = 0
	timeline.Advance(at)
	latest := func() *mapdata.Point {
		pages, err := timeline.History(t.Context(), "", 0, at.UnixMilli()-1)
		if err != nil {
			t.Fatal(err)
		}
		return &pages[0].Points[0]
	}
	point := latest()
	point.Name = "changed"
	*point.Current.Rain = -1
	page, err := timeline.Read(t.Context(), "", 0, at.UnixMilli())
	if err != nil || page == nil {
		t.Fatal("missing version", err)
	}
	*page.Points[0].Current.Rain = -2
	got := latest()
	if got.Name != expected.City || got.Current.Latitude != expected.Latitude || *got.Current.Rain != *expected.Rain {
		t.Fatal("caller modified the cached overview", got)
	}
}
