package aggregate

import (
	"fmt"
	"math"
	"testing"
	"time"

	"weatheriot/internal/mapdata"
	"weatheriot/internal/weather"
)

func TestFreshnessAndHierarchy(t *testing.T) {
	now := time.Now()
	reading := func(id string, age time.Duration, temp, angle float64) weather.Reading {
		return weather.Reading{Station: weather.Station{ID: id, City: "warsaw", District: "Wola", Street: "Prosta"}, EventID: id, Timestamp: now.Add(-age), Temperature: temp, WindSpeed: 10, WindDirection: angle}
	}
	current := reading("a", 0, 20, 359)
	pages := Build(now, []weather.Reading{
		current, current, reading("a", time.Minute, 50, 180), reading("b", time.Second, 18, 1),
		reading("a", weather.Freshness, 16, 90), reading("c", 2*weather.Freshness, 60, 90), reading("d", -time.Second, 70, 90),
	})
	for _, path := range []string{"", "warsaw", "warsaw/Wola"} {
		p := pages[path][0].Points[0]
		s := p.Current
		if s.Count != 2 || s.Temperature != 19 || s.Min != 18 || s.Max != 20 || !s.Latest.Equal(now) {
			t.Errorf("%s %+v", path, s)
		}
		if math.Abs(s.East) > .001 || s.North < 9.99 {
			t.Errorf("wind vector %+v", s)
		}
	}
	stations := pages["warsaw/Wola/Prosta"][0].Points
	if len(stations) != 2 || stations[1].Name != "b" {
		t.Fatalf("stations %+v", stations)
	}
}

func TestEmptyStaleAndPaged(t *testing.T) {
	now := time.Now()
	if len(Build(now, nil)[""][0].Points) != 0 {
		t.Fatal("empty snapshot must clear old data")
	}
	var readings []weather.Reading
	for i := range pageSize + 1 {
		id := fmt.Sprintf("%03d", i)
		readings = append(readings, weather.Reading{Station: weather.Station{ID: id, City: id, District: "A", Street: "B"}, Timestamp: now})
	}
	pages := Build(now, readings)[""]
	if len(pages) != 2 || pages[0].Next != 1 || pages[1].Next != 0 || len(pages[1].Points) != 1 || pages[1].Points[0].Name != "050" {
		t.Fatal("invalid paging or stale point")
	}
}

func TestRainGauges(t *testing.T) {
	var s mapdata.Stats
	add(&s, weather.Reading{})
	if s.Rain != nil || s.Gauges != 0 {
		t.Fatal("missing gauge interpreted as dry")
	}
	dry, wet := 0., 6.
	add(&s, weather.Reading{Rain: &dry})
	add(&s, weather.Reading{Rain: &wet})
	if s.Count != 3 || s.Gauges != 2 || s.Rain == nil || *s.Rain != 3 {
		t.Fatalf("unexpected rain aggregate: %+v", s)
	}
}
