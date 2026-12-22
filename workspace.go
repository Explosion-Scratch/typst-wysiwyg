package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"mime"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"syscall"
	"time"
)

var (
	ErrInvalidPath = errors.New("invalid workspace path")
	ErrNotFound    = errors.New("file not found")
	ErrConflict    = errors.New("workspace file changed")
)

type FileMeta struct {
	Path    string `json:"path"`
	Kind    string `json:"kind"`
	MIME    string `json:"mime"`
	Size    int64  `json:"size"`
	MTimeMs int64  `json:"mtimeMs"`
	Hash    string `json:"hash"`

	mtimeNs int64
}

type WorkspaceSnapshot struct {
	Root        string     `json:"root"`
	Name        string     `json:"name"`
	Revision    uint64     `json:"revision"`
	ActiveFile  string     `json:"activeFile"`
	Files       []FileMeta `json:"files"`
	Directories []string   `json:"directories"`
	ReadOnly    bool       `json:"readOnly,omitempty"`
}

type WorkspaceChange struct {
	Path    string `json:"path"`
	Type    string `json:"type"`
	Kind    string `json:"kind,omitempty"`
	MIME    string `json:"mime,omitempty"`
	Size    int64  `json:"size"`
	MTimeMs int64  `json:"mtimeMs"`
	Hash    string `json:"hash,omitempty"`
}

type WorkspaceEvent struct {
	Revision uint64            `json:"revision"`
	Origin   string            `json:"origin"`
	Changes  []WorkspaceChange `json:"changes"`
}

type Workspace struct {
	root string
	// openFile is the document requested on the command line, if any.
	openFile string

	scanMu   sync.Mutex
	mu       sync.RWMutex
	files    map[string]FileMeta
	dirs     map[string]bool
	revision uint64
	subs     map[chan WorkspaceEvent]struct{}

	stopOnce sync.Once
	stop     chan struct{}
	done     chan struct{}
}

func NewWorkspace(root string) (*Workspace, error) {
	abs, err := filepath.Abs(root)
	if err != nil {
		return nil, err
	}
	canonical, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return nil, err
	}
	info, err := os.Stat(canonical)
	if err != nil {
		return nil, err
	}
	if !info.IsDir() {
		return nil, fmt.Errorf("workspace root is not a directory: %s", canonical)
	}

	w := &Workspace{
		root:  canonical,
		files: make(map[string]FileMeta),
		dirs:  make(map[string]bool),
		subs:  make(map[chan WorkspaceEvent]struct{}),
		stop:  make(chan struct{}),
		done:  make(chan struct{}),
	}
	if err := w.scanOnce("", false); err != nil {
		return nil, err
	}
	return w, nil
}

func (w *Workspace) Root() string { return w.root }
func (w *Workspace) Name() string { return filepath.Base(w.root) }

// OpenFile makes the editor start on the given workspace-relative document
// instead of main.typ. An empty path keeps the default.
func (w *Workspace) OpenFile(rel string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.openFile = filepath.ToSlash(rel)
}

func (w *Workspace) Start(ctx context.Context) {
	go func() {
		defer close(w.done)
		ticker := time.NewTicker(500 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-w.stop:
				return
			case <-ticker.C:
				if err := w.scanOnce("", true); err != nil {
					log.Printf("workspace scan failed: %v", err)
				}
			}
		}
	}()
}

func (w *Workspace) Close() {
	w.stopOnce.Do(func() { close(w.stop) })
	select {
	case <-w.done:
	default:
	}
}

func (w *Workspace) Snapshot() WorkspaceSnapshot {
	w.mu.RLock()
	defer w.mu.RUnlock()
	files := make([]FileMeta, 0, len(w.files))
	for _, meta := range w.files {
		files = append(files, meta)
	}
	sort.Slice(files, func(i, j int) bool { return files[i].Path < files[j].Path })
	dirs := make([]string, 0, len(w.dirs))
	for dir := range w.dirs {
		dirs = append(dirs, dir)
	}
	sort.Strings(dirs)
	return WorkspaceSnapshot{
		Root:        w.root,
		Name:        w.Name(),
		Revision:    w.revision,
		ActiveFile:  w.activeFileLocked(),
		Files:       files,
		Directories: dirs,
	}
}

