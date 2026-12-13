package store

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"weatheriot/internal/weather"
)

func (s *Store) versions(ctx context.Context, after int64) ([]int64, error) {
	result, err := s.db.GetItem(ctx, &dynamodb.GetItemInput{
		TableName: s.table, Key: key("MAP#latest", "current"), ConsistentRead: aws.Bool(true),
	})
	if err != nil {
		return nil, err
	}
	manifest, ok := result.Item["frames"].(*types.AttributeValueMemberS)
	if !ok {
		return nil, nil
	}
	var versions []int64
	if err := json.Unmarshal([]byte(manifest.Value), &versions); err != nil {
		return nil, err
	}
	for len(versions) > 0 && versions[0] <= after {
		versions = versions[1:]
	}
	return versions, nil
}

// History reads one geographic page across published snapshots, never raw events.
// BatchGetItem is unordered and can return a subset under throttling.
func (s *Store) History(ctx context.Context, parent string, n int, after int64) ([]weather.Page, error) {
	versions, err := s.versions(ctx, after)
	if err != nil {
		return nil, err
	}
	frames := make([]weather.Page, len(versions))
	positions := make(map[int64]int, len(versions))
	keys := make([]item, 0, len(versions))
	for i, ms := range versions {
		at := time.UnixMilli(ms).UTC()
		frames[i] = weather.Page{At: at, Points: []weather.Point{}}
		positions[ms] = i
		keys = append(keys, pageKey(stamp(at), parent, n))
	}
	for attempt := 0; len(keys) > 0; attempt++ {
		if attempt >= 5 {
			return nil, fmt.Errorf("unprocessed map reads: %d", len(keys))
		}
		if attempt > 0 {
			time.Sleep(25 * time.Millisecond << attempt)
		}
		result, err := s.db.BatchGetItem(ctx, &dynamodb.BatchGetItemInput{RequestItems: map[string]types.KeysAndAttributes{
			*s.table: {Keys: keys, ConsistentRead: aws.Bool(true)},
		}})
		if err != nil {
			return nil, err
		}
		for _, row := range result.Responses[*s.table] {
			data, ok := row["body"].(*types.AttributeValueMemberS)
			if !ok {
				return nil, fmt.Errorf("missing map body")
			}
			var frame weather.Page
			if err := json.Unmarshal([]byte(data.Value), &frame); err != nil {
				return nil, err
			}
			i, ok := positions[frame.At.UnixMilli()]
			if !ok {
				return nil, fmt.Errorf("unexpected map timestamp")
			}
			frames[i] = frame
		}
		keys = result.UnprocessedKeys[*s.table].Keys
	}
	return frames, nil
}
