package demo

import (
	"context"
	"slices"
	"sync"
	"time"

	"weatheriot/internal/aggregate"
	"weatheriot/internal/mapdata"
	"weatheriot/internal/simulate"
)

type snapshot struct {
	at       time.Time
	overview []mapdata.Page
}

type member struct {
	index int
	name  string
}

type Timeline struct {
	mu       sync.RWMutex
	sites    []simulate.Site
	branches map[string][]member
	frames   []snapshot
}

func New(sites []simulate.Site) *Timeline {
	s := &Timeline{sites: slices.Clone(sites), branches: make(map[string][]member)}
	for i, site := range s.sites {
		aggregate.Walk(site.Station, func(parent, name string) {
			s.branches[parent] = append(s.branches[parent], member{i, name})
		})
	}
	return s
}

// Sites are immutable, and their weather only depends on the event time.
// Cache the overview and regenerate requested branches without retaining
// an hour of individual device readings and intermediate pages in memory.
func (s *Timeline) pages(parent string, at time.Time) []mapdata.Page {
	group := aggregate.Group{}
	for _, m := range s.branches[parent] {
		group.Add(m.name, s.sites[m.index].Reading(at))
	}
	return group.Pages(at)
}

func (s *Timeline) Advance(now time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now = now.UTC().Truncate(time.Minute)
	start := now.Add(-time.Duration(mapdata.MaxFrames-1) * time.Minute)
	if n := len(s.frames); n > 0 {
		if next := s.frames[n-1].at.Add(time.Minute); next.After(start) {
			start = next
		}
	}
	for at := start; !at.After(now); at = at.Add(time.Minute) {
		next := snapshot{at, s.pages("", at)}
		s.frames = append(s.frames, next)
		if len(s.frames) > mapdata.MaxFrames {
			s.frames[0] = snapshot{}
			s.frames = s.frames[1:]
		}
	}
}

func (s *Timeline) snapshots() []snapshot {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return slices.Clone(s.frames)
}

func (s *Timeline) page(f snapshot, parent string, n int) (mapdata.Page, bool) {
	group := f.overview
	if parent != "" {
		group = s.pages(parent, f.at)
	}
	if n >= len(group) || parent != "" && len(group[n].Points) == 0 {
		return mapdata.Page{At: f.at, Points: []mapdata.Point{}}, false
	}
	page := group[n]
	if parent == "" {
		// Only the overview shares points with cached snapshots.
		points := make([]mapdata.Point, len(page.Points))
		for i, p := range page.Points {
			points[i] = p.Clone()
		}
		page.Points = points
	}
	return page, true
}

func (s *Timeline) History(ctx context.Context, parent string, n int, after int64) ([]mapdata.Page, error) {
	frames := []mapdata.Page{}
	for _, f := range s.snapshots() {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if f.at.UnixMilli() <= after {
			continue
		}
		page, _ := s.page(f, parent, n)
		frames = append(frames, page)
	}
	return frames, nil
}

func (s *Timeline) Read(_ context.Context, parent string, n int, version int64) (*mapdata.Page, error) {
	frames := s.snapshots()
	for i := len(frames) - 1; i >= 0; i-- {
		f := frames[i]
		if version != 0 && version != f.at.UnixMilli() {
			continue
		}
		if page, ok := s.page(f, parent, n); ok {
			return &page, nil
		}
		break
	}
	return nil, nil
}
