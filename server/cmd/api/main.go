package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"infltry/server/internal/auth"
	"infltry/server/internal/cleanup"
	"infltry/server/internal/db"
	"infltry/server/internal/handler"
	"infltry/server/internal/ws"
)

func main() {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	pool, err := db.Connect(ctx, mustEnv("DATABASE_URL"))
	if err != nil {
		log.Fatalf("db connect: %v", err)
	}
	defer pool.Close()

	jwks, err := auth.NewVerifier(ctx, mustEnv("AUTH_JWKS_URL"))
	if err != nil {
		log.Fatalf("jwks init: %v", err)
	}

	hub := ws.NewHub()
	go hub.Run(ctx)
	go cleanup.StartCleanupJob(ctx, pool)

	mux := http.NewServeMux()
	h := handler.New(pool, jwks, hub)
	h.Register(mux)

	addr := envOr("ADDR", ":8080")
	srv := &http.Server{Addr: addr, Handler: handler.WithCORS(mux)}

	certFile := os.Getenv("TLS_CERT")
	keyFile := os.Getenv("TLS_KEY")

	go func() {
		if certFile != "" && keyFile != "" {
			log.Printf("listening on %s (TLS)", addr)
			if err := srv.ListenAndServeTLS(certFile, keyFile); err != http.ErrServerClosed {
				log.Fatalf("server: %v", err)
			}
		} else {
			log.Printf("listening on %s", addr)
			if err := srv.ListenAndServe(); err != http.ErrServerClosed {
				log.Fatalf("server: %v", err)
			}
		}
	}()

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGINT, syscall.SIGTERM)
	<-sig

	shutdownCtx, shutdownCancel := context.WithTimeout(ctx, 10*time.Second)
	defer shutdownCancel()
	srv.Shutdown(shutdownCtx)
}

func mustEnv(key string) string {
	v := os.Getenv(key)
	if v == "" {
		log.Fatalf("required env var %s not set", key)
	}
	return v
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
