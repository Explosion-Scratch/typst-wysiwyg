package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

func TestServerAuthStaticFilesAndWorkspaceAPI(t *testing.T) {
	workspace, err := NewWorkspace(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := workspace.Write("main.typ", []byte("= Hello"), "", "*", ""); err != nil {
		t.Fatal(err)
	}
	packages, err := NewPackageCache(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	assets := fstest.MapFS{
		"index.html":    &fstest.MapFile{Data: []byte("<html><body>ok</body></html>")},
		"assets/app.js": &fstest.MapFile{Data: []byte("console.log('ok')")},
	}
	const token = "test-token"
	server := httptest.NewServer(NewDesktopServer(assets, workspace, packages, token, "127.0.0.1").Handler())
	defer server.Close()

	resp, err := http.Get(server.URL + "/api/workspace")
	if err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unauthorized status = %d", resp.StatusCode)
	}
	resp.Body.Close()

	request, err := http.NewRequest(http.MethodGet, server.URL+"/?token="+token, nil)
	if err != nil {
		t.Fatal(err)
	}
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err = client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != http.StatusFound {
		t.Fatalf("tokenized root status = %d", resp.StatusCode)
	}
	cookies := resp.Cookies()
	if len(cookies) != 1 || cookies[0].Name != sessionCookieName || !cookies[0].HttpOnly || cookies[0].SameSite != http.SameSiteStrictMode {
		t.Fatalf("unexpected cookies: %#v", cookies)
	}
	resp.Body.Close()

	resp = doRequest(t, http.MethodGet, server.URL+"/api/workspace", token, "", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("workspace status = %d", resp.StatusCode)
	}
	var snapshot WorkspaceSnapshot
	if err := json.NewDecoder(resp.Body).Decode(&snapshot); err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if snapshot.ActiveFile != "main.typ" || len(snapshot.Files) != 1 {
		t.Fatalf("unexpected snapshot: %#v", snapshot)
	}

	resp = doRequest(t, http.MethodGet, server.URL+"/assets/app.js", token, "", nil)
	data, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK || string(data) != "console.log('ok')" {
		t.Fatalf("static response = %d %q", resp.StatusCode, data)
	}
	csp := resp.Header.Get("Content-Security-Policy")
	if !strings.Contains(csp, "wasm-unsafe-eval") || !strings.Contains(csp, "default-src 'self' blob:") || !strings.Contains(csp, "frame-src 'self' blob:") {
		t.Fatalf("unexpected CSP: %q", csp)
	}
}

func TestServerFileWritesETagsAndConflicts(t *testing.T) {
	workspace, err := NewWorkspace(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	packages, _ := NewPackageCache(t.TempDir())
	server := httptest.NewServer(NewDesktopServer(testAssets(), workspace, packages, "token", "127.0.0.1").Handler())
	defer server.Close()

	resp := doRequest(t, http.MethodPut, server.URL+"/api/file?path=main.typ", "token", "", []byte("first"))
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("create status = %d", resp.StatusCode)
	}
	var created struct {
		File FileMeta `json:"file"`
	}
	decodeResponse(t, resp, &created)
	etag := `"` + created.File.Hash + `"`

	resp = doRequest(t, http.MethodGet, server.URL+"/api/file?path=main.typ", "token", "", nil)
	data, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if string(data) != "first" || resp.Header.Get("ETag") != etag {
		t.Fatalf("read = %q, etag = %q", data, resp.Header.Get("ETag"))
	}

	resp = doRequest(t, http.MethodPut, server.URL+"/api/file?path=main.typ", "token", "stale", []byte("second"))
	if resp.StatusCode != http.StatusConflict {
		t.Fatalf("conflict status = %d", resp.StatusCode)
	}
	resp.Body.Close()

	resp = doRequest(t, http.MethodPut, server.URL+"/api/file?path=main.typ", "token", etag, []byte("second"))
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("overwrite status = %d", resp.StatusCode)
	}
	resp.Body.Close()
}

