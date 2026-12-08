package main

import (
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"syscall"
	"testing"
	"time"
)

func TestWorkspaceScanTracksFilesDirectoriesAndExternalChanges(t *testing.T) {
	root := t.TempDir()
	mustWriteFile(t, filepath.Join(root, "main.typ"), "= Hello\n")
	mustWriteFile(t, filepath.Join(root, "chapters", "part.typ"), "Part\n")
	if err := os.MkdirAll(filepath.Join(root, "empty"), 0o755); err != nil {
		t.Fatal(err)
	}
	mustWriteFile(t, filepath.Join(root, ".git", "config"), "hidden")
	mustWriteFile(t, filepath.Join(root, "node_modules", "ignored.typ"), "ignored")
	mustWriteFile(t, filepath.Join(root, ".hidden", "ignored.typ"), "ignored")
	mustWriteFile(t, filepath.Join(root, ".typst-wysiwyg-temporary"), "ignored")
	outside := filepath.Join(t.TempDir(), "outside.typ")
	mustWriteFile(t, outside, "outside")
	if err := os.Symlink(outside, filepath.Join(root, "link.typ")); err != nil {
		t.Fatal(err)
	}

	workspace, err := NewWorkspace(root)
	if err != nil {
		t.Fatal(err)
	}
	snapshot := workspace.Snapshot()
	if snapshot.ActiveFile != "main.typ" {
		t.Fatalf("active file = %q", snapshot.ActiveFile)
	}
	var paths []string
	for _, file := range snapshot.Files {
		paths = append(paths, file.Path)
	}
	if want := []string{"chapters/part.typ", "main.typ"}; !reflect.DeepEqual(paths, want) {
		t.Fatalf("paths = %#v, want %#v", paths, want)
	}
	sort.Strings(snapshot.Directories)
	if want := []string{"chapters", "empty"}; !reflect.DeepEqual(snapshot.Directories, want) {
		t.Fatalf("directories = %#v, want %#v", snapshot.Directories, want)
	}

	events, unsubscribe := workspace.Subscribe(4)
	defer unsubscribe()
	mustWriteFile(t, filepath.Join(root, "main.typ"), "= Changed\n")
	if err := workspace.scanOnce("", true); err != nil {
		t.Fatal(err)
	}
	select {
	case event := <-events:
		if event.Revision == 0 || len(event.Changes) != 1 || event.Changes[0].Type != "changed" || event.Changes[0].Path != "main.typ" {
			t.Fatalf("unexpected event: %#v", event)
		}
	case <-time.After(time.Second):
		t.Fatal("timed out waiting for workspace event")
	}
}

func TestWorkspaceWriteUsesAtomicETagConflicts(t *testing.T) {
	workspace, err := NewWorkspace(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	meta, err := workspace.Write("nested/main.typ", []byte("one"), "", "*", "client-1")
	if err != nil {
		t.Fatal(err)
	}
	if meta.Hash == "" || meta.Kind != "text" {
		t.Fatalf("unexpected metadata: %#v", meta)
	}
	data, readMeta, err := workspace.Read("nested/main.typ")
	if err != nil {
		t.Fatal(err)
	}
	if string(data) != "one" || readMeta.Hash != meta.Hash {
		t.Fatalf("read = %q, %#v", data, readMeta)
	}
	if _, err := workspace.Write("nested/main.typ", []byte("two"), "", "*", "client-1"); !errors.Is(err, ErrConflict) {
		t.Fatalf("create collision error = %v", err)
	}
	if _, err := workspace.Write("nested/main.typ", []byte("two"), `"wrong"`, "", "client-1"); !errors.Is(err, ErrConflict) {
		t.Fatalf("stale ETag error = %v", err)
	}
	updated, err := workspace.Write("nested/main.typ", []byte("two"), `"`+meta.Hash+`"`, "", "client-1")
	if err != nil {
		t.Fatal(err)
	}
	if updated.Hash == meta.Hash {
		t.Fatal("hash did not change after write")
	}
}

func TestWorkspaceCreateRenameAndDelete(t *testing.T) {
	root := t.TempDir()
	workspace, err := NewWorkspace(root)
	if err != nil {
		t.Fatal(err)
	}
	if err := workspace.CreateDirectory("chapters/01", "client"); err != nil {
		t.Fatal(err)
	}
	if _, err := workspace.Write("chapters/01/intro.typ", []byte("intro"), "", "*", "client"); err != nil {
		t.Fatal(err)
	}
	if err := workspace.Rename("chapters/01/intro.typ", "chapters/01/renamed.typ", "client"); err != nil {
		t.Fatal(err)
	}
	if _, _, err := workspace.Read("chapters/01/intro.typ"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("old path error = %v", err)
	}
	if data, _, err := workspace.Read("chapters/01/renamed.typ"); err != nil || string(data) != "intro" {
		t.Fatalf("renamed read = %q, %v", data, err)
	}
	_, meta, err := workspace.Read("chapters/01/renamed.typ")
	if err != nil {
		t.Fatal(err)
	}
	if err := workspace.Delete("chapters/01/renamed.typ", `"`+meta.Hash+`"`, "client"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(root, "chapters", "01", "renamed.typ")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("deleted file still exists: %v", err)
	}
}

func TestWorkspaceRejectsTraversalAndSymlinkEscapes(t *testing.T) {
	root := t.TempDir()
	outsideDir := t.TempDir()
	outside := filepath.Join(outsideDir, "outside.typ")
	mustWriteFile(t, outside, "outside")
	if err := os.Symlink(outsideDir, filepath.Join(root, "escape")); err != nil {
		t.Fatal(err)
	}
	workspace, err := NewWorkspace(root)
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"../outside.typ", "/tmp/outside.typ", `..\outside.typ`, "escape/outside.typ", "bad\x00name"} {
		if _, _, err := workspace.Read(name); !errors.Is(err, ErrInvalidPath) {
			t.Errorf("Read(%q) error = %v", name, err)
		}
		if _, err := workspace.Write(name, []byte("x"), "", "", ""); !errors.Is(err, ErrInvalidPath) {
			t.Errorf("Write(%q) error = %v", name, err)
		}
	}
}

