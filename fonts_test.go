package main

import (
	"encoding/binary"
	"os"
	"path/filepath"
	"testing"
)

func TestSystemFontsLookupByFamily(t *testing.T) {
	fonts := NewSystemFonts([]string{"public/fonts"})
	got := fonts.Lookup([]string{"linux libertine"})
	if len(got) == 0 {
		t.Fatalf("expected Linux Libertine files for family lookup, got none")
	}
	for _, f := range got {
		if _, ok := fonts.Path(f.ID); !ok {
			t.Fatalf("lookup returned unknown id %d", f.ID)
		}
	}
	if len(fonts.Lookup([]string{"No Such Family"})) != 0 {
		t.Fatalf("expected no match for unknown family")
	}
}

func TestSlimCollectionKeepsOneFacePerStyle(t *testing.T) {
	face := func(name string, weight uint16, selection uint16) []byte {
		nameTable := make([]byte, 18, 18+len(name))
		binary.BigEndian.PutUint16(nameTable[2:], 1)
		binary.BigEndian.PutUint16(nameTable[4:], 18)
		binary.BigEndian.PutUint16(nameTable[6:], 1)
		binary.BigEndian.PutUint16(nameTable[12:], 1)
		binary.BigEndian.PutUint16(nameTable[14:], uint16(len(name)))
		nameTable = append(nameTable, name...)
		os2 := make([]byte, 64)
		binary.BigEndian.PutUint16(os2[4:], weight)
		binary.BigEndian.PutUint16(os2[6:], 5)
		binary.BigEndian.PutUint16(os2[62:], selection)
		return append(os2, nameTable...)
	}
	specs := [][]byte{face("Big", 300, 0), face("Big", 400, 0), face("Big", 700, 0), face("Big", 400, 1), face("Other", 400, 0)}
	out := make([]byte, 12+4*len(specs)+44*len(specs))
	copy(out, "ttcf")
	binary.BigEndian.PutUint32(out[8:], uint32(len(specs)))
	for i, data := range specs {
		at := 12 + 4*len(specs) + 44*i
		binary.BigEndian.PutUint32(out[12+4*i:], uint32(at))
		binary.BigEndian.PutUint16(out[at+4:], 2)
		copy(out[at+12:], "OS/2")
		binary.BigEndian.PutUint32(out[at+20:], uint32(len(out)))
		binary.BigEndian.PutUint32(out[at+24:], 64)
		copy(out[at+28:], "name")
		binary.BigEndian.PutUint32(out[at+36:], uint32(len(out)+64))
		binary.BigEndian.PutUint32(out[at+40:], uint32(len(data)-64))
		out = append(out, data...)
	}
	path := filepath.Join(t.TempDir(), "big.ttc")
	if err := os.WriteFile(path, out, 0o600); err != nil {
		t.Fatal(err)
	}
	if slimCollection(path, "Big") != nil {
		t.Fatal("small collections are sent whole")
	}
	if err := os.Truncate(path, maxWholeCollection+1); err != nil {
		t.Fatal(err)
	}
	slim := slimCollection(path, "Big")
	if len(slim) == 0 || binary.BigEndian.Uint32(slim[8:]) != 3 {
		t.Fatalf("expected regular, bold and italic, got %d bytes", len(slim))
	}
	if err := os.WriteFile(path, slim, 0o600); err != nil {
		t.Fatal(err)
	}
	if fams := readFontFamilies(path); len(fams) != 1 || !fams["Big"] {
		t.Fatalf("unexpected families %v", fams)
	}
}
