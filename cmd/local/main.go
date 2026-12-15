// Standalone map demo with synthetic history and a global weather field.
package main

import (
	"flag"
	"log"
	"net/http"

	"weatheriot/internal/demo"
	"weatheriot/internal/localserver"
	"weatheriot/internal/simulate"
)

func main() {
	port := flag.Int("port", 3000, "loopback HTTP port")
	count := flag.Int("count", simulate.DefaultCount, "number of stations in the standalone European demo")
	flag.Parse()
	sites, err := simulate.Europe(*count)
	if err != nil {
		log.Fatal(err)
	}
	timeline := demo.New(sites)
	log.Fatal(localserver.Run(*port, localserver.Handler(timeline, http.Dir("web/dist")), timeline.Advance))
}
