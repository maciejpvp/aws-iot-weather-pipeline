package device

import (
	"encoding/json"
	"testing"
	"time"

	mqtt "github.com/eclipse/paho.mqtt.golang"

	"weatheriot/internal/weather"
)

type testClient struct {
	t             *testing.T
	pending, sent int
}

type ack struct {
	mqtt.Token
	client *testClient
}

func (a ack) WaitTimeout(time.Duration) bool {
	a.client.pending--
	return true
}
func (a ack) Error() error { return nil }

func (c *testClient) Publish(topic string, qos byte, retained bool, payload interface{}) mqtt.Token {
	c.sent++
	c.pending++
	if topic != "weather/warsaw/pl-756135/telemetry" || qos != 1 || retained || c.pending > 100 {
		c.t.Fatalf("unexpected publish %s qos=%d retained=%t pending=%d", topic, qos, retained, c.pending)
	}
	var r weather.Reading
	if err := json.Unmarshal(payload.([]byte), &r); err != nil || r.ID != "pl-756135" {
		c.t.Fatalf("invalid payload %s", payload)
	}
	return ack{client: c}
}

func TestPublish(t *testing.T) {
	c := &testClient{t: t}
	readings := make([]weather.Reading, 101)
	for i := range readings {
		readings[i].Station = weather.Station{ID: "pl-756135", City: "warsaw"}
	}
	if err := Publish(c, readings); err != nil || c.sent != 101 || c.pending != 0 {
		t.Fatalf("pending=%d err=%v", c.pending, err)
	}
}
