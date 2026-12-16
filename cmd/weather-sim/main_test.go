package main

import (
	"flag"
	"os"
	"testing"
)

func TestRejectInvalidManualTemperature(t *testing.T) {
	args, flags := os.Args, flag.CommandLine
	t.Cleanup(func() { os.Args, flag.CommandLine = args, flags })
	for _, temperature := range []string{"-100.1", "80.1"} {
		flag.CommandLine = flag.NewFlagSet("weather-sim", flag.ContinueOnError)
		os.Args = []string{"weather-sim", "-temperature", temperature}
		if err := run(); err == nil {
			t.Errorf("accepted temperature %s", temperature)
		}
	}
}
