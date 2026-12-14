package store

import (
	"encoding/json"
	"fmt"
	"hash/fnv"
	"strconv"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"weatheriot/internal/mapdata"
	"weatheriot/internal/weather"
)

type item = map[string]types.AttributeValue

type key struct{ pk, sk string }

func str(v string) types.AttributeValue { return &types.AttributeValueMemberS{Value: v} }
func (k key) attributes() item          { return item{"pk": str(k.pk), "sk": str(k.sk)} }
func stamp(ms int64) string             { return fmt.Sprintf("%013d", ms) }

type jsonField[T any] string

const (
	readingBody jsonField[weather.Reading] = "body"
	pageBody    jsonField[mapdata.Page]    = "body"
	frameList   jsonField[[]int64]         = "frames"
)

func (field jsonField[T]) marshal(k key, expiry time.Time, value T) (*dynamodb.PutItemInput, error) {
	data, err := json.Marshal(value)
	if err != nil {
		return nil, err
	}
	row := k.attributes()
	row[string(field)] = str(string(data))
	row["expires"] = &types.AttributeValueMemberN{Value: strconv.FormatInt(expiry.Unix(), 10)}
	return &dynamodb.PutItemInput{Item: row}, nil
}

func text(row item, field string) (string, error) {
	attr, ok := row[field].(*types.AttributeValueMemberS)
	if !ok || attr.Value == "" {
		return "", fmt.Errorf("missing or invalid DynamoDB field %q", field)
	}
	return attr.Value, nil
}

func (field jsonField[T]) unmarshal(row item) (T, error) {
	var value T
	data, err := text(row, string(field))
	if err != nil {
		return value, err
	}
	if strings.TrimSpace(data) == "null" {
		return value, fmt.Errorf("null DynamoDB field %q", field)
	}
	if err := json.Unmarshal([]byte(data), &value); err != nil {
		return value, fmt.Errorf("decode DynamoDB field %q: %w", field, err)
	}
	return value, nil
}

const shards = 16

// RawObservation stores one station measurement.
type RawObservation struct{ weather.Reading }

func partition(shard uint32) string { return fmt.Sprintf("RAW#%02d", shard) }

func (o RawObservation) key() key {
	h := fnv.New32a()
	h.Write([]byte(o.ID))
	return key{partition(h.Sum32() % shards), stamp(o.Timestamp.UnixMilli()) + "#" + o.ID + "#" + o.EventID}
}

func (o RawObservation) marshal() (*dynamodb.PutItemInput, error) {
	return readingBody.marshal(o.key(), o.Timestamp.Add(30*time.Minute), o.Reading)
}

// MapPage identifies a page within a geographic branch and generation.
type MapPage struct {
	Parent string
	Number int
	mapdata.Page
}

func pageKey(parent string, number int, version int64) key {
	return key{"MAP#" + parent, stamp(version) + "#" + strconv.Itoa(number)}
}

func mapExpiry(at time.Time) time.Time { return at.Add(mapdata.History + time.Minute) }

func (p MapPage) marshal() (*dynamodb.PutItemInput, error) {
	return pageBody.marshal(pageKey(p.Parent, p.Number, p.At.UnixMilli()), mapExpiry(p.At), p.Page)
}

// MapManifest lists complete generations from oldest to newest.
type MapManifest struct {
	Generation time.Time
	Frames     []time.Time
}

func manifestKey() key { return key{"MAP#latest", "current"} }

func (m MapManifest) marshal() (*dynamodb.PutItemInput, error) {
	frames := make([]int64, len(m.Frames))
	for i, at := range m.Frames {
		frames[i] = at.UnixMilli()
	}
	input, err := frameList.marshal(manifestKey(), mapExpiry(m.Generation), frames)
	if err != nil {
		return nil, err
	}
	generation := str(stamp(m.Generation.UnixMilli()))
	input.Item["generation"] = generation
	input.ConditionExpression = aws.String("attribute_not_exists(pk) OR generation < :next")
	input.ExpressionAttributeValues = item{":next": generation}
	return input, nil
}

func decodeManifest(row item) (MapManifest, error) {
	generation, err := text(row, "generation")
	if err != nil {
		return MapManifest{}, err
	}
	ms, err := strconv.ParseInt(generation, 10, 64)
	if err != nil {
		return MapManifest{}, fmt.Errorf("invalid map generation: %w", err)
	}
	frames, err := frameList.unmarshal(row)
	if err != nil {
		return MapManifest{}, err
	}
	m := MapManifest{Generation: time.UnixMilli(ms).UTC(), Frames: make([]time.Time, len(frames))}
	for i, frame := range frames {
		m.Frames[i] = time.UnixMilli(frame).UTC()
	}
	return m, nil
}

func (m MapManifest) after(at time.Time) []time.Time {
	for len(m.Frames) > 0 && !m.Frames[0].After(at) {
		m.Frames = m.Frames[1:]
	}
	return m.Frames
}
