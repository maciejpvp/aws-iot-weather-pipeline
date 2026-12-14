package aggregate

import (
	"context"
	"math"
	"slices"
	"strings"
	"time"

	"weatheriot/internal/mapdata"
	"weatheriot/internal/weather"
)

const pageSize = 50

func add(s *mapdata.Stats, r weather.Reading) {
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
func Walk(s weather.Station, visit func(parent, name string)) {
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
type Group struct {
	points map[string]*mapdata.Point
}

func (g *Group) Add(name string, r weather.Reading) {
	if g.points == nil {
		g.points = make(map[string]*mapdata.Point)
	}
	if g.points[name] == nil {
		g.points[name] = &mapdata.Point{Name: name}
	}
	add(&g.points[name].Current, r)
}

func (g Group) Pages(at time.Time) []mapdata.Page {
	points := make([]mapdata.Point, 0, len(g.points))
	size := pageSize
	for _, p := range g.points {
		points = append(points, p.Clone())
		// Fit the European country overview into a single bounded page.
		if weather.CountryGroup(p.Name) {
			size = 64
		}
	}
	slices.SortFunc(points, func(a, b mapdata.Point) int { return strings.Compare(a.Name, b.Name) })
	var pages []mapdata.Page
	for {
		end := min(len(points), size)
		page := mapdata.Page{At: at, Points: points[:end:end]}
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

// Build creates a single timestamped snapshot. Each station contributes
// its latest fresh sample exactly once, independent of the reporting cadence.
func Build(at time.Time, readings []weather.Reading) mapdata.Pages {
	latest := make(map[string]weather.Reading)
	for _, r := range readings {
		age := at.Sub(r.Timestamp)
		if age < 0 || age >= weather.Freshness {
			continue
		}
		old, ok := latest[r.ID]
		if !ok || r.Timestamp.After(old.Timestamp) || (r.Timestamp.Equal(old.Timestamp) && r.EventID > old.EventID) {
			latest[r.ID] = r
		}
	}
	groups := map[string]*Group{"": {}}
	for _, r := range latest {
		Walk(r.Station, func(parent, name string) {
			if groups[parent] == nil {
				groups[parent] = &Group{}
			}
			groups[parent].Add(name, r)
		})
	}
	pages := mapdata.Pages{}
	for parent, group := range groups {
		pages[parent] = group.Pages(at)
	}
	return pages
}

type Store interface {
	Recent(context.Context, time.Time) ([]weather.Reading, error)
	Publish(context.Context, time.Time, mapdata.Pages) error
}

// Refresh uses one cutoff for both the measurement window and the published version.
func Refresh(ctx context.Context, db Store, at time.Time) error {
	at = at.UTC().Truncate(time.Millisecond)
	readings, err := db.Recent(ctx, at)
	if err != nil {
		return err
	}
	return db.Publish(ctx, at, Build(at, readings))
}
