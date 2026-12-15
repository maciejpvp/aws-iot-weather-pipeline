package localserver

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"

	"weatheriot/internal/mapdata"
)

type testStore struct{}

func (*testStore) Read(_ context.Context, parent string, _ int, _ int64) (*mapdata.Page, error) {
	return &mapdata.Page{Points: []mapdata.Point{{Name: parent}}}, nil
}

func (*testStore) History(context.Context, string, int, int64) ([]mapdata.Page, error) {
	return []mapdata.Page{}, nil
}

func TestRoutes(t *testing.T) {
	db := &testStore{}
	files := http.FS(fstest.MapFS{"index.html": {Data: []byte("home")}})
	demo := Handler(db, files)
	for _, test := range []struct {
		method, path string
		status       int
		want         string
	}{
		{"GET", "/", 200, "home"},
		{"GET", "/api/config", 200, `"globalModel":true`},
		{"GET", "/api/map?parent=warsaw&parent=other", 200, `"warsaw"`},
		{"GET", "/api/map?history=1", 200, "[]"},
		{"GET", "/api/field", 400, "invalid weather tile"},
		{"POST", "/readings", 405, ""},
	} {
		req := httptest.NewRequest(test.method, test.path, nil)
		w := httptest.NewRecorder()
		demo.ServeHTTP(w, req)
		if w.Code != test.status || !strings.Contains(w.Body.String(), test.want) {
			t.Errorf("%s %s: got %d %q", test.method, test.path, w.Code, w.Body.String())
		}
	}
}
