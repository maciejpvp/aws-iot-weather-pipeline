// Package mapdata defines the versioned map pages shared by readers and writers.
package mapdata

import "time"

const History = time.Hour
const MaxFrames = 60

type Stats struct {
	Bounds      [4]float64 `json:"bounds"` // west, south, east, north of contributing devices
	Count       int        `json:"count"`
	Latitude    float64    `json:"lat"`
	Longitude   float64    `json:"lon"`
	Temperature float64    `json:"temperature"`
	Min         float64    `json:"min"`
	Max         float64    `json:"max"`
	Humidity    float64    `json:"humidity"`
	Pressure    float64    `json:"pressure"`
	Rain        *float64   `json:"rain"`
	Gauges      int        `json:"gauges"`
	WindSpeed   float64    `json:"windSpeed"`
	East        float64    `json:"east"`
	North       float64    `json:"north"`
	Latest      time.Time  `json:"latest"`
}

type Point struct {
	Name    string `json:"name"`
	Current Stats  `json:"current"`
}

func (p Point) Clone() Point {
	if p.Current.Rain != nil {
		rain := *p.Current.Rain
		p.Current.Rain = &rain
	}
	return p
}

type Page struct {
	At     time.Time `json:"at"`
	Points []Point   `json:"points"`
	Next   int       `json:"next,omitempty"`
}

type Pages map[string][]Page
