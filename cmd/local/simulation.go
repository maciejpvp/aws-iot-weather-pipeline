package main

import (
	"context"
	"encoding/json"
	"strconv"
	"sync"
	"time"

	"weatheriot/cmd/weather-sim/simulate"
	"weatheriot/internal/weather"
)

type snapshot struct {
	at       time.Time
	overview []weather.Page
}

type member struct {
	index int
	name  string
}

type simulation struct {
	mu       sync.RWMutex
	sites    []simulate.Site
	branches map[string][]member
	frames   []snapshot
}

// Sites are immutable, and their weather only depends on the event time.
// Cache the overview and regenerate requested branches without retaining
// an hour of individual device readings and intermediate pages in memory.
func (s *simulation) pages(parent string, at time.Time) []weather.Page {
	group := weather.Group{}
	for _, m := range s.branches[parent] {
		group.Add(m.name, s.sites[m.index].Reading(at))
	}
	return group.Pages(at)
}

func (s *simulation) advance(now time.Time) {
	if s.branches == nil {
		s.branches = make(map[string][]member)
		for i, site := range s.sites {
			site.Walk(func(parent, name string) { s.branches[parent] = append(s.branches[parent], member{i, name}) })
		}
	}
	start := now.Add(-time.Duration(weather.MaxFrames-1) * time.Minute)
	if n := len(s.frames); n > 0 {
		if next := s.frames[n-1].at.Add(time.Minute); next.After(start) {
			start = next
		}
	}
	for at := start; !at.After(now); at = at.Add(time.Minute) {
		next := snapshot{at, s.pages("", at)}
		s.mu.Lock()
		s.frames = append(s.frames, next)
		if len(s.frames) > weather.MaxFrames {
			s.frames[0] = snapshot{}
			s.frames = s.frames[1:]
		}
		s.mu.Unlock()
	}
}

func (s *simulation) snapshots() []snapshot {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return append([]snapshot(nil), s.frames...)
}

func (s *simulation) page(f snapshot, parent string, n int) (weather.Page, bool) {
	group := f.overview
	if parent != "" {
		group = s.pages(parent, f.at)
	}
	if n >= len(group) || parent != "" && len(group[n].Points) == 0 {
		return weather.Page{At: f.at, Points: []weather.Point{}}, false
	}
	return group[n], true
}

func (s *simulation) History(ctx context.Context, parent string, n int, after int64) ([]weather.Page, error) {
	frames := []weather.Page{}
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

func (s *simulation) Read(_ context.Context, parent string, n int, version string) ([]byte, error) {
	frames := s.snapshots()
	for i := len(frames) - 1; i >= 0; i-- {
		f := frames[i]
		if version != "" && version != strconv.FormatInt(f.at.UnixMilli(), 10) {
			continue
		}
		if page, ok := s.page(f, parent, n); ok {
			return json.Marshal(page)
		}
		break
	}
	return nil, nil
}
