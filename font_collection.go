package main

import (
	"encoding/binary"
	"os"
)

// Collections above this size are cut down to the faces a document needs.
const maxWholeCollection = 40 << 20

type sfntTable struct {
	tag      string
	checksum uint32
	offset   uint32
	length   uint32
}

type sfntFace struct {
	header [12]byte
	tables []sfntTable
	weight int
	width  int
	slant  int // 0 upright, 1 italic, 2 oblique
}

// slimCollection reads the regular, bold, italic and bold italic faces of
// `family` out of a large font collection (some hold every width and weight in
// hundreds of megabytes) into a collection of their own. Nil when the file is
// small enough, or not something this understands: then it is sent as it is.
func slimCollection(path, family string) []byte {
	info, err := os.Stat(path)
	if err != nil || info.Size() <= maxWholeCollection || family == "" {
		return nil
	}
	f, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer f.Close()
	readAt := func(off int64, n int) []byte {
		if n < 0 || off < 0 || off+int64(n) > info.Size() {
			return nil
		}
		buf := make([]byte, n)
		if _, err := f.ReadAt(buf, off); err != nil {
			return nil
		}
		return buf
	}

	head := readAt(0, 12)
	if head == nil || string(head[:4]) != "ttcf" {
		return nil
	}
	count := int(binary.BigEndian.Uint32(head[8:]))
	if count > 1024 {
		return nil
	}
	offsets := readAt(12, 4*count)
	if offsets == nil {
		return nil
	}

	key := fontFamilyKey(family)
	var faces []sfntFace
	for i := 0; i < count; i++ {
		base := int64(binary.BigEndian.Uint32(offsets[4*i:]))
		header := readAt(base, 12)
		if header == nil {
			return nil
		}
		face := sfntFace{weight: 400, width: 5}
		copy(face.header[:], header)
		numTables := int(binary.BigEndian.Uint16(header[4:]))
		records := readAt(base+12, 16*numTables)
		if records == nil {
			return nil
		}
		matches := false
		for t := 0; t < numTables; t++ {
			rec := records[16*t:]
			table := sfntTable{
				tag:      string(rec[:4]),
				checksum: binary.BigEndian.Uint32(rec[4:]),
				offset:   binary.BigEndian.Uint32(rec[8:]),
				length:   binary.BigEndian.Uint32(rec[12:]),
			}
			face.tables = append(face.tables, table)
			switch table.tag {
			case "name":
				for _, name := range parseNameTableFamilies(readAt(int64(table.offset), int(table.length))) {
					matches = matches || fontFamilyKey(name) == key
				}
			case "OS/2":
				if os2 := readAt(int64(table.offset), 64); os2 != nil && table.length >= 64 {
					face.weight = int(binary.BigEndian.Uint16(os2[4:]))
					face.width = int(binary.BigEndian.Uint16(os2[6:]))
					selection := binary.BigEndian.Uint16(os2[62:])
					if selection&(1<<9) != 0 {
						face.slant = 2
					} else if selection&1 != 0 {
						face.slant = 1
					}
				}
			}
		}
		if matches {
			faces = append(faces, face)
		}
	}

	var chosen []sfntFace
	taken := map[int]bool{}
	for _, want := range []sfntFace{{weight: 400}, {weight: 700}, {weight: 400, slant: 1}, {weight: 700, slant: 1}} {
		best, bestScore := -1, 0
		for i, face := range faces {
			if (face.slant == 0) != (want.slant == 0) {
				continue
			}
			score := absInt(face.weight-want.weight) + 1000*absInt(face.width-5) + 10*absInt(face.slant-want.slant)
			if best < 0 || score < bestScore {
				best, bestScore = i, score
			}
		}
		if best >= 0 && !taken[best] {
			taken[best] = true
			chosen = append(chosen, faces[best])
		}
	}
	if len(chosen) == 0 {
		return nil
	}

	size := 12 + 4*len(chosen)
	starts := make([]int, len(chosen))
	for i, face := range chosen {
		starts[i] = size
		size += 12 + 16*len(face.tables)
	}
	out := make([]byte, size)
	copy(out, "ttcf\x00\x01\x00\x00")
	binary.BigEndian.PutUint32(out[8:], uint32(len(chosen)))
	placed := map[[2]uint32]uint32{} // faces share tables
	for i, face := range chosen {
		binary.BigEndian.PutUint32(out[12+4*i:], uint32(starts[i]))
		copy(out[starts[i]:], face.header[:])
		for t, table := range face.tables {
			from := [2]uint32{table.offset, table.length}
			at, ok := placed[from]
			if !ok {
				data := readAt(int64(table.offset), int(table.length))
				if data == nil {
					return nil
				}
				at = uint32(len(out))
				placed[from] = at
				out = append(out, data...)
				for len(out)%4 != 0 {
					out = append(out, 0)
				}
			}
			rec := out[starts[i]+12+16*t:]
			copy(rec, table.tag)
			binary.BigEndian.PutUint32(rec[4:], table.checksum)
			binary.BigEndian.PutUint32(rec[8:], at)
			binary.BigEndian.PutUint32(rec[12:], table.length)
		}
	}
	return out
}

func absInt(n int) int {
	if n < 0 {
		return -n
	}
	return n
}
