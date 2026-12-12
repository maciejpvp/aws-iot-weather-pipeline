package simulate

import (
	_ "embed"
	"encoding/csv"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"

	"weatheriot/cmd/weather-sim/device"
)

//go:embed poland.csv
var poland string

type Site struct {
	device.Station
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
		if err := s.Validate(); err != nil {
			return nil, err
		}
		for j, dst := range []*float64{&s.Latitude, &s.Longitude, &s.elevation} {
			*dst, err = strconv.ParseFloat(row[j+2], 64)
			if err != nil {
				return nil, err
			}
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

func (s Site) Reading(now time.Time) device.Reading {
	now = now.UTC().Truncate(time.Millisecond)
	lat, lon := s.Latitude, s.Longitude
	hour := float64(now.UnixMilli()) / 3600000
	const tau = 2 * math.Pi
	year := tau * float64(now.YearDay()-200) / 365.25
	sun := math.Cos(tau * (hour + lon/15 - 14) / 24)
	front := math.Sin(hour/13 - lon/2 + lat/3)
	return device.Reading{
		Station: s.Station, Timestamp: now, EventID: fmt.Sprintf("%s-%d", s.ID, now.UnixMilli()),
		Temperature: tenth(9.5 + 10.8*math.Cos(year) + 3.8*sun - .5*(lat-52) - .006*s.elevation + 4*front + s.bias),
		Humidity:    tenth(min(100, 74-11*sun-12*front+2*s.bias)),
		Pressure:    tenth(1014 + 10*front + 4*math.Cos(hour/20+lat) + s.bias),
		WindSpeed:   tenth(5 + 13*(1-front*front) + 3*math.Sin(lon+hour) + s.bias),
	}
}

func Run(sites []Site, interval time.Duration, publish func([]device.Reading) error) error {
	readings := make([]device.Reading, len(sites))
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
