package main

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const (
	sessionCookieName = "typst_wysiwyg_session"
	maxAPIWriteBytes  = 64 << 20
	maxJSONBodyBytes  = 1 << 20
)

type DesktopServer struct {
	assets     fs.FS
	workspace  *Workspace
	packages   *PackageCache
	token      string
	bindHost   string
	fileServer http.Handler
	fonts      *SystemFonts

	// ReadOnly refuses every request that would change the workspace. The
	// editor then keeps edits in the browser.
	ReadOnly bool
}

func NewDesktopServer(assets fs.FS, workspace *Workspace, packages *PackageCache, token, bindHost string) *DesktopServer {
	return &DesktopServer{
		assets:     assets,
		workspace:  workspace,
		packages:   packages,
		token:      token,
		bindHost:   bindHost,
		fileServer: http.StripPrefix("/", http.FileServer(http.FS(assets))),
		fonts:      NewSystemFonts(nil),
	}
}

func (s *DesktopServer) Handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		setSecurityHeaders(w)
		if r.URL.Path == "/healthz" {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusOK)
			_, _ = io.WriteString(w, `{"ok":true}`)
			return
		}
		if r.URL.Path == "/favicon.ico" {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if !s.hostAllowed(r) {
			writeError(w, http.StatusForbidden, "host_not_allowed", "This host is not allowed.")
			return
		}
		if r.URL.Path == "/" {
			s.handleRoot(w, r)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/api/") {
			if !s.authenticated(r) {
				writeError(w, http.StatusUnauthorized, "unauthorized", "A valid session token is required.")
				return
			}
			if !s.originAllowed(r) {
				writeError(w, http.StatusForbidden, "origin_not_allowed", "This request origin is not allowed.")
				return
			}
			s.handleAPI(w, r)
			return
		}
		if !s.authenticated(r) {
			writeError(w, http.StatusUnauthorized, "unauthorized", "Open the tokenized local URL first.")
			return
		}
		s.fileServer.ServeHTTP(w, r)
	})
}

func (s *DesktopServer) handleRoot(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		writeError(w, http.StatusMethodNotAllowed, "method_not_allowed", "Method not allowed.")
		return
	}
	if !s.authenticated(r) {
		token := r.URL.Query().Get("token")
		if token == "" || !constantTimeEqual(token, s.token) {
			writeError(w, http.StatusUnauthorized, "unauthorized", "A valid session token is required.")
			return
		}
		http.SetCookie(w, &http.Cookie{
			Name:     sessionCookieName,
			Value:    s.token,
			Path:     "/",
			HttpOnly: true,
			SameSite: http.SameSiteStrictMode,
			MaxAge:   int((24 * time.Hour).Seconds()),
		})
		http.Redirect(w, r, "/", http.StatusFound)
		return
	}
	if s.assets == nil {
		writeError(w, http.StatusInternalServerError, "assets_unavailable", "Web assets are not embedded.")
		return
	}
	data, err := fs.ReadFile(s.assets, "index.html")
	if err != nil {
		writeError(w, http.StatusInternalServerError, "assets_unavailable", "The embedded web UI could not be read.")
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	if r.Method == http.MethodHead {
		w.WriteHeader(http.StatusOK)
		return
	}
	_, _ = w.Write(data)
}

func (s *DesktopServer) handleAPI(w http.ResponseWriter, r *http.Request) {
	if s.ReadOnly && changesWorkspace(r) {
		writeError(w, http.StatusForbidden, "read_only", "This workspace is open read-only.")
		return
	}
	switch {
	case r.URL.Path == "/api/workspace":
		if !requireMethod(w, r, http.MethodGet) {
			return
		}
		snapshot := s.workspace.Snapshot()
		snapshot.ReadOnly = s.ReadOnly
		writeJSON(w, http.StatusOK, snapshot)
	case r.URL.Path == "/api/file":
		s.handleFile(w, r)
	case r.URL.Path == "/api/directory":
		s.handleDirectory(w, r)
	case r.URL.Path == "/api/reveal":
		s.handleReveal(w, r)
	case r.URL.Path == "/api/spell":
		s.handleSpell(w, r)
	case r.URL.Path == "/api/rename":
		s.handleRename(w, r)
	case r.URL.Path == "/api/events":
		s.handleEvents(w, r)
	case r.URL.Path == "/api/fonts":
		s.handleFonts(w, r)
	case r.URL.Path == "/api/fonts/file":
		s.handleFontFile(w, r)
	case r.URL.Path == "/api/universe":
		if !requireMethod(w, r, http.MethodGet) {
			return
		}
		s.handleUniverse(w, r)
	case strings.HasPrefix(r.URL.Path, "/api/packages/preview/"):
		if !requireMethod(w, r, http.MethodGet) {
			return
		}
		s.handlePackage(w, r)
	default:
		writeError(w, http.StatusNotFound, "not_found", "API route not found.")
	}
}

