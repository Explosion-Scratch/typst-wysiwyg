BINARY := bin/typst-wysiwyg
PREFIX ?= $(HOME)/.local
VERSION ?= $(shell node -p "require('./package.json').version")

.PHONY: build build-macos-universal test test-integration install clean

build:
	npm run build
	mkdir -p bin
	rm -f $(BINARY)
	CGO_ENABLED=0 go build -tags embed -trimpath -ldflags "-s -w -X main.version=$(VERSION)" -o $(BINARY) .

build-macos-universal:
	bash scripts/build-macos-universal.sh

test:
	npm test
	go test ./...

test-integration: build
	bash tests/integration/binary.test.sh

install: build-macos-universal
	mkdir -p $(PREFIX)/bin
	install -m 755 $(BINARY) $(PREFIX)/bin/typst-wysiwyg

clean:
	rm -rf bin build
