package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"agent-company/magpie/internal/config"
	"agent-company/magpie/internal/server"
)

func main() {
	cfg := config.DefaultConfig()

	var (
		port        int
		host        string
		configPath  string
		showVersion bool
	)

	flag.IntVar(&port, "port", cfg.Port, "TCP port to listen on (env: MAGPIE_PORT)")
	flag.IntVar(&port, "p", cfg.Port, "TCP port to listen on (shorthand)")
	flag.StringVar(&host, "host", cfg.Host, "Host address to bind to (env: MAGPIE_HOST)")
	flag.StringVar(&configPath, "config", cfg.ConfigPath, "Optional path to configuration file")
	flag.StringVar(&configPath, "c", cfg.ConfigPath, "Optional path to configuration file (shorthand)")
	flag.BoolVar(&showVersion, "version", false, "Print version and exit")
	flag.BoolVar(&showVersion, "v", false, "Print version and exit (shorthand)")
	flag.Parse()

	if showVersion {
		fmt.Printf("magpie %s\n", cfg.Version)
		os.Exit(0)
	}

	cfg.Port = port
	cfg.Host = host
	cfg.ConfigPath = configPath

	srv := server.NewServer(cfg)
	addr := fmt.Sprintf("%s:%d", cfg.Host, cfg.Port)

	httpServer := &http.Server{
		Addr:              addr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	stopCh := make(chan os.Signal, 1)
	signal.Notify(stopCh, os.Interrupt, syscall.SIGTERM)

	go func() {
		log.Printf("[magpie] v%s listening on http://%s", cfg.Version, addr)
		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("[magpie] server error: %v", err)
		}
	}()

	<-stopCh
	log.Printf("[magpie] shutting down gracefully...")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(ctx)
}
