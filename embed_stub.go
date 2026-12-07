//go:build !embed

package main

import (
	"errors"
	"io/fs"
)

func webFS() (fs.FS, error) {
	return nil, errors.New("web assets are not embedded; run the web build and build with -tags embed")
}
