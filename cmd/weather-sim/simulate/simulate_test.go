package simulate

import (
	"math"
	"reflect"
	"testing"
	"time"
)

func TestPoland(t *testing.T) {
	sites, err := Poland(3000)
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, s := range sites {
		if seen[s.ID] {
			t.Fatalf("duplicate station %s", s.ID)
		}
		seen[s.ID] = true
	}
}

func TestWeatherField(t *testing.T) {
	sites, err := Urban(3000)
	if err != nil {
		t.Fatal(err)
	}
	start := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	for _, site := range sites[:100] {
		for month := range 12 {
			at := start.AddDate(0, month, 0)
			r := site.Reading(at)
			if r.Rain == nil || !reflect.DeepEqual(r, site.Reading(at)) || r.ValidateAt(at) != nil {
				t.Fatalf("invalid or non-reproducible sample %+v", r)
			}
			next := site.Reading(at.Add(time.Minute))
			if math.Abs(r.Temperature-next.Temperature) > .4 || math.Abs(r.Pressure-next.Pressure) > .3 {
				t.Fatalf("discontinuous readings %+v %+v", r, next)
			}
			later := site.Reading(at.Add(time.Hour))
			if r.EventID == next.EventID || (later.WindDirection == r.WindDirection && later.Temperature == r.Temperature && later.Pressure == r.Pressure) {
				t.Fatal("static sensor")
			}
		}
	}
}

func TestEuropeanFleet(t *testing.T) {
	sites, err := Europe(MaxCount)
	if err != nil {
		t.Fatal(err)
	}
	small, err := Europe(500)
	if err != nil || !reflect.DeepEqual(small, sites[:500]) {
		t.Fatal("unstable station assignment", err)
	}
	for _, count := range []int{0, MaxCount + 1} {
		if _, err := Europe(count); err == nil {
			t.Fatalf("accepted %d sites", count)
		}
	}
	ids := map[string]bool{}
	countries := map[string]int{}
	cities := map[string]bool{}
	at := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	for i, s := range sites {
		if ids[s.ID] || s.Country == "" || s.Reading(at).ValidateAt(at) != nil {
			t.Fatalf("duplicate or invalid site %+v", s)
		}
		ids[s.ID] = true
		if i < DefaultCount {
			countries[s.Country]++
			cities[s.Country+"/"+s.City] = true
		}
	}
	if len(countries) != 58 || len(cities) != 304 || countries["PL"] != 3000 {
		t.Fatalf("unexpected coverage: %d cities, %v", len(cities), countries)
	}
	for _, city := range []string{"IS/reykjavik", "PT/lisbon", "DE/berlin", "UA/kyiv", "NO/tromso", "GR/athens", "TR/istanbul", "PL/warsaw"} {
		if !cities[city] {
			t.Errorf("missing %s", city)
		}
	}
}
