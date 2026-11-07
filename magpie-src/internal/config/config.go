package config

import (
	"os"
	"strconv"
	"strings"
)

// Config holds runtime configuration for the Magpie Gateway Daemon.
type Config struct {
	Host           string
	Port           int
	ConfigPath     string
	UpstreamURL    string
	UpstreamAPIKey string
	Version        string
}

// DefaultConfig returns a Config initialized from environment variables or defaults.
func DefaultConfig() *Config {
	host := strings.TrimSpace(os.Getenv("MAGPIE_HOST"))
	if host == "" {
		host = "127.0.0.1"
	}

	port := 18888
	if envPort := strings.TrimSpace(os.Getenv("MAGPIE_PORT")); envPort != "" {
		if parsed, err := strconv.Atoi(envPort); err == nil && parsed > 0 && parsed <= 65535 {
			port = parsed
		}
	}

	return &Config{
		Host:           host,
		Port:           port,
		ConfigPath:     strings.TrimSpace(os.Getenv("MAGPIE_CONFIG")),
		UpstreamURL:    strings.TrimRight(strings.TrimSpace(os.Getenv("MAGPIE_UPSTREAM_URL")), "/"),
		UpstreamAPIKey: strings.TrimSpace(os.Getenv("MAGPIE_UPSTREAM_API_KEY")),
		Version:        "0.2.0",
	}
}