func changesWorkspace(r *http.Request) bool {
	switch r.URL.Path {
	case "/api/file":
		return r.Method != http.MethodGet && r.Method != http.MethodHead
	case "/api/directory", "/api/rename":
		return true
	}
	return false
}

func (s *DesktopServer) handleFile(w http.ResponseWriter, r *http.Request) {
	rawPath := r.URL.Query().Get("path")
	origin := cleanOrigin(r.Header.Get("X-Client-ID"))
	switch r.Method {
	case http.MethodGet:
		data, meta, err := s.workspace.Read(rawPath)
		if err != nil {
			s.writeWorkspaceError(w, err)
			return
		}
		w.Header().Set("Content-Type", meta.MIME)
		w.Header().Set("Content-Length", strconv.Itoa(len(data)))
		w.Header().Set("ETag", `"`+meta.Hash+`"`)
		w.Header().Set("X-File-Hash", meta.Hash)
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusOK)
		if r.Method != http.MethodHead {
			_, _ = w.Write(data)
		}
	case http.MethodPut:
		r.Body = http.MaxBytesReader(w, r.Body, maxAPIWriteBytes)
		data, err := io.ReadAll(r.Body)
		if err != nil {
			var maxErr *http.MaxBytesError
			if errors.As(err, &maxErr) {
				writeError(w, http.StatusRequestEntityTooLarge, "body_too_large", "The file is too large.")
				return
			}
			writeError(w, http.StatusBadRequest, "invalid_body", "The file body could not be read.")
			return
		}
		meta, err := s.workspace.Write(rawPath, data, r.Header.Get("If-Match"), r.Header.Get("If-None-Match"), origin)
		if err != nil {
			s.writeWorkspaceError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"revision": s.workspace.Revision(),
			"file":     meta,
		})
	case http.MethodDelete:
		if err := s.workspace.Delete(rawPath, r.Header.Get("If-Match"), origin); err != nil {
			s.writeWorkspaceError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"revision": s.workspace.Revision()})
	default:
		w.Header().Set("Allow", "GET, PUT, DELETE")
		writeError(w, http.StatusMethodNotAllowed, "method_not_allowed", "Method not allowed.")
	}
}

