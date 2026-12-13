// Package store separates short-lived, sharded measurements from immutable map pages.
package store

import (
	"context"
	"encoding/json"
	"fmt"
	"hash/fnv"
	"os"
	"strconv"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"weatheriot/internal/weather"
)

const shards = 16

type Store struct {
	db    *dynamodb.Client
	table *string
}

func Open() *Store {
	cfg, err := config.LoadDefaultConfig(context.Background())
	if err != nil {
		panic(err)
	}
	return &Store{dynamodb.NewFromConfig(cfg), aws.String(os.Getenv("TABLE"))}
}

type item = map[string]types.AttributeValue

func str(v string) types.AttributeValue { return &types.AttributeValueMemberS{Value: v} }
func key(pk, sk string) item            { return item{"pk": str(pk), "sk": str(sk)} }
func expires(t time.Time) types.AttributeValue {
	return &types.AttributeValueMemberN{Value: strconv.FormatInt(t.Unix(), 10)}
}

func rawKey(shard uint32) string { return fmt.Sprintf("RAW#%02d", shard) }
func stamp(t time.Time) string   { return fmt.Sprintf("%013d", t.UnixMilli()) }

func (s *Store) Record(ctx context.Context, r weather.Reading) error {
	h := fnv.New32a()
	h.Write([]byte(r.ID))
	row := key(rawKey(h.Sum32()%shards), stamp(r.Timestamp)+"#"+r.ID+"#"+r.EventID)
	b, err := json.Marshal(r)
	if err != nil {
		return err
	}
	row["body"] = str(string(b))
	row["expires"] = expires(r.Timestamp.Add(30 * time.Minute))
	_, err = s.db.PutItem(ctx, &dynamodb.PutItemInput{TableName: s.table, Item: row})
	return err
}

func (s *Store) Recent(ctx context.Context, at time.Time) ([]weather.Reading, error) {
	var readings []weather.Reading
	for i := range uint32(shards) {
		input := &dynamodb.QueryInput{
			TableName: s.table, ConsistentRead: aws.Bool(true),
			KeyConditionExpression: aws.String("pk = :shard AND sk BETWEEN :start AND :end"),
			ExpressionAttributeValues: item{
				":shard": str(rawKey(i)),
				":start": str(stamp(at.Add(-weather.Freshness))),
				":end":   str(stamp(at.Add(time.Millisecond))),
			},
		}
		pages := dynamodb.NewQueryPaginator(s.db, input)
		for pages.HasMorePages() {
			page, err := pages.NextPage(ctx)
			if err != nil {
				return nil, err
			}
			for _, row := range page.Items {
				var r weather.Reading
				body, ok := row["body"].(*types.AttributeValueMemberS)
				if !ok {
					return nil, fmt.Errorf("missing raw body")
				}
				if err := json.Unmarshal([]byte(body.Value), &r); err != nil {
					return nil, err
				}
				readings = append(readings, r)
			}
		}
	}
	return readings, nil
}

func pageKey(version, parent string, page int) item {
	return key("MAP#"+parent, version+"#"+strconv.Itoa(page))
}

// Publish writes a fresh generation before switching the pointer. A failed
// batch leaves the previous complete generation available to readers.
func (s *Store) Publish(ctx context.Context, at time.Time, pages weather.Pages) error {
	version := stamp(at)
	expiry := expires(at.Add(weather.History + time.Minute))
	var batch []types.WriteRequest
	flush := func() error {
		for attempt := 0; len(batch) > 0; attempt++ {
			if attempt == 6 {
				return fmt.Errorf("unprocessed map writes: %d", len(batch))
			}
			if attempt > 0 {
				time.Sleep(50 * time.Millisecond << attempt)
			}
			out, err := s.db.BatchWriteItem(ctx, &dynamodb.BatchWriteItemInput{
				RequestItems: map[string][]types.WriteRequest{*s.table: batch},
			})
			if err != nil {
				return err
			}
			batch = out.UnprocessedItems[*s.table]
		}
		return nil
	}
	for parent, group := range pages {
		for i, page := range group {
			data, err := json.Marshal(page)
			if err != nil {
				return err
			}
			row := pageKey(version, parent, i)
			row["body"] = str(string(data))
			row["expires"] = expiry
			batch = append(batch, types.WriteRequest{PutRequest: &types.PutRequest{Item: row}})
			if len(batch) == 25 {
				if err := flush(); err != nil {
					return err
				}
			}
		}
	}
	if err := flush(); err != nil {
		return err
	}
	// The manifest lists only complete generations. Never advertise orphaned
	// pages from an interrupted batch as historical observations.
	versions, err := s.versions(ctx, at.Add(-weather.History).UnixMilli())
	if err != nil {
		return err
	}
	versions = append(versions, at.UnixMilli())
	if len(versions) > weather.MaxFrames {
		versions = versions[len(versions)-weather.MaxFrames:]
	}
	manifest, err := json.Marshal(versions)
	if err != nil {
		return err
	}
	pointer := key("MAP#latest", "current")
	pointer["generation"] = str(version)
	pointer["frames"] = str(string(manifest))
	pointer["expires"] = expiry
	_, err = s.db.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: s.table, Item: pointer,
		ConditionExpression:       aws.String("attribute_not_exists(pk) OR generation < :next"),
		ExpressionAttributeValues: item{":next": str(version)},
	})
	return err
}

func (s *Store) Read(ctx context.Context, parent string, n int, version string) ([]byte, error) {
	get := func(k item, field string) (string, error) {
		result, err := s.db.GetItem(ctx, &dynamodb.GetItemInput{TableName: s.table, Key: k, ConsistentRead: aws.Bool(true)})
		if err != nil || result.Item == nil {
			return "", err
		}
		value, ok := result.Item[field].(*types.AttributeValueMemberS)
		if !ok {
			return "", fmt.Errorf("missing map field %q", field)
		}
		return value.Value, nil
	}
	if version == "" {
		var err error
		version, err = get(key("MAP#latest", "current"), "generation")
		if err != nil || version == "" {
			return nil, err
		}
	}
	body, err := get(pageKey(version, parent, n), "body")
	return []byte(body), err
}

func (s *Store) Refresh(ctx context.Context) error {
	at := time.Now().UTC().Truncate(time.Millisecond)
	readings, err := s.Recent(ctx, at)
	if err != nil {
		return err
	}
	return s.Publish(ctx, at, weather.Aggregate(at, readings))
}
