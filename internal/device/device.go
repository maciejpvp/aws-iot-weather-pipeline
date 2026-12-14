package device

import (
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"slices"
	"time"

	mqtt "github.com/eclipse/paho.mqtt.golang"

	"weatheriot/internal/weather"
)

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

type Publisher interface {
	Publish(topic string, qos byte, retained bool, payload any) mqtt.Token
}

// Publish bounds the number of unacknowledged QoS 1 messages.
func Publish(client Publisher, readings []weather.Reading) error {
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
