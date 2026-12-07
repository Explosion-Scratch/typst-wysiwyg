package main

import (
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

func TestPackageCacheServesCachedPackageOffline(t *testing.T) {
	cache, err := NewPackageCache(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	cachePath := filepath.Join(cache.dir, "packages", "preview", "lovelace-0.3.0.tar.gz")
	if err := os.WriteFile(cachePath, []byte("cached"), 0o644); err != nil {
		t.Fatal(err)
	}
	cache.client.Transport = roundTripFunc(func(*http.Request) (*http.Response, error) {
		return nil, errors.New("network disabled")
	})
	data, err := cache.Package("lovelace", "0.3.0")
	if err != nil || string(data) != "cached" {
		t.Fatalf("Package = %q, %v", data, err)
	}
}

func TestPackageCacheDownloadsOnceAndRejectsInvalidSpecs(t *testing.T) {
	cache, err := NewPackageCache(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	calls := 0
	cache.client.Transport = roundTripFunc(func(req *http.Request) (*http.Response, error) {
		calls++
		if req.URL.String() != "https://packages.typst.org/preview/fletcher-0.5.8.tar.gz" {
			t.Fatalf("unexpected URL: %s", req.URL)
		}
		return &http.Response{
			StatusCode: http.StatusOK,
			Body:       io.NopCloser(strings.NewReader("package")),
			Header:     make(http.Header),
		}, nil
	})
	for i := 0; i < 2; i++ {
		data, err := cache.Package("fletcher", "0.5.8")
		if err != nil || string(data) != "package" {
			t.Fatalf("Package = %q, %v", data, err)
		}
	}
	if calls != 1 {
		t.Fatalf("download calls = %d", calls)
	}
	for _, spec := range [][2]string{{"../bad", "1.0.0"}, {"good", "../1.0.0"}, {"good", "latest"}} {
		if _, err := cache.Package(spec[0], spec[1]); err == nil {
			t.Errorf("Package(%q, %q) unexpectedly succeeded", spec[0], spec[1])
		}
	}
}

func TestUniverseCacheFallsBackToStaleOfflineData(t *testing.T) {
	cache, err := NewPackageCache(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	cachePath := filepath.Join(cache.dir, "universe-index.json")
	if err := os.WriteFile(cachePath, []byte(`[{"name":"cached","version":"1.0.0"}]`), 0o644); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-48 * time.Hour)
	if err := os.Chtimes(cachePath, old, old); err != nil {
		t.Fatal(err)
	}
	cache.client.Transport = roundTripFunc(func(*http.Request) (*http.Response, error) {
		return nil, errors.New("network disabled")
	})
	data, err := cache.Universe()
	if err != nil || !strings.Contains(string(data), "cached") {
		t.Fatalf("Universe = %q, %v", data, err)
	}
}
