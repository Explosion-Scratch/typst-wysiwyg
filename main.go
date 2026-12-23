package main

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"flag"
	"fmt"
	"hash/fnv"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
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
	flags.Usage = func() { printUsage(os.Stderr, flags) }
	host := flags.String("host", "127.0.0.1", "address to bind")
	port := flags.Int("port", 0, "port to bind (0 picks one per project)")
	noOpen := flags.Bool("no-open", false, "do not open the system browser")
	packageCacheDir := flags.String("package-cache-dir", "", "directory for cached Typst packages and metadata")
	readOnly := flags.Bool("read-only", false, "never change the files; edits are kept in the browser")
	showVersion := flags.Bool("version", false, "print version and exit")
	creating := len(args) > 0 && args[0] == "new"
	if creating {
		args = args[1:]
	}
	paths, err := parseInterspersed(flags, args)
	if err != nil {
		return err
	}
	if *showVersion {
		fmt.Println(version)
		return nil
	}
	if len(paths) > 1 {
		return errors.New("expected at most one folder or file")
	}

	if creating && *readOnly {
		return errors.New("a new project cannot be created with --read-only")
	}

	target := "."
	if len(paths) == 1 {
		target = paths[0]
	}
	if creating {
		if len(paths) == 0 {
			return fmt.Errorf("name the project to create, for example: %s new my-paper", programName())
		}
		target, err = createProject(target)
		if err != nil {
			return err
		}
		fmt.Printf("%s %s\n", style(cliFaint, "Created:"), target)
	}
	root, openFile, err := resolveTarget(target, *readOnly)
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
	workspace.OpenFile(openFile)

	tokenBytes := make([]byte, 32)
	if _, err := rand.Read(tokenBytes); err != nil {
		return fmt.Errorf("could not create session token: %w", err)
	}
	token := base64.RawURLEncoding.EncodeToString(tokenBytes)

	listener, err := listen(*host, *port, workspace.Root())
	if err != nil {
		return fmt.Errorf("could not start server: %w", err)
	}
	defer listener.Close()

	ctx, stop := context.WithCancel(context.Background())
	defer stop()

	// Ctrl+C (or SIGTERM) stops the server gracefully; a second press
	// force-quits in case shutdown hangs.
	sigCh := make(chan os.Signal, 2)
	signal.Notify(sigCh, os.Interrupt, syscall.SIGTERM)
	defer signal.Stop(sigCh)
	go func() {
		<-sigCh
		fmt.Fprintln(os.Stderr, style(cliFaint, "Shutting down… (press Ctrl+C again to force quit)"))
		stop()
		<-sigCh
		fmt.Fprintln(os.Stderr, style(cliRed, "Force quit."))
		os.Exit(1)
	}()

	workspace.Start(ctx)
	defer workspace.Close()

	// Log file sizes and update times as the workspace changes.
	events, unsubscribe := workspace.Subscribe(64)
	defer unsubscribe()
	go logWorkspaceEvents(ctx, events)

	desktop := NewDesktopServer(assets, workspace, packages, token, *host)
	desktop.ReadOnly = *readOnly
	server := &http.Server{
		Handler:           desktop.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       2 * time.Minute,
		// Request contexts derive from ctx, so long-lived requests such as the
		// /api/events stream end as soon as shutdown begins instead of holding
		// Shutdown open until its timeout.
		BaseContext: func(net.Listener) context.Context { return ctx },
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
	printBanner(workspace.Root(), openFile, localURL, *readOnly)

	if !*noOpen {
		if err := openBrowser(localURL); err != nil {
			fmt.Fprintln(os.Stderr, style(cliFaint, "Could not open browser; copy the URL above. ("+err.Error()+")"))
		}
	}

	select {
	case <-ctx.Done():
	case err := <-serverErr:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			return fmt.Errorf("server stopped: %w", err)
		}
	}
	stop()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 750*time.Millisecond)
	defer cancel()
	if err := server.Shutdown(shutdownCtx); err != nil {
		_ = server.Close()
	}
	fmt.Fprintln(os.Stderr, style(cliFaint, "Stopped."))
	return nil
}

