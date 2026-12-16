package weather

import (
	"math"
	"testing"
	"time"
)

func TestValidateAt(t *testing.T) {
	now := time.Now().UTC()
	r := Reading{
		Station: Station{City: "warsaw", ID: "one", District: "Wola", Street: "Prosta", Latitude: 52, Longitude: 21},
		EventID: "x", Timestamp: now, Pressure: 1000,
	}
	for _, temp := range []float64{-100, 0, 80} {
		sample := r
		sample.Temperature = temp
		if err := sample.ValidateAt(now); err != nil {
			t.Errorf("rejected %g °C: %v", temp, err)
		}
	}
	rain := -1.0
	for name, change := range map[string]func(*Reading){
		"street":      func(s *Reading) { s.Street = "a/b" },
		"wind":        func(s *Reading) { s.WindDirection = 360 },
		"timestamp":   func(s *Reading) { s.Timestamp = now.Add(-time.Hour) },
		"latitude":    func(s *Reading) { s.Latitude = 91 },
		"humidity":    func(s *Reading) { s.Humidity = 101 },
		"rain":        func(s *Reading) { s.Rain = &rain },
		"temperature": func(s *Reading) { s.Temperature = math.NaN() },
	} {
		sample := r
		change(&sample)
		if sample.ValidateAt(now) == nil {
			t.Errorf("accepted invalid %s", name)
		}
	}
}
