package weather

import (
	"encoding/json"
	"testing"
	"time"
)

func TestProjection(t *testing.T) {
	now := time.Now().UTC()
	fields := map[string]any{"city": "warsaw", "station_id": "one", "district": "Wola", "street": "Prosta", "event_id": "x", "timestamp": now, "pressure": 1000, "temperature": 0, "humidity": 0, "wind_direction": 0, "wind_speed": 0, "latitude": 52, "longitude": 21}
	data, _ := json.Marshal(fields)
	r, err := Decode(data)
	if err != nil {
		t.Fatal(err)
	}
	if err := r.ValidateAt(now); err != nil {
		t.Fatal(err)
	}
	for key, value := range map[string]any{"street": "a/b", "temperature": nil, "wind_direction": 360, "timestamp": now.Add(-time.Hour), "latitude": 91, "humidity": 101, "rain_mm_h": -1} {
		saved := fields[key]
		fields[key] = value
		data, _ := json.Marshal(fields)
		if r, err := Decode(data); err == nil && r.ValidateAt(now) == nil {
			t.Error(key)
		}
		fields[key] = saved
	}
}
