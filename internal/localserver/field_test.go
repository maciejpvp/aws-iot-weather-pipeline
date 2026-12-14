package localserver

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"testing"
	"time"
)

func TestGridBoundaries(t *testing.T) {
	at := time.Now().UnixMilli()
	grid := func(x, y int) []cell {
		t.Helper()
		w := httptest.NewRecorder()
		serveField(w, httptest.NewRequest("GET", fmt.Sprintf("/api/field?z=1&x=%d&y=%d&at=%d", x, y, at), nil))
		var data []cell
		if err := json.Unmarshal(w.Body.Bytes(), &data); err != nil || len(data) != 73*73 {
			t.Fatalf("invalid tile: %v, %d", err, len(data))
		}
		return data
	}
	a, b, c := grid(0, 0), grid(1, 0), grid(0, 1)
	for i := range 73 {
		if a[i*73+72] != b[i*73] || a[i*73] != b[i*73+72] || a[72*73+i] != c[i] {
			t.Fatalf("seam at index %d", i)
		}
	}
}

func TestInvalidTile(t *testing.T) {
	for _, query := range []string{"z=0&x=0&y=0&at=0", "z=1&x=2&y=0", "z=-1&x=0&y=0", "z=20&x=0&y=0", "z=0&x=0&y=-1", ""} {
		w := httptest.NewRecorder()
		serveField(w, httptest.NewRequest("GET", fmt.Sprintf("/api/field?%s&at=%d", query, time.Now().UnixMilli()), nil))
		if w.Code != 400 {
			t.Errorf("%s got %d", query, w.Code)
		}
	}
}
