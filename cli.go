package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

func programName() string { return filepath.Base(os.Args[0]) }

func printUsage(w io.Writer, flags *flag.FlagSet) {
	name := programName()
	fmt.Fprintf(w, `Usage:
  %[1]s [flags] [folder]        open a folder (default: the current one)
  %[1]s [flags] <file.typ>      open a file, with its folder as the workspace
  %[1]s new [flags] <folder>    create a project and open it
  %[1]s new [flags] <file.typ>  create a single document and open it

To open a folder that is itself called "new", use ./new

Flags:
`, name)
	// Like flags.PrintDefaults, but with the two dashes people type.
	flags.VisitAll(func(f *flag.Flag) {
		value, usage := flag.UnquoteUsage(f)
		if value != "" {
			value = " " + value
		}
		if f.DefValue != "" && f.DefValue != "0" && f.DefValue != "false" {
			usage += " (default " + f.DefValue + ")"
		}
		fmt.Fprintf(w, "  %-28s %s\n", "--"+f.Name+value, usage)
	})
}

// parseInterspersed accepts flags before, between, and after positional
// arguments; the flag package alone stops at the first positional.
func parseInterspersed(flags *flag.FlagSet, args []string) ([]string, error) {
	var positional []string
	for {
		before := len(args)
		if err := flags.Parse(args); err != nil {
			return nil, err
		}
		rest := flags.Args()
		if len(rest) == 0 {
			return positional, nil
		}
		// Everything after a "--" terminator is positional.
		if used := before - len(rest); used > 0 && args[used-1] == "--" {
			return append(positional, rest...), nil
		}
		positional = append(positional, rest[0])
		args = rest[1:]
	}
}

func isTypstFile(name string) bool {
	return strings.EqualFold(filepath.Ext(name), ".typ")
}

// resolveTarget turns the path given on the command line into a workspace
// folder and, when the path is a file, the document to open inside it. The
// folder has to be writable unless readOnly is set.
func resolveTarget(raw string, readOnly bool) (root, file string, err error) {
	if raw == "" {
		raw = "."
	}
	abs, err := filepath.Abs(raw)
	if err != nil {
		return "", "", err
	}
	canonical, err := filepath.EvalSymlinks(abs)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return "", "", fmt.Errorf("%s does not exist; to create it, run: %s new %q", raw, programName(), raw)
		}
		return "", "", err
	}
	info, err := os.Stat(canonical)
	if err != nil {
		return "", "", err
	}
	if !info.IsDir() {
		if !info.Mode().IsRegular() || !isTypstFile(canonical) {
			return "", "", fmt.Errorf("%s is not a folder or a .typ file", raw)
		}
		file = filepath.Base(canonical)
		canonical = filepath.Dir(canonical)
	}
	root, err = prepareRoot(canonical, readOnly)
	return root, file, err
}

// createProject creates a folder with a main.typ, or a single document when
// the path ends in .typ. It never overwrites an existing file. It returns the
// path of the created document.
func createProject(raw string) (string, error) {
	abs, err := filepath.Abs(raw)
	if err != nil {
		return "", err
	}
	document := filepath.Join(abs, "main.typ")
	title := filepath.Base(abs)
	if isTypstFile(abs) {
		document = abs
		title = strings.TrimSuffix(title, filepath.Ext(title))
	}
	if err := os.MkdirAll(filepath.Dir(document), 0o755); err != nil {
		return "", fmt.Errorf("could not create the project folder: %w", err)
	}
	file, err := os.OpenFile(document, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		if errors.Is(err, os.ErrExist) {
			return "", fmt.Errorf("%s already exists; to open it, run: %s %q", document, programName(), raw)
		}
		return "", fmt.Errorf("could not create the document: %w", err)
	}
	_, writeErr := file.WriteString(starterDocument(title))
	if err := errors.Join(writeErr, file.Close()); err != nil {
		return "", fmt.Errorf("could not write the document: %w", err)
	}
	return document, nil
}

func starterDocument(title string) string {
	quoted := strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(title)
	return `#set document(title: "` + quoted + `")
#set page(paper: "a4")
#set text(size: 11pt)

= Introduction

Start writing here.
`
}