func (w *Workspace) Revision() uint64 {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return w.revision
}

func (w *Workspace) Subscribe(buffer int) (chan WorkspaceEvent, func()) {
	if buffer < 1 {
		buffer = 1
	}
	ch := make(chan WorkspaceEvent, buffer)
	w.mu.Lock()
	w.subs[ch] = struct{}{}
	w.mu.Unlock()
	var once sync.Once
	return ch, func() {
		once.Do(func() {
			w.mu.Lock()
			delete(w.subs, ch)
			close(ch)
			w.mu.Unlock()
		})
	}
}

func (w *Workspace) scanOnce(origin string, emit bool) error {
	w.scanMu.Lock()
	defer w.scanMu.Unlock()
	return w.scanOnceLocked(origin, emit)
}

func (w *Workspace) scanOnceLocked(origin string, emit bool) error {

	w.mu.RLock()
	oldFiles := make(map[string]FileMeta, len(w.files))
	for name, meta := range w.files {
		oldFiles[name] = meta
	}
	oldDirs := make(map[string]bool, len(w.dirs))
	for name := range w.dirs {
		oldDirs[name] = true
	}
	w.mu.RUnlock()

	next := make(map[string]FileMeta)
	nextDirs := make(map[string]bool)
	err := filepath.WalkDir(w.root, func(full string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if full == w.root {
			return nil
		}
		if entry.Type()&os.ModeSymlink != 0 {
			if entry.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		rel, err := filepath.Rel(w.root, full)
		if err != nil {
			return err
		}
		rel = filepath.ToSlash(rel)
		if entry.IsDir() {
			if skipDirectory(entry.Name()) {
				return filepath.SkipDir
			}
			nextDirs[rel] = true
			return nil
		}
		if strings.HasPrefix(entry.Name(), ".typst-wysiwyg-") {
			return nil
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		if !info.Mode().IsRegular() {
			return nil
		}
		old, ok := oldFiles[rel]
		var hash string
		if ok && old.Size == info.Size() && old.mtimeNs == info.ModTime().UnixNano() && old.Hash != "" {
			hash = old.Hash
		} else {
			hash, err = hashFile(full)
			if err != nil {
				return err
			}
		}
		kind, mimeType := detectKind(rel)
		next[rel] = FileMeta{
			Path:    rel,
			Kind:    kind,
			MIME:    mimeType,
			Size:    info.Size(),
			MTimeMs: info.ModTime().UnixMilli(),
			Hash:    hash,
			mtimeNs: info.ModTime().UnixNano(),
		}
		return nil
	})
	if err != nil {
		return err
	}

	changes := make([]WorkspaceChange, 0)
	for rel, meta := range next {
		old, ok := oldFiles[rel]
		if !ok {
			changes = append(changes, changeFromMeta(meta, "added"))
			continue
		}
		if old.Hash != meta.Hash {
			changes = append(changes, changeFromMeta(meta, "changed"))
		}
	}
	for rel, old := range oldFiles {
		if _, ok := next[rel]; !ok {
			changes = append(changes, changeFromMeta(old, "deleted"))
		}
	}
	for rel := range nextDirs {
		if !oldDirs[rel] {
			changes = append(changes, WorkspaceChange{Path: rel, Type: "added", Kind: "directory"})
		}
	}
	for rel := range oldDirs {
		if !nextDirs[rel] {
			changes = append(changes, WorkspaceChange{Path: rel, Type: "deleted", Kind: "directory"})
		}
	}
	sort.Slice(changes, func(i, j int) bool {
		if changes[i].Path == changes[j].Path {
			return changes[i].Type < changes[j].Type
		}
		return changes[i].Path < changes[j].Path
	})

	w.mu.Lock()
	w.files = next
	w.dirs = nextDirs
	if len(changes) > 0 || w.revision == 0 {
		w.revision++
	}
	revision := w.revision
	if emit && len(changes) > 0 {
		event := WorkspaceEvent{Revision: revision, Origin: origin, Changes: changes}
		for ch := range w.subs {
			select {
			case ch <- event:
			default:
			}
		}
	}
	w.mu.Unlock()
	return nil
}

func (w *Workspace) activeFileLocked() string {
	if _, ok := w.files[w.openFile]; ok {
		return w.openFile
	}
	if _, ok := w.files["main.typ"]; ok {
		return "main.typ"
	}
	if _, ok := w.files["typst/main.typ"]; ok {
		return "typst/main.typ"
	}
	names := make([]string, 0, len(w.files))
	for name := range w.files {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		if strings.HasSuffix(strings.ToLower(name), ".typ") {
			return name
		}
	}
	return ""
}

func (w *Workspace) Read(rawPath string) ([]byte, FileMeta, error) {
	clean, full, err := w.resolveExisting(rawPath)
	if err != nil {
		return nil, FileMeta{}, err
	}
	data, err := os.ReadFile(full)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, FileMeta{}, ErrNotFound
		}
		return nil, FileMeta{}, err
	}
	info, err := os.Stat(full)
	if err != nil {
		return nil, FileMeta{}, err
	}
	kind, mimeType := detectKind(clean)
	sum := sha256.Sum256(data)
	meta := FileMeta{
		Path:    clean,
		Kind:    kind,
		MIME:    mimeType,
		Size:    info.Size(),
		MTimeMs: info.ModTime().UnixMilli(),
		Hash:    hex.EncodeToString(sum[:]),
		mtimeNs: info.ModTime().UnixNano(),
	}
	return data, meta, nil
}

