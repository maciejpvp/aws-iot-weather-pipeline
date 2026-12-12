package main

import (
	"crypto/rand"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"os"
	"time"

	mqtt "github.com/eclipse/paho.mqtt.golang"
	"weatheriot/cmd/weather-sim/device"
	"weatheriot/cmd/weather-sim/simulate"
)

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	var station device.Station
	flag.StringVar(&station.City, "city", "warsaw", "city slug")
	flag.StringVar(&station.ID, "station", "warsaw-001", "MQTT client ID")
	flag.Float64Var(&station.Latitude, "latitude", 52.2297, "latitude")
	flag.Float64Var(&station.Longitude, "longitude", 21.0122, "longitude")
	temperature := flag.Float64("temperature", 21.5, "degrees Celsius for a manual reading")
	endpoint := flag.String("endpoint", "", "MQTT host:port (omit for JSON only)")
	cert := flag.String("cert", "", "client certificate PEM")
	key := flag.String("key", "", "client private key PEM")
	ca := flag.String("ca", "", "server CA PEM (defaults to system roots)")
	fleet := flag.Bool("fleet", false, "simulate Polish stations via the weather-fleet gateway")
	count := flag.Int("count", 3000, "number of fleet stations")
	interval := flag.Int64("interval", 120, "seconds between simulated sweeps")
	once := flag.Bool("once", false, "stop after one simulated sweep")
	model := flag.Bool("simulate", false, "simulate weather for the configured single station")
	flag.Parse()
	if *interval < 1 || *interval > int64((1<<63-1)/time.Second) {
		return fmt.Errorf("invalid interval")
	}
	period := time.Duration(*interval) * time.Second
	if *once {
		period = 0
	}
	var sites []simulate.Site
	clientID := station.ID
	if *fleet {
		var err error
		sites, err = simulate.Poland(*count)
		if err != nil {
			return err
		}
		clientID = "weather-fleet"
	} else {
		if err := station.Validate(); err != nil {
			return err
		}
		if *model {
			sites = []simulate.Site{{Station: station}}
		}
	}
	var client mqtt.Client

	if *endpoint != "" {
		var err error
		client, err = device.Connect(*endpoint, *cert, *key, *ca, clientID)
		if err != nil {
			return err
		}
		defer client.Disconnect(250)
	}
	publish := func(readings []device.Reading) error {
		if client != nil {
			if err := device.Publish(client, readings); err != nil {
				return err
			}
			if sites != nil {
				log.Printf("MQTT acknowledged %d stations", len(readings))
				return nil
			}
		}
		encoder := json.NewEncoder(os.Stdout)
		for _, r := range readings {
			if err := encoder.Encode(r); err != nil {
				return err
			}
		}
		return nil
	}
	if sites != nil {
		return simulate.Run(sites, period, publish)
	}
	return publish([]device.Reading{{
		Station:     station,
		Timestamp:   time.Now().UTC().Truncate(time.Millisecond),
		EventID:     rand.Text(),
		Temperature: *temperature,
		Humidity:    48, Pressure: 1013.2, WindSpeed: 12.5,
	}})
}
