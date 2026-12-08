package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPrepareRootCanonicalizesAndRejectsFiles(t *testing.T) {
	root := t.TempDir()
	prepared, err := prepareRoot(root)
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
	if _, err := prepareRoot(file); err == nil || !strings.Contains(err.Error(), "not a folder") {
		t.Fatalf("file root error = %v", err)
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