func (w *Workspace) Write(rawPath string, data []byte, ifMatch, ifNoneMatch, origin string) (FileMeta, error) {
	w.scanMu.Lock()
	defer w.scanMu.Unlock()
	clean, full, err := w.resolveForWrite(rawPath)
	if err != nil {
		return FileMeta{}, err
	}
	if ifNoneMatch != "" && ifNoneMatch != "*" {
		return FileMeta{}, ErrConflict
	}

	mode := os.FileMode(0o644)
	existing, exists, err := statWorkspaceFile(full, clean)
	if err != nil {
		return FileMeta{}, err
	}
	if exists {
		mode = existing.mode
		if ifNoneMatch == "*" {
			return FileMeta{}, ErrConflict
		}
		if ifMatch != "" && !etagMatches(ifMatch, existing.hash) {
			return FileMeta{}, ErrConflict
		}
	} else if ifMatch != "" {
		return FileMeta{}, ErrConflict
	}

	parent := filepath.Dir(full)
	if err := os.MkdirAll(parent, 0o755); err != nil {
		return FileMeta{}, err
	}
	if err := ensureNoSymlinks(w.root, full); err != nil {
		return FileMeta{}, err
	}
	if err := writeWorkspaceBytes(parent, full, data, mode); err != nil {
		return FileMeta{}, err
	}
	if err := w.scanOnceLocked(origin, true); err != nil {
		return FileMeta{}, err
	}
	return w.meta(clean)
}

func writeWorkspaceBytes(parent, full string, data []byte, mode os.FileMode) error {
	tmp, err := os.CreateTemp(parent, ".typst-wysiwyg-*")
	if err == nil {
		tmpName := tmp.Name()
		cleanup := true
		defer func() {
			if cleanup {
				_ = os.Remove(tmpName)
			}
		}()
		if _, wErr := tmp.Write(data); wErr != nil {
			_ = tmp.Close()
		} else if sErr := normalizeSyncError(tmp.Sync()); sErr != nil {
			_ = tmp.Close()
		} else if cErr := tmp.Chmod(mode); cErr != nil && !isMountUnsupportedError(cErr) {
			_ = tmp.Close()
		} else if closeErr := tmp.Close(); closeErr != nil {
			// Fall back to direct write below when mounted filesystems reject temp file close/sync/rename.
		} else if rErr := os.Rename(tmpName, full); rErr == nil {
			cleanup = false
			return nil
		}
	}

	// Fallback for mounted web/FUSE/WebDAV filesystems that disallow dotfiles or atomic rename.
	f, err := os.OpenFile(full, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, mode)
	if err != nil {
		return err
	}
	if _, err := f.Write(data); err != nil {
		_ = f.Close()
		return err
	}
	if err := normalizeSyncError(f.Sync()); err != nil {
		_ = f.Close()
		return err
	}
	return f.Close()
}

