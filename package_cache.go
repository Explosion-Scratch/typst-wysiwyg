package main

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

const (
	maxPackageBytes  = 64 << 20
	maxUniverseBytes = 16 << 20
)

var (
	packageNamePattern    = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]*$`)
	packageVersionPattern = regexp.MustCompile(`^[0-9][A-Za-z0-9._+-]*$`)
)

type PackageCache struct {
	dir    string
	client *http.Client
}

func NewPackageCache(dir string) (*PackageCache, error) {
	if dir == "" {
		cacheDir, err := os.UserCacheDir()
		if err != nil {
			return nil, err
		}
		dir = filepath.Join(cacheDir, "typst-wysiwyg")
	}
	abs, err := filepath.Abs(dir)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Join(abs, "packages", "preview"), 0o755); err != nil {
		return nil, err
	}
	return &PackageCache{
		dir: abs,
		client: &http.Client{
			Timeout: 30 * time.Second,
		},
	}, nil
}

func (c *PackageCache) Package(name, version string) ([]byte, error) {
	if !packageNamePattern.MatchString(name) || !packageVersionPattern.MatchString(version) {
		return nil, errors.New("invalid Typst package specification")
	}
	name = strings.ToLower(name)
	cachePath := filepath.Join(c.dir, "packages", "preview", name+"-"+version+".tar.gz")
	if data, err := os.ReadFile(cachePath); err == nil {
		return data, nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}

	url := fmt.Sprintf("https://packages.typst.org/preview/%s-%s.tar.gz", name, version)
	data, err := c.fetchLimited(url, maxPackageBytes)
	if err != nil {
		return nil, fmt.Errorf("package %s:%s is not cached and could not be downloaded: %w", name, version, err)
	}
	if err := atomicWriteFile(cachePath, data, 0o644); err != nil {
		return nil, err
	}
	return data, nil
}

func (c *PackageCache) Universe() ([]byte, error) {
	cachePath := filepath.Join(c.dir, "universe-index.json")
	data, err := os.ReadFile(cachePath)
	if err == nil {
		if info, statErr := os.Stat(cachePath); statErr == nil && time.Since(info.ModTime()) < 24*time.Hour {
			return data, nil
		}
		fresh, fetchErr := c.fetchLimited("https://packages.typst.org/preview/index.json", maxUniverseBytes)
		if fetchErr == nil {
			if writeErr := atomicWriteFile(cachePath, fresh, 0o644); writeErr == nil {
				return fresh, nil
			}
		}
		return data, nil
	}
	if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	data, err = c.fetchLimited("https://packages.typst.org/preview/index.json", maxUniverseBytes)
	if err != nil {
		return nil, fmt.Errorf("Typst Universe index is not cached and could not be downloaded: %w", err)
	}
	if err := atomicWriteFile(cachePath, data, 0o644); err != nil {
		return nil, err
	}
	return data, nil
}

func (c *PackageCache) fetchLimited(url string, limit int64) ([]byte, error) {
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "typst-wysiwyg/0.1.0")
	resp, err := c.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, errors.New("download exceeds size limit")
	}
	return data, nil
}

func atomicWriteFile(name string, data []byte, mode os.FileMode) error {
	if err := os.MkdirAll(filepath.Dir(name), 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(name), ".typst-cache-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName)
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := normalizeSyncError(tmp.Sync()); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Chmod(mode); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmpName, name)
}
