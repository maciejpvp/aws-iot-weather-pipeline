package localserver

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"time"

	"golang.org/x/sync/errgroup"

	"weatheriot/internal/api"
	"weatheriot/internal/store"
	"weatheriot/internal/weather"
)

type Recorder interface {
	Record(context.Context, store.RawObservation) error
}

// Handler enables the synthetic field only in the standalone, read-only demo.
func Handler(reader api.Reader, writer Recorder, files http.FileSystem) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/map", serveMap(reader))
	mux.HandleFunc("GET /api/config", serveConfig(writer == nil))
	if writer == nil {
		mux.HandleFunc("GET /api/field", serveField)
	} else {
		mux.HandleFunc("POST /readings", receiver(writer))
	}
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

func serveConfig(globalModel bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]bool{"simulation": true, "globalModel": globalModel})
	}
}

func receiver(db Recorder) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var batch []json.RawMessage
		if r.Header.Get("Content-Type") != "application/json" || json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20)).Decode(&batch) != nil {
			http.Error(w, "invalid batch", 400)
			return
		}
		var writes errgroup.Group
		writes.SetLimit(8)
		for _, data := range batch {
			now := time.Now()
			reading, err := weather.Decode(data)
			if err == nil {
				err = reading.ValidateAt(now)
			}
			if err != nil {
				log.Printf("Ignoring reading: %v", err)
				continue
			}
			observation := store.RawObservation{Reading: reading}
			writes.Go(func() error { return db.Record(r.Context(), observation) })
		}
		if err := writes.Wait(); err != nil {
			log.Print(err)
			http.Error(w, "write failed", 500)
			return
		}
		w.WriteHeader(204)
	}
}

func Run(port int, handler http.Handler, refresh func(context.Context, time.Time) error) error {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	update := func() {
		deadline, stop := context.WithTimeout(ctx, 55*time.Second)
		defer stop()
		if err := refresh(deadline, time.Now()); err != nil {
			log.Print(err)
		}
	}
	update()
	go func() {
		for {
			select {
			case <-ctx.Done():
				return
			case <-time.After(time.Until(time.Now().Truncate(time.Minute).Add(time.Minute))):
				update()
			}
		}
	}()
	server := http.Server{Addr: fmt.Sprintf("127.0.0.1:%d", port), Handler: handler, ReadHeaderTimeout: 5 * time.Second}
	log.Print("WeatherIoT http://", server.Addr)
	return server.ListenAndServe()
}
