package main

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"
)

var version = "0.1.0"

func main() {
	if err := run(os.Args[1:]); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return
		}
		log.Fatal(err)
	}
}

func run(args []string) error {
	flags := flag.NewFlagSet("typst-wysiwyg", flag.ContinueOnError)
	flags.SetOutput(os.Stderr)
	host := flags.String("host", "127.0.0.1", "address to bind")
	port := flags.Int("port", 0, "port to bind (0 chooses a free port)")
	noOpen := flags.Bool("no-open", false, "do not open the system browser")
	packageCacheDir := flags.String("package-cache-dir", "", "directory for cached Typst packages and metadata")
	showVersion := flags.Bool("version", false, "print version and exit")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if *showVersion {
		fmt.Println(version)
		return nil
	}
	if flags.NArg() > 1 {
		return errors.New("expected at most one workspace folder")
	}

	root := "."
	if flags.NArg() == 1 {
		root = flags.Arg(0)
	}
	root, err := prepareRoot(root)
	if err != nil {
		return err
	}
	assets, err := webFS()
	if err != nil {
		return err
	}
	packages, err := NewPackageCache(*packageCacheDir)
	if err != nil {
		return fmt.Errorf("could not initialize the package cache: %w", err)
	}
	workspace, err := NewWorkspace(root)
	if err != nil {
		return fmt.Errorf("could not open workspace: %w", err)
	}

	tokenBytes := make([]byte, 32)
	if _, err := rand.Read(tokenBytes); err != nil {
		return fmt.Errorf("could not create session token: %w", err)
	}
	token := base64.RawURLEncoding.EncodeToString(tokenBytes)

	listener, err := net.Listen("tcp", net.JoinHostPort(*host, fmt.Sprintf("%d", *port)))
	if err != nil {
		return fmt.Errorf("could not start server: %w", err)
	}
	defer listener.Close()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	workspace.Start(ctx)
	defer workspace.Close()

	server := &http.Server{
		Handler:           NewDesktopServer(assets, workspace, packages, token, *host).Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       2 * time.Minute,
	}
	serverErr := make(chan error, 1)
	go func() {
		serverErr <- server.Serve(listener)
	}()

	actualPort := listener.Addr().(*net.TCPAddr).Port
	browserHost := *host
	if isWildcardHost(browserHost) {
		browserHost = "127.0.0.1"
	}
	localURL := "http://" + net.JoinHostPort(browserHost, fmt.Sprintf("%d", actualPort)) + "/?token=" + url.QueryEscape(token)
	fmt.Printf("Typst WYSIWYG %s\n", version)
	fmt.Printf("Workspace: %s\n", workspace.Root())
	fmt.Printf("Open: %s\n", localURL)
	fmt.Printf("API token: %s\n", token)

	if !*noOpen {
		openCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		err := exec.CommandContext(openCtx, "open", localURL).Run()
		cancel()
		if err != nil {
			log.Printf("could not open browser: %v", err)
		}
	}

	select {
	case <-ctx.Done():
	case err := <-serverErr:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			return fmt.Errorf("server stopped: %w", err)
		}
	}
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := server.Shutdown(shutdownCtx); err != nil {
		_ = server.Close()
	}
	return nil
}

func prepareRoot(raw string) (string, error) {
	if raw == "" {
		raw = "."
	}
	abs, err := filepath.Abs(raw)
	if err != nil {
		return "", err
	}
	canonical, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return "", fmt.Errorf("workspace folder does not exist: %w", err)
	}
	info, err := os.Stat(canonical)
	if err != nil {
		return "", err
	}
	if !info.IsDir() {
		return "", fmt.Errorf("workspace path is not a folder: %s", canonical)
	}
	probe, err := os.CreateTemp(canonical, ".typst-wysiwyg-write-test-*")
	if err != nil {
		return "", fmt.Errorf("workspace folder is not writable: %w", err)
	}
	probeName := probe.Name()
	if err := probe.Close(); err != nil {
		_ = os.Remove(probeName)
		return "", err
	}
	if err := os.Remove(probeName); err != nil {
		return "", err
	}
	return canonical, nil
}