func (w *Workspace) CreateDirectory(rawPath, origin string) error {
	w.scanMu.Lock()
	defer w.scanMu.Unlock()
	clean, full, err := w.resolveForWrite(rawPath)
	if err != nil {
		return err
	}
	if clean == "." {
		return ErrInvalidPath
	}
	if err := os.MkdirAll(full, 0o755); err != nil {
		return err
	}
	if err := ensureNoSymlinks(w.root, full); err != nil {
		return err
	}
	return w.scanOnceLocked(origin, true)
}

func (w *Workspace) Rename(rawFrom, rawTo, origin string) error {
	w.scanMu.Lock()
	defer w.scanMu.Unlock()
	fromClean, fromFull, err := w.resolveExisting(rawFrom)
	if err != nil {
		return err
	}
	toClean, toFull, err := w.resolveForWrite(rawTo)
	if err != nil {
		return err
	}
	if fromClean == toClean {
		return nil
	}
	if _, err := os.Lstat(toFull); err == nil {
		return ErrConflict
	} else if !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(toFull), 0o755); err != nil {
		return err
	}
	if err := ensureNoSymlinks(w.root, fromFull); err != nil {
		return err
	}
	if err := ensureNoSymlinks(w.root, toFull); err != nil {
		return err
	}
	if err := os.Rename(fromFull, toFull); err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return ErrNotFound
		}
		return err
	}
	return w.scanOnceLocked(origin, true)
}

func (w *Workspace) Delete(rawPath, ifMatch, origin string) error {
	w.scanMu.Lock()
	defer w.scanMu.Unlock()
	clean, full, err := w.resolveExisting(rawPath)
	if err != nil {
		return err
	}
	if ifMatch != "" {
		meta, exists, err := statWorkspaceFile(full, clean)
		if err != nil {
			return err
		}
		if !exists || !etagMatches(ifMatch, meta.hash) {
			return ErrConflict
		}
	}
	if err := os.Remove(full); err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return ErrNotFound
		}
		return err
	}
	return w.scanOnceLocked(origin, true)
}

func (w *Workspace) meta(clean string) (FileMeta, error) {
	w.mu.RLock()
	defer w.mu.RUnlock()
	meta, ok := w.files[clean]
	if !ok {
		return FileMeta{}, ErrNotFound
	}
	return meta, nil
}

func (w *Workspace) resolveExisting(rawPath string) (string, string, error) {
	clean, err := cleanRelativePath(rawPath)
	if err != nil {
		return "", "", err
	}
	full := filepath.Join(w.root, filepath.FromSlash(clean))
	if err := ensureNoSymlinks(w.root, full); err != nil {
		return "", "", err
	}
	return clean, full, nil
}

func (w *Workspace) resolveForWrite(rawPath string) (string, string, error) {
	clean, err := cleanRelativePath(rawPath)
	if err != nil {
		return "", "", err
	}
	full := filepath.Join(w.root, filepath.FromSlash(clean))
	if err := ensureNoSymlinks(w.root, full); err != nil {
		return "", "", err
	}
	return clean, full, nil
}

func cleanRelativePath(raw string) (string, error) {
	if raw == "" || strings.ContainsRune(raw, '\x00') || strings.Contains(raw, "\\") || strings.HasPrefix(raw, "/") {
		return "", ErrInvalidPath
	}
	for _, r := range raw {
		if r < 0x20 || r == 0x7f {
			return "", ErrInvalidPath
		}
	}
	clean := path.Clean(raw)
	if clean == "." || clean == ".." || strings.HasPrefix(clean, "../") {
		return "", ErrInvalidPath
	}
	return clean, nil
}

func ensureNoSymlinks(root, full string) error {
	rel, err := filepath.Rel(root, full)
	if err != nil {
		return ErrInvalidPath
	}
	if rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) || filepath.IsAbs(rel) {
		return ErrInvalidPath
	}
	current := root
	for _, part := range strings.Split(rel, string(filepath.Separator)) {
		if part == "" || part == "." {
			continue
		}
		current = filepath.Join(current, part)
		info, err := os.Lstat(current)
		if errors.Is(err, fs.ErrNotExist) {
			return nil
		}
		if err != nil {
			return err
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return ErrInvalidPath
		}
	}
	return nil
}

