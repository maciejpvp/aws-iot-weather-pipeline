package api

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"weatheriot/internal/mapdata"
	"weatheriot/internal/weather"
)

type Reader interface {
	History(ctx context.Context, parent string, n int, after int64) ([]mapdata.Page, error)
	// Read selects the latest generation when version is zero and returns nil for a missing page.
	Read(ctx context.Context, parent string, n int, version int64) (*mapdata.Page, error)
}

func Map(ctx context.Context, db Reader, query map[string]string) (int, string) {
	parent := query["parent"]
	if parent != "" {
		parts := strings.Split(parent, "/")
		if weather.CountryGroup(parts[0]) {
			parts = parts[1:]
		}
		if len(parts) > 3 {
			return 400, `{"error":"invalid depth"}`
		}
		for _, part := range parts {
			if !weather.ValidName(part) {
				return 400, `{"error":"invalid parent"}`
			}
		}
	}
	n := 0
	rawVersion := query["version"]
	if query["page"] != "" {
		page, err := strconv.Atoi(query["page"])
		if err != nil || page < 0 || page > 10000 {
			return 400, `{"error":"invalid page"}`
		}
		n = page
	}
	if query["history"] != "" || query["after"] != "" {
		if query["history"] != "1" || rawVersion != "" {
			return 400, `{"error":"invalid history request"}`
		}
		var after int64
		if raw := query["after"]; raw != "" {
			ms, err := strconv.ParseInt(raw, 10, 64)
			if err != nil || ms <= 0 || len(raw) != 13 {
				return 400, `{"error":"invalid cursor"}`
			}
			after = ms
		}
		frames, err := db.History(ctx, parent, n, max(after, time.Now().Add(-mapdata.History).UnixMilli()))
		if err != nil {
			log.Printf("read timeline: %v", err)
			return 503, `{"error":"unavailable"}`
		}
		return snapshot(frames)
	}
	var version int64
	if rawVersion != "" {
		ms, err := strconv.ParseInt(rawVersion, 10, 64)
		age := time.Since(time.UnixMilli(ms))
		if err != nil || len(rawVersion) != 13 || age < -time.Minute || age >= mapdata.History {
			return 400, `{"error":"invalid version"}`
		}
		version = ms
	}
	page, err := db.Read(ctx, parent, n, version)
	if err != nil {
		log.Printf("read map: %v", err)
		return http.StatusServiceUnavailable, `{"error":"unavailable"}`
	}
	if page == nil {
		return 404, `{"error":"no data"}`
	}
	return snapshot(page)
}

func snapshot(value any) (int, string) {
	body, err := json.Marshal(value)
	if err != nil {
		return 500, `{"error":"invalid snapshot"}`
	}
	return 200, string(body)
}
