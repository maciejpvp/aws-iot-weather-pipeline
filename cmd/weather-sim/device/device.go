package device

import (
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"regexp"
	"slices"
	"time"

	mqtt "github.com/eclipse/paho.mqtt.golang"
)

type Station struct {
	ID        string  `json:"station_id"`
	City      string  `json:"city"`
	Latitude  float64 `json:"latitude"`
	Longitude float64 `json:"longitude"`
}

var slug = regexp.MustCompile("^[a-zA-Z0-9_-]+$")

func (s Station) Validate() error {
	if !slug.MatchString(s.City) || !slug.MatchString(s.ID) || len(s.City) > 64 || len(s.ID) > 100 {
		return fmt.Errorf("invalid city or station")
	}
	return nil
}

type Reading struct {
	Station
	EventID     string    `json:"event_id"`
	Timestamp   time.Time `json:"timestamp"`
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

func Connect(endpoint, cert, key, ca, clientID string) (mqtt.Client, error) {
	host, port, err := net.SplitHostPort(endpoint)
	if err != nil || host == "" || port == "" {
		return nil, fmt.Errorf("expected host:port")
	}
	pair, err := tls.LoadX509KeyPair(cert, key)
	if err != nil {
		return nil, err
	}
	cfg := &tls.Config{MinVersion: tls.VersionTLS12, Certificates: []tls.Certificate{pair}, ServerName: host}
	if ca != "" {
		pem, err := os.ReadFile(ca)
		if err != nil {
			return nil, err
		}
		cfg.RootCAs = x509.NewCertPool()
		if !cfg.RootCAs.AppendCertsFromPEM(pem) {
			return nil, fmt.Errorf("invalid CA file")
		}
	}
	opts := mqtt.NewClientOptions().AddBroker("ssl://" + endpoint).SetTLSConfig(cfg).SetClientID(clientID).SetAutoReconnect(false).SetProtocolVersion(4)
	client := mqtt.NewClient(opts)
	if err := wait(client.Connect()); err != nil {
		return nil, err
	}

	return client, nil
}

// Publish bounds the number of unacknowledged QoS 1 messages.
func Publish(client mqtt.Client, readings []Reading) error {
	for batch := range slices.Chunk(readings, 100) {
		var pending []mqtt.Token
		for _, r := range batch {
			payload, err := json.Marshal(r)
			if err != nil {
				return err
			}
			pending = append(pending, client.Publish("weather/"+r.City+"/"+r.ID+"/telemetry", 1, false, payload))
		}
		for _, token := range pending {
			if err := wait(token); err != nil {
				return err
			}
		}
	}
	return nil
}