func statWorkspaceFile(full, clean string) (struct {
	mode os.FileMode
	hash string
}, bool, error) {
	var result struct {
		mode os.FileMode
		hash string
	}
	info, err := os.Lstat(full)
	if errors.Is(err, fs.ErrNotExist) {
		return result, false, nil
	}
	if err != nil {
		return result, false, err
	}
	if !info.Mode().IsRegular() {
		return result, false, ErrInvalidPath
	}
	data, err := os.ReadFile(full)
	if err != nil {
		return result, false, err
	}
	sum := sha256.Sum256(data)
	result.mode = info.Mode().Perm()
	result.hash = hex.EncodeToString(sum[:])
	return result, true, nil
}

func hashFile(name string) (string, error) {
	file, err := os.Open(name)
	if err != nil {
		return "", err
	}
	defer file.Close()
	hash := sha256.New()
	if _, err := io.Copy(hash, file); err != nil {
		return "", err
	}
	return hex.EncodeToString(hash.Sum(nil)), nil
}

func normalizeSyncError(err error) error {
	if err == nil {
		return nil
	}
	if errors.Is(err, syscall.ENOTTY) || errors.Is(err, syscall.EINVAL) || errors.Is(err, syscall.ENOSYS) ||
		errors.Is(err, syscall.ENOTSUP) || errors.Is(err, syscall.EOPNOTSUPP) {
		return nil
	}
	return err
}

func isMountUnsupportedError(err error) bool {
	return errors.Is(err, syscall.ENOTSUP) || errors.Is(err, syscall.EOPNOTSUPP) ||
		errors.Is(err, syscall.ENOSYS) || errors.Is(err, syscall.EINVAL) ||
		errors.Is(err, syscall.EPERM) || errors.Is(err, syscall.EXDEV)
}

func etagMatches(header, hash string) bool {
	header = strings.TrimSpace(header)
	if header == "" {
		return true
	}
	if strings.HasPrefix(header, "W/") {
		return false
	}
	return strings.Trim(header, "\"") == hash
}

func changeFromMeta(meta FileMeta, changeType string) WorkspaceChange {
	return WorkspaceChange{
		Path:    meta.Path,
		Type:    changeType,
		Kind:    meta.Kind,
		MIME:    meta.MIME,
		Size:    meta.Size,
		MTimeMs: meta.MTimeMs,
		Hash:    meta.Hash,
	}
}

func skipDirectory(name string) bool {
	return strings.HasPrefix(name, ".") || name == "node_modules"
}

// Plain-text formats Typst projects commonly read (bibliographies, data
// files, CSL styles). mime.TypeByExtension does not know most of them, and
// treating them as binary keeps them out of the compiler and the editor.
var textExtensions = map[string]bool{
	".typ": true, ".bib": true, ".yml": true, ".yaml": true, ".csv": true, ".tsv": true,
	".json": true, ".toml": true, ".txt": true, ".md": true, ".markdown": true, ".xml": true,
	".csl": true, ".tex": true, ".sty": true, ".cls": true, ".ris": true, ".log": true,
	".js": true, ".css": true, ".html": true, ".py": true, ".rs": true, ".go": true, ".sh": true,
}

func detectKind(name string) (string, string) {
	ext := strings.ToLower(filepath.Ext(name))
	if textExtensions[ext] && ext != ".svg" {
		return "text", "text/plain; charset=utf-8"
	}
	mimeType := mime.TypeByExtension(ext)
	if mimeType == "" {
		switch ext {
		case ".wasm":
			mimeType = "application/wasm"
		default:
			mimeType = "application/octet-stream"
		}
	}
	kind := "binary"
	if strings.HasPrefix(mimeType, "image/") {
		kind = "image"
	} else if strings.HasPrefix(mimeType, "text/") {
		kind = "text"
	}
	return kind, mimeType
}
