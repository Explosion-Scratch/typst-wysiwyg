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
