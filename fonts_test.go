package main

import "testing"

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
