package localserver

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"time"

	"weatheriot/internal/api"
)

func Handler(reader api.Reader, files http.FileSystem) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/map", serveMap(reader))
	mux.HandleFunc("GET /api/config", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]bool{"simulation": true, "globalModel": true})
	})
	mux.HandleFunc("GET /api/field", serveField)
	mux.Handle("GET /", http.FileServer(files))
	return mux
}

func serveMap(reader api.Reader) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		query := map[string]string{}
		for key, values := range r.URL.Query() {
			query[key] = values[0]
		}
		code, body := api.Map(r.Context(), reader, query)
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(code)
		fmt.Fprint(w, body)
	}
}

func Run(port int, handler http.Handler, refresh func(time.Time)) error {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	refresh(time.Now())
	go func() {
		for {
			select {
			case <-ctx.Done():
				return
			case <-time.After(time.Until(time.Now().Truncate(time.Minute).Add(time.Minute))):
				refresh(time.Now())
			}
		}
	}()
	server := http.Server{Addr: fmt.Sprintf("127.0.0.1:%d", port), Handler: handler, ReadHeaderTimeout: 5 * time.Second}
	log.Print("Open Weather http://", server.Addr)
	return server.ListenAndServe()
}
