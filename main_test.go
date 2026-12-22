package main

import (
	"flag"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPrepareRootCanonicalizesAndRejectsFiles(t *testing.T) {
	root := t.TempDir()
	prepared, err := prepareRoot(root, false)
	if err != nil {
		t.Fatal(err)
	}
	canonical, _ := filepath.EvalSymlinks(root)
	if prepared != canonical {
		t.Fatalf("prepared = %q, want %q", prepared, canonical)
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		t.Fatalf("write probe was not removed: %#v", entries)
	}

	file := filepath.Join(root, "not-a-folder")
	if err := os.WriteFile(file, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := prepareRoot(file, false); err == nil || !strings.Contains(err.Error(), "not a folder") {
		t.Fatalf("file root error = %v", err)
	}
}

func TestResolveTargetTreatsFoldersAndFilesSeparately(t *testing.T) {
	root, _ := filepath.EvalSymlinks(t.TempDir())
	for _, name := range []string{"main.typ", "notes.typ", "data.csv"} {
		if err := os.WriteFile(filepath.Join(root, name), []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if gotRoot, file, err := resolveTarget(root, false); err != nil || gotRoot != root || file != "" {
		t.Fatalf("folder = %q, %q, %v", gotRoot, file, err)
	}
	gotRoot, file, err := resolveTarget(filepath.Join(root, "notes.typ"), false)
	if err != nil || gotRoot != root || file != "notes.typ" {
		t.Fatalf("file = %q, %q, %v", gotRoot, file, err)
	}
	workspace, err := NewWorkspace(gotRoot)
	if err != nil {
		t.Fatal(err)
	}
	workspace.OpenFile(file)
	if active := workspace.Snapshot().ActiveFile; active != "notes.typ" {
		t.Fatalf("active file = %q", active)
	}
	for _, name := range []string{"data.csv", "missing"} {
		if _, _, err := resolveTarget(filepath.Join(root, name), false); err == nil {
			t.Errorf("%s should be rejected", name)
		}
	}
}

func TestCreateProject(t *testing.T) {
	root := t.TempDir()
	for arg, want := range map[string]string{"papers/thesis": "papers/thesis/main.typ", "letter.typ": "letter.typ"} {
		full := filepath.Join(root, arg)
		document, err := createProject(full)
		if err != nil || document != filepath.Join(root, want) {
			t.Fatalf("createProject(%q) = %q, %v", arg, document, err)
		}
		if err := os.WriteFile(document, []byte("mine"), 0o644); err != nil {
			t.Fatal(err)
		}
		if _, err := createProject(full); err == nil {
			t.Errorf("creating %q twice should fail", arg)
		}
		if data, _ := os.ReadFile(document); string(data) != "mine" {
			t.Errorf("%q was overwritten", arg)
		}
	}
}

func TestParseInterspersed(t *testing.T) {
	flags := flag.NewFlagSet("test", flag.ContinueOnError)
	noOpen := flags.Bool("no-open", false, "")
	port := flags.Int("port", 0, "")
	paths, err := parseInterspersed(flags, []string{"--port", "8080", "paper", "--no-open"})
	if err != nil || len(paths) != 1 || paths[0] != "paper" || !*noOpen || *port != 8080 {
		t.Fatalf("paths = %v, no-open = %v, port = %d, err = %v", paths, *noOpen, *port, err)
	}
	paths, err = parseInterspersed(flags, []string{"--", "-draft"})
	if err != nil || len(paths) != 1 || paths[0] != "-draft" {
		t.Fatalf("paths after -- = %v, %v", paths, err)
	}
}

func TestWildcardHosts(t *testing.T) {
	for _, host := range []string{"", "0.0.0.0", "::", "[::]"} {
		if !isWildcardHost(host) {
			t.Errorf("%q should be wildcard", host)
		}
	}
	for _, host := range []string{"127.0.0.1", "localhost", "192.168.1.2"} {
		if isWildcardHost(host) {
			t.Errorf("%q should not be wildcard", host)
		}
	}
}

func TestFormatFileSize(t *testing.T) {
	cases := map[int64]string{
		0:          "0 B",
		16:         "16 B",
		1023:       "1023 B",
		1024:       "1.0 KB",
		1536:       "1.5 KB",
		1048576:    "1.0 MB",
		1073741824: "1.0 GB",
	}
	for n, want := range cases {
		if got := formatFileSize(n); got != want {
			t.Errorf("formatFileSize(%d) = %q, want %q", n, got, want)
		}
	}
}

func TestFormatWorkspaceChangeLogsSizeAndTime(t *testing.T) {
	// Under `go test` stdout is not a TTY, so output is plain text.
	added := formatWorkspaceChange(WorkspaceChange{
		Path: "notes.typ", Type: "added", Kind: "file", Size: 16, MTimeMs: 1700000000000,
	})
	if !strings.HasPrefix(added, "+ added notes.typ · 16 B · ") {
		t.Fatalf("added change = %q", added)
	}
	deleted := formatWorkspaceChange(WorkspaceChange{Path: "old.typ", Type: "deleted"})
	if deleted != "- deleted old.typ" {
		t.Fatalf("deleted change = %q", deleted)
	}
}

func TestReadOnlyTargetNeedsNoWriteAccess(t *testing.T) {
	root, _ := filepath.EvalSymlinks(t.TempDir())
	if err := os.Chmod(root, 0o555); err != nil {
		t.Fatal(err)
	}
	defer os.Chmod(root, 0o755)
	if got, _, err := resolveTarget(root, true); err != nil || got != root {
		t.Fatalf("read-only root = %q, %v", got, err)
	}
}
