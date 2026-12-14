package store

import (
	"reflect"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"weatheriot/internal/mapdata"
	"weatheriot/internal/weather"
)

func TestRecordLayout(t *testing.T) {
	const ms = 1700000000123
	at := time.UnixMilli(ms).UTC()
	reading := weather.Reading{Station: weather.Station{ID: "pl-001"}, Timestamp: at, EventID: "x"}
	page := mapdata.Page{At: at, Points: []mapdata.Point{}, Next: 3}
	current := MapManifest{Generation: at, Frames: []time.Time{at.Add(-time.Minute), at}}
	check := func(r record, wantPK, wantSK, wantExpiry string) *dynamodb.PutItemInput {
		t.Helper()
		input, err := r.marshal()
		if err != nil {
			t.Fatal(err)
		}
		row := input.Item
		pk, _ := text(row, "pk")
		sk, _ := text(row, "sk")
		expiry, ok := row["expires"].(*types.AttributeValueMemberN)
		if pk != wantPK || sk != wantSK || !ok || expiry.Value != wantExpiry {
			t.Fatalf("invalid record %s %s %v", pk, sk, expiry)
		}
		return input
	}
	raw := check(RawObservation{Reading: reading}, "RAW#07", "1700000000123#pl-001#x", "1700001800")
	if got, err := readingBody.unmarshal(raw.Item); err != nil || !reflect.DeepEqual(got, reading) {
		t.Fatal(got, err)
	}
	stored := check(MapPage{Parent: "@PL/warsaw", Number: 2, Page: page}, "MAP#@PL/warsaw", "1700000000123#2", "1700003660")
	if got, err := pageBody.unmarshal(stored.Item); err != nil || !reflect.DeepEqual(got, page) {
		t.Fatal(got, err)
	}
	pointer := check(current, "MAP#latest", "current", "1700003660")
	generation, _ := text(pointer.Item, "generation")
	frames, _ := text(pointer.Item, "frames")
	if generation != "1700000000123" || frames != "[1699999940123,1700000000123]" {
		t.Fatal("invalid manifest layout", generation, frames)
	}
	if got, err := decodeManifest(pointer.Item); err != nil || !reflect.DeepEqual(got, current) || pointer.ConditionExpression == nil {
		t.Fatal(got, err)
	}
}

func TestInvalidRecords(t *testing.T) {
	for _, row := range []item{{}, {"body": str("{")}, {"body": str("null")}, {"body": &types.AttributeValueMemberN{Value: "42"}}} {
		if _, err := pageBody.unmarshal(row); err == nil {
			t.Fatal("accepted invalid page", row)
		}
	}
	for _, row := range []item{{"generation": str("bad"), "frames": str("[]")}, {"generation": str("1700000000123"), "frames": str("bad")}} {
		if _, err := decodeManifest(row); err == nil {
			t.Fatal("accepted invalid manifest", row)
		}
	}
}