func TestReadOnlyServerRefusesChanges(t *testing.T) {
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "main.typ"), []byte("kept"), 0o644); err != nil {
		t.Fatal(err)
	}
	workspace, err := NewWorkspace(root)
	if err != nil {
		t.Fatal(err)
	}
	packages, _ := NewPackageCache(t.TempDir())
	desktop := NewDesktopServer(testAssets(), workspace, packages, "token", "127.0.0.1")
	desktop.ReadOnly = true
	server := httptest.NewServer(desktop.Handler())
	defer server.Close()

	for _, request := range []struct{ method, path, body string }{
		{http.MethodPut, "/api/file?path=main.typ", "changed"},
		{http.MethodDelete, "/api/file?path=main.typ", ""},
		{http.MethodPost, "/api/directory", `{"path":"new"}`},
		{http.MethodPost, "/api/rename", `{"from":"main.typ","to":"other.typ"}`},
	} {
		resp := doRequest(t, request.method, server.URL+request.path, "token", "", []byte(request.body))
		resp.Body.Close()
		if resp.StatusCode != http.StatusForbidden {
			t.Errorf("%s %s = %d", request.method, request.path, resp.StatusCode)
		}
	}
	entries, _ := os.ReadDir(root)
	data, _ := os.ReadFile(filepath.Join(root, "main.typ"))
	if len(entries) != 1 || string(data) != "kept" {
		t.Fatalf("workspace changed: %v, %q", entries, data)
	}

	resp := doRequest(t, http.MethodGet, server.URL+"/api/workspace", "token", "", nil)
	var snapshot WorkspaceSnapshot
	decodeResponse(t, resp, &snapshot)
	if !snapshot.ReadOnly || len(snapshot.Files) != 1 {
		t.Fatalf("snapshot = %#v", snapshot)
	}
}

func TestServerRejectsBadHostsOriginsAndPackageSpecs(t *testing.T) {
	workspace, err := NewWorkspace(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	packages, _ := NewPackageCache(t.TempDir())
	server := httptest.NewServer(NewDesktopServer(testAssets(), workspace, packages, "token", "127.0.0.1").Handler())
	defer server.Close()

	req, _ := http.NewRequest(http.MethodGet, server.URL+"/api/workspace", nil)
	req.Host = "evil.example"
	req.Header.Set("Authorization", "Bearer token")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("bad host status = %d", resp.StatusCode)
	}
	resp.Body.Close()

	req, _ = http.NewRequest(http.MethodPut, server.URL+"/api/file?path=main.typ", bytes.NewReader([]byte("x")))
	req.Header.Set("Authorization", "Bearer token")
	req.Header.Set("Origin", "https://evil.example")
	resp, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("bad origin status = %d", resp.StatusCode)
	}
	resp.Body.Close()

	resp = doRequest(t, http.MethodGet, server.URL+"/api/packages/preview/bad!name/1.0.0", "token", "", nil)
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("bad package status = %d", resp.StatusCode)
	}
	resp.Body.Close()
}

func TestServerSSEPublishesWorkspaceMutations(t *testing.T) {
	workspace, err := NewWorkspace(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	packages, _ := NewPackageCache(t.TempDir())
	server := httptest.NewServer(NewDesktopServer(testAssets(), workspace, packages, "token", "127.0.0.1").Handler())
	defer server.Close()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, server.URL+"/api/events", nil)
	req.Header.Set("Authorization", "Bearer token")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	reader := bufio.NewReader(resp.Body)
	readSSEEvent(t, reader)

	resp = doRequest(t, http.MethodPut, server.URL+"/api/file?path=main.typ", "token", "", []byte("hello"))
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("write status = %d", resp.StatusCode)
	}
	resp.Body.Close()

	event := readSSEEvent(t, reader)
	if event.Event != "workspace" {
		t.Fatalf("event type = %q", event.Event)
	}
	var payload WorkspaceEvent
	if err := json.Unmarshal(event.Data, &payload); err != nil {
		t.Fatal(err)
	}
	if payload.Origin != "" || len(payload.Changes) != 1 || payload.Changes[0].Path != "main.typ" || payload.Changes[0].Type != "added" {
		t.Fatalf("unexpected event payload: %#v", payload)
	}
}

type sseEvent struct {
	Event string
	Data  json.RawMessage
}

func readSSEEvent(t *testing.T, reader *bufio.Reader) sseEvent {
	t.Helper()
	var event sseEvent
	var data bytes.Buffer
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		line, err := reader.ReadString('\n')
		if err != nil {
			t.Fatal(err)
		}
		line = strings.TrimRight(line, "\r\n")
		if line == "" {
			if event.Event != "" {
				event.Data = append(json.RawMessage(nil), data.Bytes()...)
				return event
			}
			continue
		}
		if strings.HasPrefix(line, "event:") {
			event.Event = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
		} else if strings.HasPrefix(line, "data:") {
			data.WriteString(strings.TrimSpace(strings.TrimPrefix(line, "data:")))
		}
	}
	t.Fatal("timed out waiting for SSE event")
	return event
}

func testAssets() fstest.MapFS {
	return fstest.MapFS{"index.html": &fstest.MapFile{Data: []byte("<html>ok</html>")}}
}

func doRequest(t *testing.T, method, target, token, ifMatch string, body []byte) *http.Response {
	t.Helper()
	req, err := http.NewRequest(method, target, bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	if ifMatch != "" {
		req.Header.Set("If-Match", ifMatch)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	return resp
}

func decodeResponse(t *testing.T, resp *http.Response, target any) {
	t.Helper()
	defer resp.Body.Close()
	if err := json.NewDecoder(resp.Body).Decode(target); err != nil {
		t.Fatal(err)
	}
}
