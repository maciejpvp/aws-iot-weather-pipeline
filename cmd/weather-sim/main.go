package main

import (
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net"
	"os"
	"regexp"
	"time"

	mqtt "github.com/eclipse/paho.mqtt.golang"
)

type reading struct {
	EventID     string    `json:"event_id"`
	Station     string    `json:"station_id"`
	City        string    `json:"city"`
	Timestamp   time.Time `json:"timestamp"`
	Latitude    float64   `json:"latitude"`
	Longitude   float64   `json:"longitude"`
	Temperature float64   `json:"temperature"`
	Humidity    float64   `json:"humidity"`
	Pressure    float64   `json:"pressure"`
	WindSpeed   float64   `json:"wind_speed"`
}

func wait(token mqtt.Token) error {
	if !token.WaitTimeout(10 * time.Second) {
		return fmt.Errorf("MQTT timeout")
	}
	return token.Error()
}

func publish(endpoint, cert, key, ca string, r reading, payload []byte) error {
	host, port, err := net.SplitHostPort(endpoint)
	if err != nil || host == "" || port == "" {
		return fmt.Errorf("expected host:port")
	}
	pair, err := tls.LoadX509KeyPair(cert, key)
	if err != nil {
		return err
	}
	cfg := &tls.Config{MinVersion: tls.VersionTLS12, Certificates: []tls.Certificate{pair}, ServerName: host}
	if ca != "" {
		pem, err := os.ReadFile(ca)
		if err != nil {
			return err
		}
		cfg.RootCAs = x509.NewCertPool()
		if !cfg.RootCAs.AppendCertsFromPEM(pem) {
			return fmt.Errorf("invalid CA file")
		}
	}
	opts := mqtt.NewClientOptions().AddBroker("ssl://" + endpoint).SetTLSConfig(cfg).SetClientID(r.Station).SetAutoReconnect(false).SetProtocolVersion(4)
	client := mqtt.NewClient(opts)
	if err := wait(client.Connect()); err != nil {
		return err
	}
	defer client.Disconnect(250)
	return wait(client.Publish("weather/"+r.City+"/"+r.Station+"/telemetry", 1, false, payload))
}

func main() {
	var r reading
	flag.StringVar(&r.City, "city", "warsaw", "city slug")
	flag.StringVar(&r.Station, "station", "warsaw-001", "MQTT client ID")
	flag.Float64Var(&r.Latitude, "latitude", 52.2297, "latitude")
	flag.Float64Var(&r.Longitude, "longitude", 21.0122, "longitude")
	flag.Float64Var(&r.Temperature, "temperature", 21.5, "degrees Celsius")
	endpoint := flag.String("endpoint", "", "MQTT host:port (omit for JSON only)")
	cert := flag.String("cert", "", "station certificate PEM")
	key := flag.String("key", "", "station private key PEM")
	ca := flag.String("ca", "", "server CA PEM (defaults to system roots)")
	flag.Parse()
	slug := regexp.MustCompile("^[a-zA-Z0-9_-]+$")
	if !slug.MatchString(r.City) || !slug.MatchString(r.Station) || len(r.City) > 64 || len(r.Station) > 100 {
		log.Fatal("invalid city or station")
	}
	r.Timestamp = time.Now().UTC().Truncate(time.Millisecond)
	r.EventID = rand.Text()
	r.Humidity, r.Pressure, r.WindSpeed = 48, 1013.2, 12.5
	payload, err := json.Marshal(r)
	if err != nil {
		log.Fatal(err)
	}
	if *endpoint != "" {
		if err := publish(*endpoint, *cert, *key, *ca, r, payload); err != nil {
			log.Fatal(err)
		}
	}
	fmt.Println(string(payload))
}
