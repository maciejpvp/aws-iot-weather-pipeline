package simulate

import (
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
	// Reference reading from the original Python model.
	r := sites[0].Reading(time.UnixMilli(1700000000123))
	if r.EventID != "pl-756135-1700000000123" || r.City != "warsaw" || r.Temperature != 3.1 || r.Humidity != 72.7 || r.Pressure != 1023.3 || r.WindSpeed != 7.8 {
		t.Fatalf("unexpected reading: %+v", r)
	}
}