func (s *DesktopServer) handleDirectory(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodPost) {
		return
	}
	var body struct {
		Path string `json:"path"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		return
	}
	if err := s.workspace.CreateDirectory(body.Path, cleanOrigin(r.Header.Get("X-Client-ID"))); err != nil {
		s.writeWorkspaceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"revision": s.workspace.Revision()})
}

// handleReveal shows a workspace file, selected in its folder, in the file
// manager of the machine running the server.
func (s *DesktopServer) handleReveal(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodPost) {
		return
	}
	var body struct {
		Path string `json:"path"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		return
	}
	_, full, err := s.workspace.resolveExisting(body.Path)
	if err != nil {
		s.writeWorkspaceError(w, err)
		return
	}
	if err := revealFile(full); err != nil {
		writeError(w, http.StatusInternalServerError, "reveal_failed", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *DesktopServer) handleRename(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodPost) {
		return
	}
	var body struct {
		From string `json:"from"`
		To   string `json:"to"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		return
	}
	if err := s.workspace.Rename(body.From, body.To, cleanOrigin(r.Header.Get("X-Client-ID"))); err != nil {
		s.writeWorkspaceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"revision": s.workspace.Revision()})
}

func (s *DesktopServer) handleEvents(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeError(w, http.StatusInternalServerError, "stream_unavailable", "Server-sent events are unavailable.")
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	_, _ = fmt.Fprintf(w, "id: %d\nevent: revision\ndata: {\"revision\":%d}\n\n", s.workspace.Revision(), s.workspace.Revision())
	flusher.Flush()

	events, unsubscribe := s.workspace.Subscribe(64)
	defer unsubscribe()
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-ticker.C:
			_, _ = io.WriteString(w, ": ping\n\n")
			flusher.Flush()
		case event, ok := <-events:
			if !ok {
				return
			}
			data, err := json.Marshal(event)
			if err != nil {
				return
			}
			_, _ = fmt.Fprintf(w, "id: %d\nevent: workspace\ndata: %s\n\n", event.Revision, data)
			flusher.Flush()
		}
	}
}

func (s *DesktopServer) handleUniverse(w http.ResponseWriter, r *http.Request) {
	data, err := s.packages.Universe()
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "universe_offline", err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write(data)
}

func (s *DesktopServer) handlePackage(w http.ResponseWriter, r *http.Request) {
	rest := strings.TrimPrefix(r.URL.Path, "/api/packages/preview/")
	parts := strings.Split(rest, "/")
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		writeError(w, http.StatusBadRequest, "invalid_package", "Expected /api/packages/preview/{name}/{version}.")
		return
	}
	data, err := s.packages.Package(parts[0], parts[1])
	if err != nil {
		status := http.StatusServiceUnavailable
		if strings.Contains(err.Error(), "invalid Typst package") {
			status = http.StatusBadRequest
		}
		writeError(w, status, "package_unavailable", err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/gzip")
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	_, _ = w.Write(data)
}

func (s *DesktopServer) writeWorkspaceError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, ErrInvalidPath):
		writeError(w, http.StatusBadRequest, "invalid_path", err.Error())
	case errors.Is(err, ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found", err.Error())
	case errors.Is(err, ErrConflict):
		writeError(w, http.StatusConflict, "conflict", err.Error())
	default:
		writeError(w, http.StatusInternalServerError, "filesystem_error", err.Error())
	}
}

func (s *DesktopServer) authenticated(r *http.Request) bool {
	if cookie, err := r.Cookie(sessionCookieName); err == nil && constantTimeEqual(cookie.Value, s.token) {
		return true
	}
	auth := r.Header.Get("Authorization")
	if strings.HasPrefix(auth, "Bearer ") {
		return constantTimeEqual(strings.TrimPrefix(auth, "Bearer "), s.token)
	}
	return false
}

func (s *DesktopServer) hostAllowed(r *http.Request) bool {
	host := r.Host
	if parsedHost, _, err := net.SplitHostPort(host); err == nil {
		host = parsedHost
	}
	host = strings.Trim(host, "[]")
	if host == "" {
		return false
	}
	if s.bindHost != "" && !isWildcardHost(s.bindHost) && strings.EqualFold(host, s.bindHost) {
		return true
	}
	if strings.EqualFold(host, "localhost") || strings.EqualFold(host, "127.0.0.1") || strings.EqualFold(host, "::1") {
		return true
	}
	if isWildcardHost(s.bindHost) {
		if ip := net.ParseIP(host); ip != nil {
			return ip.IsPrivate() || ip.IsLoopback()
		}
	}
	return false
}

func (s *DesktopServer) originAllowed(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	parsed, err := url.Parse(origin)
	if err != nil {
		return false
	}
	scheme := "http"
	if r.TLS != nil {
		scheme = "https"
	}
	return parsed.Scheme == scheme && strings.EqualFold(parsed.Host, r.Host)
}

func setSecurityHeaders(w http.ResponseWriter) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Frame-Options", "DENY")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	w.Header().Set("Content-Security-Policy", "default-src 'self' blob:; script-src 'self' blob: 'unsafe-eval' 'wasm-unsafe-eval'; style-src 'self' blob: 'unsafe-inline'; font-src 'self' data: blob:; img-src 'self' data: blob:; connect-src 'self' blob:; worker-src 'self' blob:; child-src 'self' blob:; frame-src 'self' blob:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
}

func requireMethod(w http.ResponseWriter, r *http.Request, method string) bool {
	if r.Method == method {
		return true
	}
	w.Header().Set("Allow", method)
	writeError(w, http.StatusMethodNotAllowed, "method_not_allowed", "Method not allowed.")
	return false
}

func decodeJSON(w http.ResponseWriter, r *http.Request, target any) error {
	r.Body = http.MaxBytesReader(w, r.Body, maxJSONBodyBytes)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", "The JSON request body is invalid.")
		return err
	}
	if err := decoder.Decode(&struct{}{}); err != io.EOF {
		writeError(w, http.StatusBadRequest, "invalid_json", "The JSON request body is invalid.")
		return errors.New("invalid JSON")
	}
	return nil
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]any{
		"error": map[string]string{
			"code":    code,
			"message": message,
		},
	})
}

func constantTimeEqual(a, b string) bool {
	if len(a) != len(b) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}

func cleanOrigin(value string) string {
	value = strings.TrimSpace(value)
	if len(value) > 128 {
		value = value[:128]
	}
	for _, r := range value {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			continue
		}
		return ""
	}
	return value
}

func isWildcardHost(host string) bool {
	return host == "" || host == "0.0.0.0" || host == "::" || host == "[::]"
}