// listen binds the requested port. With none given it prefers a port derived
// from the workspace path: browsers keep local storage (version history,
// cursor positions) per port, so a project has to come back to the same one.
// If that port is taken, any free port will do.
func listen(host string, port int, root string) (net.Listener, error) {
	if port == 0 {
		hash := fnv.New32a()
		_, _ = hash.Write([]byte(root))
		preferred := 20000 + int(hash.Sum32()%20000)
		if listener, err := net.Listen("tcp", net.JoinHostPort(host, fmt.Sprintf("%d", preferred))); err == nil {
			return listener, nil
		}
	}
	return net.Listen("tcp", net.JoinHostPort(host, fmt.Sprintf("%d", port)))
}

func prepareRoot(raw string, readOnly bool) (string, error) {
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
	if readOnly {
		return canonical, nil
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

const (
	cliBold   = "1"
	cliFaint  = "2"
	cliGreen  = "32"
	cliCyan   = "36"
	cliYellow = "33"
	cliRed    = "31"
)

func colorEnabled() bool {
	if os.Getenv("NO_COLOR") != "" {
		return false
	}
	if os.Getenv("TERM") == "dumb" {
		return false
	}
	info, err := os.Stdout.Stat()
	if err != nil {
		return false
	}
	return info.Mode()&os.ModeCharDevice != 0
}

func style(code, s string) string {
	if !colorEnabled() {
		return s
	}
	return "\x1b[" + code + "m" + s + "\x1b[0m"
}

func printBanner(root, file, localURL string, readOnly bool) {
	fmt.Printf("%s\n", style(cliBold, "Typst WYSIWYG "+version))
	fmt.Printf("%s %s\n", style(cliFaint, "Workspace:"), root)
	if file != "" {
		fmt.Printf("%s %s\n", style(cliFaint, "File:"), file)
	}
	if readOnly {
		fmt.Printf("%s %s\n", style(cliFaint, "Read-only:"), "files are not changed; edits are kept in the browser")
	}
	fmt.Printf("%s %s\n", style(cliFaint, "Open:"), style(cliGreen+";"+cliBold, localURL))
	fmt.Printf("%s\n", style(cliFaint, "Press Ctrl+C to stop. Watching for file changes…"))
}

func openBrowser(target string) error {
	var name string
	var args []string
	switch runtime.GOOS {
	case "darwin":
		name = "open"
		args = []string{target}
	case "windows":
		name = "rundll32"
		args = []string{"url.dll,FileProtocolHandler", target}
	default:
		name = "xdg-open"
		args = []string{target}
	}
	cmd := exec.Command(name, args...)
	cmd.Stdin = nil
	cmd.Stdout = nil
	cmd.Stderr = nil
	return cmd.Start()
}

func revealFile(full string) error {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", "-R", full)
	case "windows":
		cmd = exec.Command("explorer", "/select,", full)
	default:
		cmd = exec.Command("xdg-open", filepath.Dir(full))
	}
	return cmd.Start()
}

func logWorkspaceEvents(ctx context.Context, events <-chan WorkspaceEvent) {
	for {
		select {
		case <-ctx.Done():
			return
		case event, ok := <-events:
			if !ok {
				return
			}
			for _, change := range event.Changes {
				fmt.Printf("%s\n", formatWorkspaceChange(change))
			}
		}
	}
}

func formatWorkspaceChange(change WorkspaceChange) string {
	symbol, color := "•", cliFaint
	switch change.Type {
	case "added":
		symbol, color = "+", cliGreen
	case "changed":
		symbol, color = "~", cliCyan
	case "deleted":
		symbol, color = "-", cliRed
	}
	head := style(color+";"+cliBold, symbol+" "+change.Type)
	detail := change.Path
	if change.Kind == "directory" {
		detail += "/"
	} else if change.Type != "deleted" {
		detail += " · " + formatFileSize(change.Size)
		if change.MTimeMs > 0 {
			detail += " · " + formatChangeTime(change.MTimeMs)
		}
	}
	return head + " " + detail
}

func formatFileSize(n int64) string {
	if n < 1024 {
		return fmt.Sprintf("%d B", n)
	}
	value := float64(n)
	unit := ""
	for _, u := range []string{"KB", "MB", "GB", "TB"} {
		value /= 1024
		unit = u
		if value < 1024 {
			break
		}
	}
	return fmt.Sprintf("%.1f %s", value, unit)
}

func formatChangeTime(millis int64) string {
	return time.UnixMilli(millis).Local().Format("15:04:05")
}
