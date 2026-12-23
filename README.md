# Typst WYSIWYG

A single-binary, browser-based Typst editor. The native binary serves the complete web UI, compiler, renderer, and language server from embedded assets, opens your default browser, and synchronizes the workspace with a folder on disk.

There is no `.app` bundle, Electron runtime, Node requirement, or sidecar `dist/` directory.

## Install

Build or download the macOS universal binary, then copy it onto your `PATH`:

```sh
mkdir -p "$HOME/.local/bin"
cp bin/typst-wysiwyg "$HOME/.local/bin/typst-wysiwyg"
```

The first release targets macOS on both Apple Silicon and Intel. If macOS Gatekeeper blocks an unsigned download, remove the quarantine attribute only if you trust the source:

```sh
xattr -d com.apple.quarantine "$HOME/.local/bin/typst-wysiwyg"
```

## Run

```sh
typst-wysiwyg                         # opens the current folder
typst-wysiwyg /path/to/typst-project  # opens a folder
typst-wysiwyg notes/draft.typ         # opens a file
typst-wysiwyg new my-paper            # creates my-paper/main.typ and opens it
typst-wysiwyg new letter.typ          # creates a single document and opens it
```

When you open a file, its folder becomes the workspace, so relative images and imports keep working. `new` never overwrites an existing document. To open a folder that is itself called `new`, use `./new`.

The binary prints a tokenized local URL, opens it in your default browser, and logs file sizes and update times as the workspace changes. If the browser does not open, copy the printed URL manually. Press `Ctrl+C` in the terminal to stop the server.

Flags can go before or after the path:

```text
--host 127.0.0.1       Bind address; loopback by default
--port 0               Port; 0 picks one per project
--no-open              Do not launch the browser
--read-only            Never change the files; edits are kept in the browser
--package-cache-dir    Override the package/metadata cache directory
--version              Print the version
--help                 Show help
```

The selected folder is fixed for the process. The File menu's “Open Folder” action reports that folder instead of opening a browser picker. New files, folders, uploads, renames, images, ZIPs, and normal saves all write back to the same root.

### Read-only

With `--read-only` the server refuses every change to the folder. You can still edit: edits, new files, and renames are kept in this browser's local storage and are there again the next time you open the folder with `--read-only`. A **Read-only** button beside the file name says so, and discards the edits when you want the files as they are on disk. Local storage holds about 5 MB; when it is full, the status bar shows that saving failed.

## Playground

`just build-playground` (or `bun run build:playground`) writes `dist-playground/typst-playground.html`: the whole editor, with the compiler, fonts, and language server, in one file of about 37 MB. Open it from disk or put it on any static host; it needs no server. Only Typst Universe packages and their list are downloaded, when a project uses them.

The home page shows your projects. Each can be renamed, duplicated, downloaded as a ZIP, or deleted. To start a new one, type its title anywhere on the page and press Enter. **Import** (or dropping onto the page) takes a folder, loose `.typ` files, a ZIP of a project, or a backup made by **Export all**, and always adds new projects without touching existing ones. A single project opens right away.

Projects are kept in local storage, which holds about 5 MB for all of them together, images included. When it is full, page pictures and old versions are removed to make room for your files; if that is not enough, saving fails with a message. Clearing the browser's site data deletes the projects, so export what you want to keep. The binary's system fonts are not available in the playground, and its spell check uses a built-in US English dictionary instead of the Mac's.

## Theme

The editor follows the system's light or dark appearance. To override it, use **View › Theme** and choose System, Light, or Dark. The dark theme also recolors the document on screen; images, printing, and exported files keep their original colors.

## Saving and live sync

- Edits autosave after a short debounce.
- `Cmd+S` / `Ctrl+S` flushes the current workspace to disk.
- External file additions, changes, and deletions appear through a live event stream.
- If a file changes externally while it has unsaved editor changes, a compact conflict banner offers **Reload from disk** or **Keep mine**. The app never silently overwrites either version.
- Writes are atomic and use ETags to detect stale saves.

## Offline use

The binary embeds all application assets, WASM modules, workers, and the default Typst text fonts. The UI, compiler, renderer, local-file language features, editing, saving, and exports work without a network connection.

Typst Universe packages are cached under the user's cache directory on first download. Once cached, those packages remain available offline. A package that has never been cached requires one online run; otherwise the editor shows a package-cache error. The built-in starter document uses only built-in Typst features and compiles offline immediately.

Font license and notice files are included in `public/fonts/` and embedded in the distributed UI assets.

## HTTP API

The local server exposes a small authenticated API for workspace files, live events, Universe metadata, and cached packages. Browser requests use an HttpOnly session cookie; scripts and other clients can use the token embedded in the printed URL.

See [docs/api.md](docs/api.md) for endpoint and conflict examples.

The server binds to loopback by default, validates `Host` and `Origin`, rejects path traversal and symlink escapes, and sends a restrictive same-origin CSP. Exposing it with `--host 0.0.0.0` still requires the random token, but the connection itself is plain HTTP; use a trusted network or tunnel.

## Build from source

Requirements for building: macOS with Xcode command-line tools (`lipo`), Node/npm, and Go.

```sh
make build-macos-universal
```

Output:

```text
bin/typst-wysiwyg
```

To install the built universal binary:

```sh
make install PREFIX="$HOME/.local"
```

Other targets:

```sh
make build    # native binary for the current machine
make test              # JavaScript and Go tests
make test-integration  # build and exercise the binary/API end to end
make clean             # remove build outputs
```

`npm run build:binary` is an alias for the universal build. The build runs `npm ci`, tests, the Vite production build, Go tests, both macOS architecture builds, and `lipo` verification.

## Development

```sh
npm run dev
```

The existing browser-only File System Access/OPFS/IndexedDB workflow remains available when the UI is served by Vite or another static host. Desktop mode activates automatically when `/api/workspace` is available.
