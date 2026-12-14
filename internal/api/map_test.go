package api

import (
	"context"
	"strconv"
	"testing"
	"time"

	"weatheriot/internal/mapdata"
)

type recorder struct {
	after   int64
	calls   int
	parent  string
	version int64
	n       int
	page    *mapdata.Page
}

func (r *recorder) Read(_ context.Context, parent string, n int, version int64) (*mapdata.Page, error) {
	r.calls++
	r.parent = parent
	r.version = version
	r.n = n
	return r.page, nil
}

func TestReadOnlySelectedPage(t *testing.T) {
	db := &recorder{page: &mapdata.Page{Points: []mapdata.Point{}}}
	for _, q := range []map[string]string{{"parent": "a/b/c/d"}, {"parent": "a//b"}, {"parent": "a#b"}, {"page": "-1"}, {"page": "10001"}, {"version": "bad"}} {
		if status, _ := Map(context.Background(), db, q); status != 400 || db.calls != 0 {
			t.Fatal(q)
		}
	}
	version := time.Now().UnixMilli()
	parent := "warsaw/Śródmieście/Nowy Świat"
	status, body := Map(context.Background(), db, map[string]string{"parent": parent, "page": "1", "version": strconv.FormatInt(version, 10)})
	if status != 200 || body != `{"at":"0001-01-01T00:00:00Z","points":[]}` || db.calls != 1 || db.parent != parent || db.n != 1 || db.version != version {
		t.Fatal(status, db)
	}
}

func (r *recorder) History(_ context.Context, parent string, n int, after int64) ([]mapdata.Page, error) {
	r.parent, r.n, r.after = parent, n, after
	r.calls++
	return []mapdata.Page{}, nil
}

func TestMissingPage(t *testing.T) {
	if status, body := Map(t.Context(), &recorder{}, nil); status != 404 || body != `{"error":"no data"}` {
		t.Fatal(status, body)
	}
}

func TestHistoryCursor(t *testing.T) {
	db := &recorder{}
	for _, q := range []map[string]string{
		{"history": "1", "after": "bad"},
		{"history": "1", "version": "1234567890123"},
		{"after": "1234567890123"},
		{"history": "all"},
	} {
		if status, _ := Map(t.Context(), db, q); status != 400 || db.calls != 0 {
			t.Fatal(q)
		}
	}
	cursor := time.Now().Add(-time.Minute).UnixMilli()
	status, body := Map(t.Context(), db, map[string]string{"parent": "warsaw", "page": "2", "history": "1", "after": strconv.FormatInt(cursor, 10)})
	if status != 200 || body != "[]" || db.calls != 1 || db.n != 2 || db.parent != "warsaw" || db.after != cursor {
		t.Fatal(status, body, db)
	}
}

func TestCountryPath(t *testing.T) {
	db := &recorder{}
	for _, parent := range []string{"@DE", "@DE/berlin/Sektor 1/Ulica 1"} {
		status, _ := Map(t.Context(), db, map[string]string{"parent": parent, "history": "1"})
		if status != 200 || db.parent != parent {
			t.Fatal(parent, status)
		}
	}
	for _, parent := range []string{"@de", "@POL", "@PL/", "@DE/a/b/c/d", "a/@PL"} {
		status, _ := Map(t.Context(), db, map[string]string{"parent": parent})
		if status != 400 {
			t.Fatal(parent, status)
		}
	}
}