func TestCleanRelativePath(t *testing.T) {
	valid := map[string]string{
		"main.typ":                "main.typ",
		"./chapters/../main.typ":  "main.typ",
		"chapters//01/intro.typ":  "chapters/01/intro.typ",
		"folder with space/a.typ": "folder with space/a.typ",
	}
	for input, want := range valid {
		got, err := cleanRelativePath(input)
		if err != nil || got != want {
			t.Errorf("cleanRelativePath(%q) = %q, %v; want %q", input, got, err, want)
		}
	}
	for _, input := range []string{"", ".", "..", "../x", "/x", `a\b`, "a\x00b"} {
		if _, err := cleanRelativePath(input); !errors.Is(err, ErrInvalidPath) {
			t.Errorf("cleanRelativePath(%q) error = %v", input, err)
		}
	}
}

func TestNormalizeSyncErrorAllowsFilesystemsWithoutFsync(t *testing.T) {
	if err := normalizeSyncError(nil); err != nil {
		t.Fatalf("nil sync error = %v", err)
	}
	for _, err := range []error{syscall.ENOTTY, syscall.EINVAL, syscall.ENOSYS, syscall.ENOTSUP, syscall.EOPNOTSUPP} {
		if got := normalizeSyncError(err); got != nil {
			t.Errorf("normalizeSyncError(%v) = %v", err, got)
		}
	}
	if err := normalizeSyncError(os.ErrPermission); !errors.Is(err, os.ErrPermission) {
		t.Fatalf("real sync error was swallowed: %v", err)
	}
}

func TestWriteAndScanDoesNotEmitSelfOriginBroadcast(t *testing.T) {
	root := t.TempDir()
	mustWriteFile(t, filepath.Join(root, "main.typ"), "= Hello\n")
	ws, err := NewWorkspace(root)
	if err != nil {
		t.Fatal(err)
	}
	ch, cancel := ws.Subscribe(8)
	defer cancel()

	meta, err := ws.Write("main.typ", []byte("= Updated\n"), "", "", "client-1")
	if err != nil {
		t.Fatalf("Write failed: %v", err)
	}
	if meta.Hash == "" {
		t.Fatal("expected non-empty hash from Write")
	}

	// Drain immediate client-origin event emitted by Write itself.
	select {
	case ev := <-ch:
		if ev.Origin != "client-1" {
			t.Fatalf("expected own client-1 origin, got %q", ev.Origin)
		}
	default:
		t.Fatal("expected initial Write broadcast")
	}

	// Subsequent watcher scan must not emit a duplicate external ("") event.
	if err := ws.scanOnce("", true); err != nil {
		t.Fatalf("scanOnce failed: %v", err)
	}
	select {
	case extra := <-ch:
		t.Fatalf("unexpected duplicate scan event after Write: %+v", extra)
	default:
	}
}

func TestWriteWorkspaceBytesSucceedsDirectly(t *testing.T) {
	dir := t.TempDir()
	full := filepath.Join(dir, "main.typ")
	if err := writeWorkspaceBytes(dir, full, []byte("= Test\n"), 0o644); err != nil {
		t.Fatalf("writeWorkspaceBytes failed: %v", err)
	}
	got, err := os.ReadFile(full)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "= Test\n" {
		t.Fatalf("content = %q; want %q", string(got), "= Test\n")
	}
}

func mustWriteFile(t *testing.T, name, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(name), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(name, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}
