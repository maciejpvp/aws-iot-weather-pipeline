package simulate

import (
	"crypto/rand"
	_ "embed"
	"encoding/csv"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"

	"weatheriot/internal/weather"
)

//go:embed poland.csv
var poland string

type Site struct {
	weather.Station
	elevation, bias float64
}

func Poland(count int) ([]Site, error) {
	rows, err := csv.NewReader(strings.NewReader(poland)).ReadAll()
	if err != nil {
		return nil, err
	}
	if count < 1 || count >= len(rows) {
		return nil, fmt.Errorf("expected 1..%d stations", len(rows)-1)
	}
	sites := make([]Site, count)
	for i, row := range rows[1 : count+1] {
		s := &sites[i]
		s.ID, s.City = row[0], row[1]
		s.District, s.Street = "Centrum", "Główna"
		for j, dst := range []*float64{&s.Latitude, &s.Longitude, &s.elevation} {
			*dst, err = strconv.ParseFloat(row[j+2], 64)
			if err != nil {
				return nil, err
			}
		}
		if err := s.Validate(); err != nil {
			return nil, err
		}
		id, err := strconv.Atoi(strings.TrimPrefix(s.ID, "pl-"))
		if err != nil {
			return nil, err
		}
		s.bias = math.Sin(float64(id))
	}
	return sites, nil
}

func tenth(x float64) float64 { return math.Round(x*10) / 10 }

// Reading evaluates a continuous weather field. Nearby sensors share the same
// moving pressure systems, with small differences in exposure and calibration.
// All phases depend on event time so replay and live simulation agree.
func (s Site) Reading(now time.Time) weather.Reading {
	now = now.UTC().Truncate(time.Millisecond)
	lat, lon := s.Latitude, s.Longitude
	hour := float64(now.UnixMilli()) / 3600000
	const tau = 2 * math.Pi
	season := math.Cos(tau * (hour/24 - 200) / 365.2425)
	sun := math.Cos(tau * (hour + lon/15 - 14) / 24)

	// Project around 52°N. A broad low and a
	// narrower band of cooler, moist air travel east at different speeds.
	x, y := (lon-19)*69, (lat-52)*111
	system := (x - 25*hour + .36*y) / 195
	band := (x - 38*hour - .48*y) / 47
	front := math.Tanh(2.4 * math.Sin(band))
	cloud := (1 - math.Cos(system)) / 2
	gust := math.Sin(.22*x - .13*y - 11*hour + 2*s.bias)
	local := .55*math.Sin(.38*x+.63*y-.9*hour) + .35*s.bias
	// Maritime climates have a smaller seasonal range than inland Europe.
	continental := max(0., min(1., (lon+8)/40))
	amplitude := 6 + 7*continental + max(0., lat-52)*.14
	temperature := 10 + amplitude*season + (4.5+season)*(1-.55*cloud)*sun - .65*(lat-52) - .006*s.elevation + 2.3*front - 2*cloud + local + .09*gust
	humidity := 70 - 13*sun + 14*cloud - 7*front - 2*local + 1.5*gust
	pressure := 1014 + 11*math.Cos(system) + 2.8*math.Cos(band) + .3*s.bias
	speed := 5 + 12*cloud + 10*(1-front*front) + 3*gust + 1.5*s.bias
	direction := 90 + 64*math.Sin(system) + 22*math.Cos(band) + 8*gust + 6*s.bias
	// Moisture and frontal lift produce intermittent precipitation.
	rain := tenth(12 * math.Pow(max(0, (humidity-66)/32), 2) * (.25 + .75*(1-front*front)))
	return weather.Reading{
		Rain:    &rain,
		Station: s.Station, Timestamp: now, EventID: fmt.Sprintf("%s-%d", s.ID, now.UnixMilli()),
		Temperature: tenth(temperature), Humidity: tenth(max(15, min(100, humidity))), Pressure: tenth(pressure),
		WindDirection: math.Mod(tenth(math.Mod(direction+360, 360)), 360), WindSpeed: tenth(max(0, speed)),
	}
}

func Manual(station weather.Station, temperature, windDirection, rain float64) weather.Reading {
	return weather.Reading{
		Station:     station,
		Timestamp:   time.Now().UTC().Truncate(time.Millisecond),
		EventID:     rand.Text(),
		Temperature: temperature,
		Humidity:    48, Pressure: 1013.2, WindSpeed: 12.5, WindDirection: windDirection, Rain: &rain,
	}
}

func Run(sites []Site, interval time.Duration, publish func([]weather.Reading) error) error {
	readings := make([]weather.Reading, len(sites))
	for {
		start := time.Now()
		for i, s := range sites {
			readings[i] = s.Reading(start)
		}
		if err := publish(readings); err != nil {
			return err
		}
		if interval == 0 {
			return nil
		}
		time.Sleep(interval - time.Since(start))
	}
}
