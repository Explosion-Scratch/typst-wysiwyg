package main

import (
	"encoding/binary"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"unicode/utf16"
)

// SystemFonts indexes font files installed on this machine so the browser-side
// Typst compiler can load the same families native Typst would find. Only
// family names are parsed (from each face's OpenType `name` table); bytes are
// read on demand when the client requests a file.
type SystemFonts struct {
	once  sync.Once
	dirs  []string
	files []string
	// lower-cased family name -> indexes into files
	byFamily map[string][]int
}

type fontEntry struct {
	ID     int    `json:"id"`
	Family string `json:"family"`
	File   string `json:"file"`
}

func NewSystemFonts(dirs []string) *SystemFonts {
	if dirs == nil {
		dirs = defaultFontDirs()
	}
	return &SystemFonts{dirs: dirs}
}

func defaultFontDirs() []string {
	home, _ := os.UserHomeDir()
	switch runtime.GOOS {
	case "darwin":
		return []string{"/System/Library/Fonts", "/Library/Fonts", filepath.Join(home, "Library", "Fonts")}
	case "windows":
		windir := os.Getenv("WINDIR")
		if windir == "" {
			windir = `C:\Windows`
		}
		return []string{filepath.Join(windir, "Fonts"), filepath.Join(os.Getenv("LOCALAPPDATA"), "Microsoft", "Windows", "Fonts")}
	default:
		return []string{"/usr/share/fonts", "/usr/local/share/fonts", filepath.Join(home, ".local", "share", "fonts"), filepath.Join(home, ".fonts")}
	}
}

func (s *SystemFonts) load() {
	s.once.Do(func() {
		s.byFamily = map[string][]int{}
		seen := map[string]bool{}
		for _, dir := range s.dirs {
			if dir == "" {
				continue
			}
			_ = filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
				if err != nil || d.IsDir() {
					return nil
				}
				ext := strings.ToLower(filepath.Ext(path))
				if ext != ".ttf" && ext != ".otf" && ext != ".ttc" && ext != ".otc" {
					return nil
				}
				if seen[path] {
					return nil
				}
				seen[path] = true
				families := readFontFamilies(path)
				if len(families) == 0 {
					return nil
				}
				idx := len(s.files)
				s.files = append(s.files, path)
				keys := map[string]bool{}
				for fam := range families {
					keys[fontFamilyKey(fam)] = true
				}
				for key := range keys {
					s.byFamily[key] = append(s.byFamily[key], idx)
				}
				return nil
			})
		}
	})
}

