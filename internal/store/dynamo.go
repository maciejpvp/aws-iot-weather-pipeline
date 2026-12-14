// Package store separates short-lived, sharded measurements from immutable map pages.
package store

import (
	"context"
	"fmt"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"weatheriot/internal/mapdata"
	"weatheriot/internal/weather"
)

type Store struct {
	db    *dynamodb.Client
	table *string
}

func New(db *dynamodb.Client, table string) *Store {
	return &Store{db: db, table: aws.String(table)}
}

type record interface {
	marshal() (*dynamodb.PutItemInput, error)
}

func (s *Store) save(ctx context.Context, r record) error {
	input, err := r.marshal()
	if err != nil {
		return err
	}
	input.TableName = s.table
	_, err = s.db.PutItem(ctx, input)
	return err
}

func load[T any](ctx context.Context, s *Store, k key, decode func(item) (T, error)) (*T, error) {
	result, err := s.db.GetItem(ctx, &dynamodb.GetItemInput{
		TableName: s.table, Key: k.attributes(), ConsistentRead: aws.Bool(true),
	})
	if err != nil || len(result.Item) == 0 {
		return nil, err
	}
	value, err := decode(result.Item)
	if err != nil {
		return nil, err
	}
	return &value, nil
}

func (s *Store) Record(ctx context.Context, observation RawObservation) error {
	return s.save(ctx, observation)
}

func (s *Store) Recent(ctx context.Context, at time.Time) ([]weather.Reading, error) {
	var readings []weather.Reading
	for i := range uint32(shards) {
		input := &dynamodb.QueryInput{
			TableName: s.table, ConsistentRead: aws.Bool(true),
			KeyConditionExpression: aws.String("pk = :shard AND sk BETWEEN :start AND :end"),
			ExpressionAttributeValues: item{
				":shard": str(partition(i)),
				":start": str(stamp(at.Add(-weather.Freshness).UnixMilli())),
				":end":   str(stamp(at.Add(time.Millisecond).UnixMilli())),
			},
		}
		pages := dynamodb.NewQueryPaginator(s.db, input)
		for pages.HasMorePages() {
			page, err := pages.NextPage(ctx)
			if err != nil {
				return nil, err
			}
			for _, row := range page.Items {
				r, err := readingBody.unmarshal(row)
				if err != nil {
					return nil, err
				}
				readings = append(readings, r)
			}
		}
	}
	return readings, nil
}

// Publish writes a fresh generation before switching the pointer. A failed
// batch leaves the previous complete generation available to readers.
func (s *Store) Publish(ctx context.Context, at time.Time, pages mapdata.Pages) error {
	version := at.UnixMilli()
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
			if page.At.UnixMilli() != version {
				return fmt.Errorf("map page timestamp does not match generation")
			}
			stored := MapPage{Parent: parent, Number: i, Page: page}
			input, err := stored.marshal()
			if err != nil {
				return err
			}
			batch = append(batch, types.WriteRequest{PutRequest: &types.PutRequest{Item: input.Item}})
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
	versions, err := s.versions(ctx, at.Add(-mapdata.History))
	if err != nil {
		return err
	}
	versions = append(versions, at)
	if len(versions) > mapdata.MaxFrames {
		versions = versions[len(versions)-mapdata.MaxFrames:]
	}
	return s.save(ctx, MapManifest{Generation: at, Frames: versions})
}

func (s *Store) Read(ctx context.Context, parent string, n int, version int64) (*mapdata.Page, error) {
	if version == 0 {
		current, err := load(ctx, s, manifestKey(), decodeManifest)
		if err != nil || current == nil {
			return nil, err
		}
		version = current.Generation.UnixMilli()
	}
	return load(ctx, s, pageKey(parent, n, version), pageBody.unmarshal)
}
