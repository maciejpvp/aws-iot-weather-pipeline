// Local map server. Use -relay to receive projected MQTT messages from local/relay.py.
package main

import (
	"context"
	"flag"
	"log"
	"net/http"
	"os"
	"strings"
	"time"

	"weatheriot/internal/aggregate"
	"weatheriot/internal/bootstrap"
	"weatheriot/internal/demo"
	"weatheriot/internal/localserver"
	"weatheriot/internal/simulate"
)

func main() {
	port := flag.Int("port", 3000, "loopback HTTP port")
	count := flag.Int("count", simulate.DefaultCount, "number of stations in the standalone European demo")
	relay := flag.Bool("relay", false, "receive projected readings locally")
	flag.Parse()
	files := http.Dir("web/dist")
	var handler http.Handler
	var refresh func(context.Context, time.Time) error
	if *relay {
		if !strings.HasPrefix(os.Getenv("AWS_ENDPOINT_URL"), "https://127.0.0.1:") || os.Getenv("TABLE") != "weather-local-map" {
			log.Fatal("expected local emulator")
		}
		db := bootstrap.OpenStore()
		handler = localserver.Handler(db, db, files)
		refresh = func(ctx context.Context, now time.Time) error {
			at := now.UTC().Truncate(time.Millisecond)
			readings, err := db.Recent(ctx, at)
			if err != nil {
				return err
			}
			pages := aggregate.Build(at, readings)
			return db.Publish(ctx, at, pages)
		}
	} else {
		sites, err := simulate.Europe(*count)
		if err != nil {
			log.Fatal(err)
		}
		timeline := demo.New(sites)
		handler = localserver.Handler(timeline, nil, files)
		refresh = func(_ context.Context, at time.Time) error {
			timeline.Advance(at)
			return nil
		}
	}
	log.Fatal(localserver.Run(*port, handler, refresh))
}
