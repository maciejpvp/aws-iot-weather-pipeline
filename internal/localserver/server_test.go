package localserver

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"weatheriot/internal/mapdata"
	"weatheriot/internal/store"
	"weatheriot/internal/weather"
)

type testStore struct{ recorded string }

func (s *testStore) Record(_ context.Context, r store.RawObservation) error {
	s.recorded = r.ID
	return nil
}

func (*testStore) Read(_ context.Context, parent string, _ int, _ int64) (*mapdata.Page, error) {
	return &mapdata.Page{Points: []mapdata.Point{{Name: parent}}}, nil
}

func (*testStore) History(context.Context, string, int, int64) ([]mapdata.Page, error) {
	return []mapdata.Page{}, nil
}

func TestRoutes(t *testing.T) {
	db := &testStore{}
	files := http.FS(fstest.MapFS{"index.html": {Data: []byte("home")}})
	demo, relay := Handler(db, nil, files), Handler(db, db, files)
	batch, err := json.Marshal([]weather.Reading{{}, {
		Station: weather.Station{ID: "one", City: "warsaw", District: "Wola", Street: "Prosta"},
		EventID: "x", Timestamp: time.Now(), Pressure: 1000,
	}})
	if err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		handler            http.Handler
		method, path, body string
		status             int
		want               string
	}{
		{demo, "GET", "/", "", 200, "home"},
		{demo, "GET", "/api/config", "", 200, `"globalModel":true`},
		{relay, "GET", "/api/config", "", 200, `"globalModel":false`},
		{demo, "GET", "/api/map?parent=warsaw&parent=other", "", 200, `"warsaw"`},
		{relay, "GET", "/api/map?history=1", "", 200, "[]"},
		{demo, "GET", "/api/field", "", 400, "invalid weather tile"},
		{relay, "GET", "/api/field", "", 404, ""},
		{demo, "POST", "/readings", string(batch), 405, ""},
		{relay, "POST", "/readings", "{}", 400, "invalid batch"},
		{relay, "POST", "/readings", string(batch), 204, ""},
	} {
		req := httptest.NewRequest(test.method, test.path, strings.NewReader(test.body))
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		test.handler.ServeHTTP(w, req)
		if w.Code != test.status || !strings.Contains(w.Body.String(), test.want) {
			t.Errorf("%s %s: got %d %q", test.method, test.path, w.Code, w.Body.String())
		}
	}
	if db.recorded != "one" {
		t.Fatal("missing valid reading")
	}
}
