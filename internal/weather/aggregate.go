package weather

import (
	"math"
	"slices"
	"strings"
	"time"
)

// Freshness limits how long a station can contribute to one snapshot.
// History is independent of the sensor reporting interval.
const Freshness = 5 * time.Minute
const History = time.Hour
const MaxFrames = 60
const PageSize = 50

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

type Page struct {
	At     time.Time `json:"at"`
	Points []Point   `json:"points"`
	Next   int       `json:"next,omitempty"`
}

type Pages map[string][]Page

func (s *Stats) add(r Reading) {
	if s.Count == 0 {
		s.Min, s.Max = r.Temperature, r.Temperature
		s.Bounds = [4]float64{r.Longitude, r.Latitude, r.Longitude, r.Latitude}
	}
	s.Bounds[0] = min(s.Bounds[0], r.Longitude)
	s.Bounds[1] = min(s.Bounds[1], r.Latitude)
	s.Bounds[2] = max(s.Bounds[2], r.Longitude)
	s.Bounds[3] = max(s.Bounds[3], r.Latitude)
	s.Count++
	s.Min = min(s.Min, r.Temperature)
	s.Max = max(s.Max, r.Temperature)
	if r.Timestamp.After(s.Latest) {
		s.Latest = r.Timestamp
	}
	// Incremental means. Average vector components so 359° and 1° point north.
	mean := func(value *float64, x float64) { *value += (x - *value) / float64(s.Count) }
	mean(&s.Temperature, r.Temperature)
	mean(&s.Latitude, r.Latitude)
	mean(&s.Longitude, r.Longitude)
	mean(&s.Humidity, r.Humidity)
	mean(&s.Pressure, r.Pressure)
	mean(&s.WindSpeed, r.WindSpeed)
	if r.Rain != nil {
		if s.Rain == nil {
			s.Rain = new(float64)
		}
		s.Gauges++
		*s.Rain += (*r.Rain - *s.Rain) / float64(s.Gauges)
	}
	angle := r.WindDirection * math.Pi / 180
	mean(&s.East, r.WindSpeed*math.Sin(angle))
	mean(&s.North, r.WindSpeed*math.Cos(angle))
}

// Walk visits the optional country and then the original four levels.
// The @ prefix cannot collide with a city slug.
func (s Station) Walk(visit func(parent, name string)) {
	parent := ""
	if s.Country != "" {
		parent = "@" + s.Country
		visit("", parent)
	}
	for _, name := range []string{s.City, s.District, s.Street} {
		visit(parent, name)
		if parent != "" {
			parent += "/"
		}
		parent += name
	}
	visit(parent, s.ID)
}

// Group accumulates one geographic branch from one reading per station.
type Group map[string]*Point

func (g Group) Add(name string, r Reading) {
	if g[name] == nil {
		g[name] = &Point{Name: name}
	}
	g[name].Current.add(r)
}

func (g Group) Pages(at time.Time) []Page {
	points := make([]Point, 0, len(g))
	size := PageSize
	for _, p := range g {
		points = append(points, *p)
		// Fit the European country overview into a single bounded page.
		if CountryGroup(p.Name) {
			size = 64
		}
	}
	slices.SortFunc(points, func(a, b Point) int { return strings.Compare(a.Name, b.Name) })
	var pages []Page
	for {
		end := min(len(points), size)
		page := Page{At: at, Points: points[:end]}
		if end < len(points) {
			page.Next = len(pages) + 1
		}
		pages = append(pages, page)
		if page.Next == 0 {
			return pages
		}
		points = points[end:]
	}
}

// Aggregate builds a single timestamped snapshot. Each station contributes
// its latest fresh sample exactly once, independent of the reporting cadence.
func Aggregate(at time.Time, readings []Reading) Pages {
	latest := make(map[string]Reading)
	for _, r := range readings {
		age := at.Sub(r.Timestamp)
		if age < 0 || age >= Freshness {
			continue
		}
		old, ok := latest[r.ID]
		if !ok || r.Timestamp.After(old.Timestamp) || (r.Timestamp.Equal(old.Timestamp) && r.EventID > old.EventID) {
			latest[r.ID] = r
		}
	}
	groups := map[string]Group{"": {}}
	for _, r := range latest {
		r.Walk(func(parent, name string) {
			if groups[parent] == nil {
				groups[parent] = Group{}
			}
			groups[parent].Add(name, r)
		})
	}
	pages := Pages{}
	for parent, group := range groups {
		pages[parent] = group.Pages(at)
	}
	return pages
}
