package weather

import (
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"strings"
	"time"
)

// Freshness limits how long a station can contribute to one snapshot.
const Freshness = 5 * time.Minute

type Station struct {
	Country   string  `json:"country,omitempty"`
	ID        string  `json:"station_id"`
	City      string  `json:"city"`
	District  string  `json:"district"`
	Street    string  `json:"street"`
	Latitude  float64 `json:"latitude"`
	Longitude float64 `json:"longitude"`
}

var country = regexp.MustCompile("^[A-Z]{2}$")

func CountryGroup(name string) bool {
	return strings.HasPrefix(name, "@") && country.MatchString(name[1:])
}

var slug = regexp.MustCompile("^[a-zA-Z0-9_-]+$")

func (s Station) Validate() error {
	if s.Country != "" && !country.MatchString(s.Country) {
		return fmt.Errorf("invalid country code")
	}
	if !slug.MatchString(s.City) || !slug.MatchString(s.ID) || len(s.City) > 64 || len(s.ID) > 100 {
		return fmt.Errorf("invalid city or station")
	}
	if !ValidName(s.District) || !ValidName(s.Street) || math.Abs(s.Latitude) > 90 || math.Abs(s.Longitude) > 180 {
		return fmt.Errorf("invalid district, street or coordinates")
	}
	return nil
}

type Reading struct {
	Station
	EventID       string    `json:"event_id"`
	Timestamp     time.Time `json:"timestamp"`
	Temperature   float64   `json:"temperature"`
	Humidity      float64   `json:"humidity"`
	Pressure      float64   `json:"pressure"`
	WindDirection float64   `json:"wind_direction"`      // Degrees clockwise from north, pointing downwind.
	Rain          *float64  `json:"rain_mm_h,omitempty"` // nil when no rain gauge is installed.
	WindSpeed     float64   `json:"wind_speed"`
}

var name = regexp.MustCompile(`^[\pL\pN ._'-]{1,80}$`)

func ValidName(s string) bool { return name.MatchString(s) && strings.TrimSpace(s) != "" }

func (r Reading) ValidateAt(now time.Time) error {
	if err := r.Station.Validate(); err != nil {
		return err
	}
	if r.Timestamp.Before(now.Add(-Freshness)) || r.Timestamp.After(now.Add(time.Minute)) {
		return fmt.Errorf("event outside serving window")
	}
	if r.Rain != nil && (*r.Rain < 0 || *r.Rain > 1000) {
		return fmt.Errorf("invalid precipitation")
	}
	if r.EventID == "" || len(r.EventID) > 128 ||
		r.Humidity < 0 || r.Humidity > 100 ||
		r.WindDirection < 0 || r.WindDirection >= 360 ||
		r.WindSpeed < 0 || r.WindSpeed > 500 ||
		r.Temperature < -100 || r.Temperature > 80 || r.Pressure <= 0 || r.Pressure > 1200 {
		return fmt.Errorf("invalid measurement")
	}
	return nil
}

// Decode validates one projected IoT message for the serving window.
func Decode(data json.RawMessage, now time.Time) (Reading, error) {
	var fields map[string]json.RawMessage
	var r Reading
	if err := json.Unmarshal(data, &fields); err != nil {
		return r, err
	}
	// Missing numeric fields would otherwise silently become plausible zeroes.
	for _, name := range []string{"latitude", "longitude", "temperature", "humidity", "pressure", "wind_speed", "wind_direction"} {
		if len(fields[name]) == 0 || string(fields[name]) == "null" {
			return r, fmt.Errorf("missing %s", name)
		}
	}
	if err := json.Unmarshal(data, &r); err != nil {
		return r, err
	}
	return r, r.ValidateAt(now)
}
