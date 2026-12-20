// Command vibeone runs one process role. Migrations and package staging are
// operator actions and cannot be invoked through HTTP.
package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"syscall"
	"time"

	"github.com/qymlxin/VibeOne/services/delivery/internal/api"
	"github.com/qymlxin/VibeOne/services/delivery/internal/catalog"
	"github.com/qymlxin/VibeOne/services/delivery/internal/config"
	"github.com/qymlxin/VibeOne/services/delivery/internal/database"
	"github.com/qymlxin/VibeOne/services/delivery/internal/integration"
)

func setting(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}
func number(k string, def int) int {
	if os.Getenv(k) == "" {
		return def
	}
	i, err := strconv.Atoi(os.Getenv(k))
	if err != nil || i < 1 || i > 4096 {
		return 0
	}
	return i
}

func run(ctx context.Context, args []string) error {
	usage := errors.New("usage: vibeone migrate | serve | worker | stage DIR | health")
	if len(args) != 1 && (len(args) != 2 || args[0] != "stage") {
		return usage
	}
	addr := setting("VIBEONE_LISTEN", "127.0.0.1:4318")
	if args[0] == "health" {
		_, port, err := net.SplitHostPort(addr)
		if err != nil {
			return err
		}
		c := http.Client{Timeout: 3 * time.Second, Transport: &http.Transport{}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
		resp, err := c.Get("http://127.0.0.1:" + port + "/readyz")
		if err != nil {
			return err
		}
		resp.Body.Close()
		if resp.StatusCode != 200 {
			return errors.New("unready")
		}
		return nil
	}
	pool, err := database.Open(ctx, os.Getenv("VIBEONE_DATABASE_URL"), int32(number("VIBEONE_DB_POOL", 12)))
	if err != nil {
		return err
	}
	defer pool.Close()
	if args[0] == "migrate" {
		if err := database.Migrate(ctx, pool); err != nil {
			return fmt.Errorf("migration failed (%T), check schema and database permissions", err)
		}
		return nil
	}
	if database.Ready(ctx, pool) != nil {
		return errors.New("database unavailable or migrations required")
	}
	if args[0] == "stage" && len(args) == 2 {
		digest, err := catalog.Stage(ctx, pool, args[1])
		if err != nil {
			return fmt.Errorf("staging failed: %w", err)
		}
		fmt.Println(digest)
		return nil
	}
	if args[0] != "serve" && args[0] != "worker" {
		return usage
	}
	policy, err := config.Load(os.Getenv("VIBEONE_CONFIG"), args[0] == "worker")
	if err != nil {
		return err
	}
	if args[0] == "worker" {
		return integration.Run(ctx, pool, policy.Targets, number("VIBEONE_WORKERS", 4))
	}
	root := setting("VIBEONE_WEB", "apps/web/cluster/dist")
	if info, err := os.Stat(filepath.Join(root, "index.html")); err != nil || !info.Mode().IsRegular() {
		return errors.New("set VIBEONE_WEB to the built cluster directory")
	}
	h, err := api.New(pool, policy, setting("VIBEONE_ORIGIN", "http://127.0.0.1:4318"), os.DirFS(root), number("VIBEONE_CONCURRENCY", 64))
	if err != nil {
		return err
	}
	listener, err := net.Listen("tcp", addr)
	if err != nil {
		return err
	}
	srv := &http.Server{Handler: h, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 20 * time.Second, WriteTimeout: 30 * time.Second, IdleTimeout: 65 * time.Second, MaxHeaderBytes: 32 << 10}
	stopped := make(chan error, 1)
	background, cancelBackground := context.WithCancel(ctx)
	defer cancelBackground()
	go api.CleanReviews(background, pool, policy)
	go func() { stopped <- srv.Serve(listener) }()
	log.Printf("VibeOne listening on %s", listener.Addr())
	select {
	case err := <-stopped:
		return err
	case <-ctx.Done():
		drain, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		if err := srv.Shutdown(drain); err != nil {
			_ = srv.Close()
			return err
		}
		<-stopped
		return nil
	}
}
func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, os.Args[1:]); err != nil {
		log.Fatal(err)
	}
}
