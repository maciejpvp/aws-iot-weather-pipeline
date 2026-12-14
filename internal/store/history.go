package store

import (
	"context"
	"fmt"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"weatheriot/internal/mapdata"
)

func (s *Store) versions(ctx context.Context, after time.Time) ([]time.Time, error) {
	current, err := load(ctx, s, manifestKey(), decodeManifest)
	if err != nil || current == nil {
		return nil, err
	}
	return current.after(after), nil
}

// History reads one geographic page across published snapshots, never raw events.
// BatchGetItem is unordered and can return a subset under throttling.
func (s *Store) History(ctx context.Context, parent string, n int, after int64) ([]mapdata.Page, error) {
	versions, err := s.versions(ctx, time.UnixMilli(after))
	if err != nil {
		return nil, err
	}
	frames := make([]mapdata.Page, len(versions))
	positions := make(map[int64]int, len(versions))
	keys := make([]item, 0, len(versions))
	for i, at := range versions {
		ms := at.UnixMilli()
		frames[i] = mapdata.Page{At: at, Points: []mapdata.Point{}}
		positions[ms] = i
		keys = append(keys, pageKey(parent, n, ms).attributes())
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
			frame, err := pageBody.unmarshal(row)
			if err != nil {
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
