// Package bootstrap wires the shared AWS configuration for the commands.
package bootstrap

import (
	"context"
	"log"
	"os"

	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"

	"weatheriot/internal/store"
)

func OpenStore() *store.Store {
	cfg, err := config.LoadDefaultConfig(context.Background())
	if err != nil {
		log.Fatal(err)
	}
	return store.New(dynamodb.NewFromConfig(cfg), os.Getenv("TABLE"))
}
