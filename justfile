# typst-wysiwyg tasks: build the web UI, bundle it into the
# universal macOS CLI, and install globally to ~/.local/bin.
#
#   just install    build everything, then place the binary
#   PREFIX=...      override the install prefix (default ~/.local)

set shell := ["bash", "-euo", "pipefail", "-c"]

prefix  := env('PREFIX', home_directory() + '/.local')
binary  := 'bin/typst-wysiwyg'
# Stamped with the commit and build time, so an old build is easy to spot.
version := `bun -p "require('./package.json').version"` + "+" + `git rev-parse --short HEAD 2>/dev/null || echo nogit` + "." + `date +%Y%m%d-%H%M%S`

# Show available recipes.
default:
    @just --list

# Run the JS and Go test suites.
test:
    bun test
    go test ./...

# Build the web UI into dist/ (the CLI embeds it).
build-web:
    bun install
    bun run build

# Build the playground: the editor in one HTML file, without a server.
build-playground:
    bun install
    bun run build:playground
    @echo 'Built dist-playground/typst-playground.html'

# Build the CLI for both arches and bundle them with lipo.
build-cli: build-web
    #!/usr/bin/env bash
    # One script, not line by line: `wait` only sees jobs started by its own
    # shell, and lipo would bundle the previous build's binaries.
    set -euo pipefail
    rm -rf build/universal {{binary}}
    mkdir -p build/universal bin
    pids=()
    for arch in arm64 amd64; do
        GOOS=darwin GOARCH=$arch CGO_ENABLED=0 go build \
            -tags embed -trimpath \
            -ldflags "-s -w -X main.version={{version}}" \
            -o build/universal/typst-wysiwyg-$arch . &
        pids+=($!)
    done
    for pid in "${pids[@]}"; do wait "$pid"; done
    lipo -create \
        build/universal/typst-wysiwyg-arm64 \
        build/universal/typst-wysiwyg-amd64 \
        -output {{binary}}
    chmod 755 {{binary}}
    lipo {{binary}} -verify_arch arm64 x86_64
    printf 'Built %s (%s)\n' {{binary}} {{version}}

# Build everything: web UI, CLI, bundled universal binary.
build: test build-cli

# Place the bundled binary into the prefix bin dir (~/.local/bin by default).
place:
    #!/usr/bin/env bash
    set -euo pipefail
    if [[ ! -x {{binary}} ]]; then
        echo "error: {{binary}} missing; run 'just build' first" >&2
        exit 1
    fi
    mkdir -p {{prefix}}/bin
    install -m 755 {{binary}} {{prefix}}/bin/tpst
    printf 'Installed %s (%s)\n' {{prefix}}/bin/tpst "$({{prefix}}/bin/tpst --version)"
    if running=$(pgrep -x tpst); then
        echo "Still running the version they started with (restart to update), PIDs:" $running
    fi

# Build, bundle, then install globally: runs the build sub-job, then the place sub-job.
install: build place

# Remove build outputs.
clean:
    rm -rf bin build dist dist-playground