// Lookup returns the files that provide any of the requested families
// (case-insensitive, like Typst's own family matching).
func (s *SystemFonts) Lookup(families []string) []fontEntry {
	s.load()
	out := []fontEntry{}
	added := map[int]bool{}
	for _, fam := range families {
		key := fontFamilyKey(fam)
		if key == "" {
			continue
		}
		for _, idx := range s.byFamily[key] {
			// Of a large collection only the requested family is sent.
			if info, err := os.Stat(s.files[idx]); added[idx] && (err != nil || info.Size() <= maxWholeCollection) {
				continue
			}
			added[idx] = true
			out = append(out, fontEntry{ID: idx, Family: fam, File: filepath.Base(s.files[idx])})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

// fontFamilyKey folds case and whitespace so "EB Garamond" also finds faces
// whose name table says "EBGaramond".
func fontFamilyKey(name string) string {
	return strings.ToLower(strings.Join(strings.Fields(name), ""))
}

func (s *SystemFonts) Path(id int) (string, bool) {
	s.load()
	if id < 0 || id >= len(s.files) {
		return "", false
	}
	return s.files[id], true
}

func (s *DesktopServer) handleFonts(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	families := r.URL.Query()["family"]
	if len(families) > 64 {
		families = families[:64]
	}
	writeJSON(w, http.StatusOK, map[string]any{"fonts": s.fonts.Lookup(families)})
}

func (s *DesktopServer) handleFontFile(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	id, err := strconv.Atoi(r.URL.Query().Get("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_font", "Expected a numeric font id.")
		return
	}
	path, ok := s.fonts.Path(id)
	if !ok {
		writeError(w, http.StatusNotFound, "not_found", "Font not found.")
		return
	}
	data := slimCollection(path, r.URL.Query().Get("family"))
	if data == nil {
		data, err = os.ReadFile(path)
	}
	if err != nil {
		writeError(w, http.StatusNotFound, "not_found", "Font could not be read.")
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Cache-Control", "private, max-age=3600")
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	_, _ = w.Write(data)
}

// readFontFamilies returns the family (name ID 1) and typographic family
// (name ID 16) of every face in a TrueType/OpenType file or collection.
func readFontFamilies(path string) map[string]bool {
	f, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer f.Close()
	readAt := func(off int64, n int) []byte {
		if off < 0 || n <= 0 || n > 1<<20 {
			return nil
		}
		buf := make([]byte, n)
		if _, err := f.ReadAt(buf, off); err != nil {
			return nil
		}
		return buf
	}
	head := readAt(0, 12)
	if head == nil {
		return nil
	}
	offsets := []int64{0}
	if string(head[:4]) == "ttcf" {
		num := int(binary.BigEndian.Uint32(head[8:12]))
		if num <= 0 || num > 256 {
			return nil
		}
		raw := readAt(12, 4*num)
		if raw == nil {
			return nil
		}
		offsets = offsets[:0]
		for i := 0; i < num; i++ {
			offsets = append(offsets, int64(binary.BigEndian.Uint32(raw[4*i:])))
		}
	}
	out := map[string]bool{}
	for _, base := range offsets {
		dir := readAt(base, 12)
		if dir == nil {
			continue
		}
		numTables := int(binary.BigEndian.Uint16(dir[4:6]))
		recs := readAt(base+12, 16*numTables)
		if recs == nil {
			continue
		}
		for t := 0; t < numTables; t++ {
			rec := recs[16*t:]
			if string(rec[:4]) != "name" {
				continue
			}
			nameOff := int64(binary.BigEndian.Uint32(rec[8:12]))
			nameLen := int(binary.BigEndian.Uint32(rec[12:16]))
			if nameLen > 1<<20 {
				nameLen = 1 << 20
			}
			table := readAt(nameOff, nameLen)
			for _, fam := range parseNameTableFamilies(table) {
				out[fam] = true
			}
		}
	}
	return out
}

func parseNameTableFamilies(table []byte) []string {
	if len(table) < 6 {
		return nil
	}
	count := int(binary.BigEndian.Uint16(table[2:4]))
	strOff := int(binary.BigEndian.Uint16(table[4:6]))
	var out []string
	for i := 0; i < count; i++ {
		rec := 6 + 12*i
		if rec+12 > len(table) {
			break
		}
		platform := binary.BigEndian.Uint16(table[rec:])
		nameID := binary.BigEndian.Uint16(table[rec+6:])
		if nameID != 1 && nameID != 16 {
			continue
		}
		length := int(binary.BigEndian.Uint16(table[rec+8:]))
		offset := int(binary.BigEndian.Uint16(table[rec+10:]))
		start := strOff + offset
		if start < 0 || start+length > len(table) {
			continue
		}
		raw := table[start : start+length]
		var name string
		switch platform {
		case 0, 3:
			if len(raw)%2 != 0 {
				continue
			}
			units := make([]uint16, len(raw)/2)
			for k := range units {
				units[k] = binary.BigEndian.Uint16(raw[2*k:])
			}
			name = string(utf16.Decode(units))
		case 1:
			name = string(raw)
		default:
			continue
		}
		name = strings.TrimSpace(name)
		if name != "" {
			out = append(out, name)
		}
	}
	return out
}
