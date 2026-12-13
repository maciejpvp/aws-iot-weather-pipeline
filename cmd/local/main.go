// Local map server. Use -relay to receive projected MQTT messages from local/relay.py.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"strings"
	"time"

	"golang.org/x/sync/errgroup"

	"weatheriot/cmd/weather-sim/simulate"
	"weatheriot/internal/api"
	"weatheriot/internal/store"
	"weatheriot/internal/weather"
)

func receiver(db *store.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var batch []json.RawMessage
		if r.Header.Get("Content-Type") != "application/json" || json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20)).Decode(&batch) != nil {
			http.Error(w, "invalid batch", 400)
			return
		}
		var writes errgroup.Group
		writes.SetLimit(8)
		for _, data := range batch {
			reading, err := weather.Decode(data, time.Now())
			if err != nil {
				log.Printf("Ignoring reading: %v", err)
				continue
			}
			writes.Go(func() error { return db.Record(r.Context(), reading) })
		}
		if err := writes.Wait(); err != nil {
			log.Print(err)
			http.Error(w, "write failed", 500)
			return
		}
		w.WriteHeader(204)
	}
}

func main() {
	port := flag.Int("port", 3000, "loopback HTTP port")
	count := flag.Int("count", simulate.DefaultCount, "number of stations in the standalone European demo")
	relay := flag.Bool("relay", false, "receive projected readings locally")
	flag.Parse()
	mux := http.NewServeMux()
	var reader api.Reader
	var refresh func()
	if *relay {
		if !strings.HasPrefix(os.Getenv("AWS_ENDPOINT_URL"), "https://127.0.0.1:") || os.Getenv("TABLE") != "weather-local-map" {
			log.Fatal("expected local emulator")
		}
		db := store.Open()
		reader = db
		mux.HandleFunc("POST /readings", receiver(db))
		refresh = func() {
			ctx, cancel := context.WithTimeout(context.Background(), 55*time.Second)
			defer cancel()
			if err := db.Refresh(ctx); err != nil {
				log.Print(err)
			}
		}
	} else {
		sites, err := simulate.Europe(*count)
		if err != nil {
			log.Fatal(err)
		}
		demo := &simulation{sites: sites}
		mux.HandleFunc("GET /api/field", serveField)
		reader = demo
		refresh = func() { demo.advance(time.Now().UTC().Truncate(time.Minute)) }
	}
	refresh()
	go func() {
		for {
			time.Sleep(time.Until(time.Now().Truncate(time.Minute).Add(time.Minute)))
			refresh()
		}
	}()
	mux.HandleFunc("GET /api/map", func(w http.ResponseWriter, r *http.Request) {
		query := map[string]string{}
		for key, values := range r.URL.Query() {
			query[key] = values[0]
		}
		code, body := api.Map(r.Context(), reader, query)
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(code)
		fmt.Fprint(w, body)
	})
	mux.HandleFunc("GET /api/config", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]bool{"simulation": true, "globalModel": !*relay})
	})
	mux.Handle("GET /", http.FileServer(http.Dir("web/dist")))
	server := http.Server{Addr: fmt.Sprintf("127.0.0.1:%d", *port), Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	log.Print("WeatherIoT http://", server.Addr)
	log.Fatal(server.ListenAndServe())
}
