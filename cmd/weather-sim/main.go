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
	flag.StringVar(&station.Country, "country", "", "optional two-letter uppercase country code")
	flag.StringVar(&station.City, "city", "warsaw", "city slug")
	flag.StringVar(&station.ID, "station", "warsaw-001", "MQTT client ID")
	flag.Float64Var(&station.Latitude, "latitude", 52.2297, "latitude")
	flag.Float64Var(&station.Longitude, "longitude", 21.0122, "longitude")
	flag.StringVar(&station.District, "district", "Śródmieście", "district name")
	flag.StringVar(&station.Street, "street", "Marszałkowska", "street name")
	rain := flag.Float64("rain", 0, "rain intensity in mm/h for a manual reading")
	wind := flag.Float64("wind-direction", 145, "downwind bearing in degrees")
	urban := flag.Bool("urban", false, "cluster sensors by city (default in Europe)")
	poland := flag.Bool("poland", false, "restrict the fleet to Poland (add -urban for cities)")
	temperature := flag.Float64("temperature", 21.5, "degrees Celsius for a manual reading")
	endpoint := flag.String("endpoint", "", "MQTT host:port (omit for JSON only)")
	cert := flag.String("cert", "", "client certificate PEM")
	key := flag.String("key", "", "client private key PEM")
	ca := flag.String("ca", "", "server CA PEM (defaults to system roots)")
	fleet := flag.Bool("fleet", false, "simulate European stations via the weather-fleet gateway")
	count := flag.Int("count", simulate.DefaultCount, "number of European fleet stations (3000 for Polish modes)")
	interval := flag.Int64("interval", 120, "seconds between simulated sweeps")
	once := flag.Bool("once", false, "stop after one simulated sweep")
	model := flag.Bool("simulate", false, "simulate weather for the configured single station")
	flag.Parse()
	if (*urban || *poland) && !*fleet {
		return fmt.Errorf("-urban and -poland require -fleet")
	}
	if *poland {
		explicit := false
		flag.Visit(func(f *flag.Flag) {
			if f.Name == "count" {
				explicit = true
			}
		})
		if !explicit {
			*count = 3000
		}
	}
	if *rain < 0 || *rain > 1000 {
		return fmt.Errorf("invalid rain intensity")
	}
	if *wind < 0 || *wind >= 360 {
		return fmt.Errorf("wind direction must be in [0,360)")
	}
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
		if *poland && *urban {
			sites, err = simulate.Urban(*count)
		} else if *poland {
			sites, err = simulate.Poland(*count)
		} else {
			sites, err = simulate.Europe(*count)
		}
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
		Humidity:    48, Pressure: 1013.2, WindSpeed: 12.5, WindDirection: *wind, Rain: rain,
	}})
}
