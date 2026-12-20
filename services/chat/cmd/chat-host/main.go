// Command chat-host runs a standalone conversation host backed by PostgreSQL.
package main

import (
	"context"
	"errors"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/qymlxin/VibeOne/services/chat/internal/host"
)

func run(ctx context.Context) error {
	addr := os.Getenv("CHAT_LISTEN")
	if addr == "" {
		addr = "127.0.0.1:4320"
	}
	origin := os.Getenv("CHAT_ORIGIN")
	if origin == "" {
		origin = "http://127.0.0.1:4320"
	}
	if strings.HasPrefix(origin, "http://") {
		bind, _, err := net.SplitHostPort(addr)
		if err != nil || bind != "localhost" && !net.ParseIP(bind).IsLoopback() {
			return errors.New("non-loopback HTTP is disabled")
		}
	}
	start, cancel := context.WithTimeout(ctx, 30*time.Second)
	h, err := host.Open(start, os.Getenv("CHAT_DATABASE_URL"), os.Getenv("CHAT_CONFIG"), os.Getenv("CHAT_WEB"), origin)
	cancel()
	if err != nil {
		return err
	}
	defer h.Close()
	listener, err := net.Listen("tcp", addr)
	if err != nil {
		return err
	}
	server := http.Server{Handler: h, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: 25 * time.Second, IdleTimeout: 65 * time.Second, MaxHeaderBytes: 32 << 10}
	bg, stop := context.WithCancel(ctx)
	done := make(chan struct{})
	go func() { defer close(done); h.Cleanup(bg) }()
	defer func() { stop(); <-done }()
	ended := make(chan error, 1)
	go func() { ended <- server.Serve(listener) }()
	log.Print("Chat host ready")
	select {
	case err = <-ended:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	case <-ctx.Done():
		drain, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		if err = server.Shutdown(drain); err != nil {
			_ = server.Close()
		}
		return err
	}
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx); err != nil {
		log.Print("Chat host failed. Check database, policy, web directory and listener.")
		os.Exit(1)
	}
}
