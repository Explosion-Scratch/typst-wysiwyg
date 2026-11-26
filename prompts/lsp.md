# LSP bundling in typstudio, and the browser port used here

> Research report only. No implementation decisions are made in this file.
> It records API surfaces and background knowledge: what typstudio does,
> the exact functions/types involved, and which browser-side API in this
> repo corresponds to each one.
>
> Companion reports in this directory: `tinymist+typst.md` (the full
> offline tinymist-web + typst.ts reference this file builds on),
> `pagebreaks.md` (how Typst/Tinymist expose page-break positions).

---

## 0. Which repo this is actually about

`github.com/Explosion-Scratch/typstudio` does not exist (API returns
404). The repo the name points to is:

- **`Explosion-Scratch/typstudio-continued`** — "Beautiful desktop
  application for Typst typesetting", default branch `master`, created
  2026-01-10. A fork/continuation of **`Cubxity/typstudio`**
  ("A W.I.P desktop application for a new typesetting language, typst.",
  GPL-3.0). `package.json` in the continued repo still points at
  `github.com/Cubxity/typstudio` as its repository URL.

Stack (from its `package.json`, `src-tauri/tauri.conf.json`,
`src-tauri/Cargo.toml`):

| Layer | Technology |
|---|---|
| Shell | Tauri 2 (`@tauri-apps/api ^2.0`, `tauri 2.3`, plugins: shell, dialog, opener) |
| Frontend | SvelteKit 2 + Svelte 5, Monaco `^0.47.0`, `vscode-textmate ^9.0`, `vscode-oniguruma ^2.0.1` |
| Backend | Rust, Tokio multi-thread runtime |
| Typst | Native crates **`typst 0.14`, `typst-ide 0.14`, `typst-pdf`, `typst-render`, `typst-svg`, `typst-syntax`**, plus `comemo`, `ecow` |

Single most important finding: **typstudio bundles no LSP server at
all.** There is no `tinymist` dependency, no language-server sidecar
binary, no stdio transport, no WASM LSP module, no
`vscode-languageclient`. Every "language intelligence" feature is a
direct in-process Rust function call into `typst-ide`, exposed to the
frontend as Tauri commands (`invoke(...)`). The browser port in *this*
repo is therefore not a port of an LSP — it is a *replacement* of
in-process `typst-ide` calls with the tinymist WASM LSP
(`src/tinymist/*`, see `tinymist+typst.md`).

---

## 1. Backend API surface (exact, from source)

### 1.1 Crate versions (hard requirement)

`src-tauri/Cargo.toml` pins the whole Typst family together:

```toml
typst = "0.14"
typst-ide = "0.14"
typst-pdf = "0.14"
typst-render = "0.14"
typst-svg = "0.14"
typst-syntax = "0.14"
comemo = "0.5"
ecow = "0.2"
```

Background: `typst-ide` consumes `typst::World`, `typst::syntax::Source`,
and `typst::layout::{PagedDocument, Frame, Point}` types. All of these
must come from the same Typst release or struct layouts drift. This is
the native analogue of the tinymist↔Typst minor-version lockstep rule
(`tinymist+typst.md` §0): keep every `typst-*` crate on one version,
and keep the frontend's mental model of `CompletionKind`/`Jump` shapes
in sync with that version.

### 1.2 Tauri command registry (`src-tauri/src/main.rs`)

Every command below is invoked from JS as
`invoke("<name>", { args })` and returns a JSON-serialized value:

| Command | File | Purpose |
|---|---|---|
| `typst_compile` | `ipc/commands/typst.rs` | fire-and-forget; pushes a `CompileRequest` into a watch channel; result comes back as a `BackendEvent::Compile` event, not as the return value |
| `typst_render` | `ipc/commands/typst.rs` | render one cached page to SVG at a scale factor |
| `typst_autocomplete` | `ipc/commands/typst.rs` | `typst_ide::autocomplete` |
| `typst_jump` | `ipc/commands/typst.rs` | rendered-page click → source (custom glyph walk + `typst_ide::jump_from_click`) |
| `typst_jump_from_cursor` | `ipc/commands/typst.rs` | source offset → rendered page + point (custom glyph walk + `typst_ide::jump_from_cursor`) |
| `typst_list_packages` / `typst_delete_package` / `typst_install_package` | `ipc/commands/typst.rs` | package-cache dir scan + `@preview` install |
| `typst_get_document_sources` | `ipc/commands/typst.rs` | list loaded source files |
| `export_pdf` / `export_svg` / `export_png` | (project/export cmds) | artifact export via `typst-pdf` / `typst-svg` / `typst-render` |
| `fs_*`, `git_*`, `clipboard_*`, `open_project`, `create_playground` | `ipc/commands/{fs,git,clipboard,playground}.rs` | file/project layer, not language intelligence |

### 1.3 `typst_autocomplete` — exact behavior

Source: `src-tauri/src/ipc/commands/typst.rs`.

```rust
// inputs:  path: PathBuf, content: String, offset: usize (JS char offset), explicit: bool
let offset = content.char_indices().nth(offset).map(|a| a.0).unwrap_or(content.len());
//        ^ JS counts UTF-16/char offsets; Rust needs a BYTE offset. char_indices().nth() converts.
let source_id = world.slot_update(&*path, Some(content.clone()))?;
let source = world.source(source_id)?;
let (completed_offset, completions) =
    typst_ide::autocomplete(&*world, None, &source, offset, explicit)
        .ok_or(Error::Unknown)?;
let completed_char_offset = content[..completed_offset].chars().count();
// response: { offset: completed_char_offset, completions: [...] }
```

`typst_ide::autocomplete` signature (typst-ide 0.14):

```rust
pub fn autocomplete(
    world: &dyn World,               // project world (files, fonts, packages, registry)
    config: Option<&AutocompleteConfig>, // typstudio passes None → all defaults
    source: &Source,                 // the file being edited
    offset: usize,                   // BYTE offset into source text
    explicit: bool,                  // true = user pressed Ctrl+Space; false = auto-trigger
) -> Option<(usize, Vec<Completion>)> // (replacement start byte offset, items)
```

`Completion` fields consumed (via `impl From<Completion> for TypstCompletion`):

```rust
pub struct Completion {
    pub kind: CompletionKind,   // Syntax | Func | Param | Constant | Symbol(..) | Type | _ (fallback → Syntax)
    pub label: EcoString,       // display text
    pub apply: Option<EcoString>, // snippet to insert; may contain ${...} tabstops
    pub detail: Option<EcoString>,// signature / doc line shown in the popup
}
```

Wire enum (`#[repr(u8)]`, serialized as a number 1–6):

```rust
pub enum TypstCompletionKind { Syntax = 1, Function = 2, Parameter = 3, Constant = 4, Symbol = 5, Type = 6 }
```

Background notes:

- `explicit` matters: with `false`, `typst-ide` suppresses completions in
  positions where auto-popup would be noise (e.g. inside plain prose);
  with `true` it completes almost anywhere. The Monaco provider forwards
  `context.triggerKind === Invoke` as `explicit`.
- The returned `offset` is the byte position where the replacement
  starts; the frontend converts it back to char offset for Monaco's
  `range` (`model.getPositionAt(completed_char_offset)` … cursor).
- `apply` snippet placeholders are `${...}` without tabstop numbers
  upstream; the frontend rewrites `${` → `${1:`, `${2:` … in order
  (`apply?.replace(/\${/g, r => r + ++count + ':')`).

### 1.4 `typst_jump` (click on page → source) — exact behavior

Two-tier strategy in `src-tauri/src/ipc/commands/typst.rs`:

1. **Precise glyph walk** (`find_precise_jump(&frame, click)`): walks
   `frame.items()` in reverse (topmost first), recursing into
   `FrameItem::Group` with translated coordinates; for
   `FrameItem::Text` it hit-tests `rel_click.y` against the line box
   (`-size..=size*0.5`) and `rel_click.x` against accumulated
   `glyph.x_advance.at(text.size)` widths. Returns `(Span, u16 glyph_offset)`.
2. **Fallback**: `typst_ide::jump_from_click(world, doc, &page.frame, point)`:

```rust
pub fn jump_from_click(
    world: &dyn World,
    document: &PagedDocument,  // the whole compiled doc (cached in project.cache)
    frame: &Frame,             // the clicked page's frame
    click: Point,              // Abs points, from JS x/y floats via Abs::pt(x)
) -> Option<Jump>
// observed usage: match jump { Some(Jump::File(id, offset)) => …, _ => None }
```

`Jump::File(FileId, usize)` is then resolved to a human location:

```rust
let source = world.source(file_id)?;
let range = source.find(span)?.range();        // byte range of the spanned node
let offset = range.start + span_offset as usize;
let line = source.lines().byte_to_line(offset)?;     // 0-based
let column = source.lines().byte_to_column(offset)?; // 0-based
// response: { filepath, start: [line+1, col+1], end: same, text: ±50-byte snippet,
//             offset (bytes), node_kind: Debug of LinkedNode kind }
```

`node_kind` comes from
`LinkedNode::new(source.root()).leaf_at(offset, Side::Before)` →
`format!("{:?}", node.kind())`. The exact `Jump` enum's remaining
variants are **[UNVERIFIED — check docs.rs `typst-ide 0.14`, module
`jump`]**; typstudio ignores them (`_ => None`).

### 1.5 `typst_jump_from_cursor` (source offset → page) — exact behavior

Same two tiers, mirrored:

1. `find_precise_position(&frame, target_span, target_offset)` scans
   every page's glyphs for a glyph whose `span.0 == target_span` and
   `span.1 >= target_offset`, applying group transforms. First hit wins.
2. Fallback `typst_ide::jump_from_cursor(doc, &source, byte_offset)`:

```rust
// observed shape only:
pub fn jump_from_cursor(
    document: &PagedDocument,
    source: &Source,
    cursor: usize,                 // byte offset
) -> Vec<JumpPosition-ish>         // .first() is used; element has:
//   .page  — NonZeroUsize, ONE-based (code does position.page.get().saturating_sub(1))
//   .point — layout Point, read via .x.to_pt() / .y.to_pt()
```

The exact return-item type name is **[UNVERIFIED — docs.rs `typst-ide`
0.14]**; the field shapes above are read directly from typstudio's
call site. A ±50-byte source snippet and `node_kind` are attached the
same way as in `typst_jump`.

This function is the native answer to "which page is this source offset
on" — the capability `pagebreaks.md` mechanism 4 describes. It needs a
compiled `PagedDocument` plus the `World`; it performs no compilation
itself.

### 1.6 Compile pipeline (`compiler/service.rs`, `engine/*`)

- `Compiler::new` spawns a Tokio task watching a
  `watch::channel<Option<CompileRequest>>`. Each new request cancels the
  previous one (`AtomicBool` token), then `spawn_blocking(compile_job)`.
- `compile_job`: `world.slot_update(path, content)` → set main path →
  `CancellableWorld::new(&world, token)` →
  `typst::compile::<typst::layout::PagedDocument>(&world)`.
- Success: SipHash-128 over all page frames → hex `hash` (change
  detection); first 10 pages rendered to SVG immediately;
  `project.cache.write().document = Some(doc)`; emits
  `BackendEvent::Compile(TypstCompileEvent { document: Some(TypstDocument { pages, hash, width, height, page_svgs }), diagnostics: None })`.
- Failure: maps each `SourceDiagnostic` whose span belongs to the edited
  file via `source.find(span)` → char range (`range.start..end` counted
  in `chars()`), severity `Error|Warning`, message + hints. Emits
  `TypstCompileEvent { document: None, diagnostics: Some(...) }`.
- `TypstDocument { pages, hash, width: pt, height: pt, page_svgs }`
  mirrors what this repo's renderer produces per page; `width/height`
  come from `doc.pages[0].frame.width()/height().to_pt()`.
- `engine/engine.rs`: `TypstEngine { library: LazyHash<Library>,
  fontbook: LazyHash<FontBook>, fonts: Vec<FontSlot> }` built once via
  `FontSearcher::search`. Fonts ship in-process — no `@fontsource` /
  remote-font preload step has an equivalent here (this repo preloads
  remote fonts in `compilerOptions.beforeBuild`; see
  `tinymist+typst.md` §11).

### 1.7 What the frontend does *without* any server

- **Outline** (`src/lib/outline.ts`): pure regex over lines —
  `^(=+)\s+(.+?)` headings, `#figure(`/`caption:`, `#table(`, `#include`,
  list runs. No `documentSymbol`, no AST. Levels/endLines computed
  locally.
- **Syntax highlighting**: TextMate grammar (`lang/typst-tm.json`) via
  `vscode-textmate` + `vscode-oniguruma` WASM, wired in
  `wireTextMateGrammars`; `bibtex` via a Monarch definition
  (`lang/bibtex.json`); language config in `lang/typst-config.json`.
- **Theme**: a hand-rolled `notion-light` Monaco theme object.
- **SVG patching** (`src/lib/typst-patch.ts`): `data-tid`-keyed DOM
  reconciliation of per-page SVGs (`patchSvgElement`,
  `patchSvgToContainer`, `shouldPatch`) — same shape as this repo's
  `data-reuse-from` / incremental SVG handling; both exploit stable
  Typst element ids across compiles.

### 1.8 Frontend IPC contract (`src/lib/ipc/typst.ts`) — verbatim shapes

```ts
export interface TypstCompileEvent { document: TypstDocument | null; diagnostics: TypstSourceDiagnostic[] | null; }
export interface TypstDocument { pages: number; hash: string; width: number; height: number; page_svgs: string[]; }
export type TypstDiagnosticSeverity = "error" | "warning";
export interface TypstSourceDiagnostic { range: { start: number; end: number }; severity: TypstDiagnosticSeverity; message: string; hints: string[]; }
export interface TypstRenderResponse { image: string; width: number; height: number; nonce: number; }
export enum TypstCompletionKind { Syntax = 1, Function = 2, Parameter = 3, Constant = 4, Symbol = 5, Type = 6 }
export interface TypstCompletion { kind: TypstCompletionKind; label: string; apply: string | null; detail: string | null; }
export interface TypstCompleteResponse { offset: number; completions: TypstCompletion[]; }
export const compile = (path, content, requestId, mainPath?) => invoke<TypstRenderResponse>("typst_compile", …);
export const render = (page, scale, nonce) => invoke<TypstRenderResponse>("typst_render", …);
export const autocomplete = (path, content, offset, explicit) => invoke<TypstCompleteResponse>("typst_autocomplete", …);
export interface TypstJump { filepath: string; start: [number, number] | null; end: [number, number] | null; text?: string; offset?: number; node_kind?: string; }
export const jump = (page, x, y) => invoke<TypstJump | null>("typst_jump", …);
export interface TypstDocumentPosition { page: number; x: number; y: number; text?: string; node_kind?: string; }
export const jumpFromCursor = (path, content, byteOffset) => invoke<TypstDocumentPosition | null>("typst_jump_from_cursor", …);
export const getDocumentSources = () => invoke<string[]>("typst_get_document_sources");
```

### 1.9 Monaco provider (`src/lib/editor/completion.ts`, `monaco.ts`)

- `TypstCompletionProvider.triggerCharacters = [" ", "(", "[", "{", "$", "@", "#", "."]`; skips non-`.typ` models.
- `provideCompletionItems(model, position, context, token)`:
  `autocomplete(uri.path, model.getValue(), model.getOffsetAt(position), triggerKind === Invoke)` →
  range = `[getPositionAt(completedOffset) … position]` →
  kind mapping (Syntax→Snippet, Function→Function, Parameter→Variable,
  Constant→Constant, Symbol→Keyword, Type→Class) →
  `insertText = apply-with-numbered-tabstops || label`,
  `insertTextRules = InsertAsSnippet`, `detail` passthrough.
- `monaco.ts`: `initMonaco` loads oniguruma WASM, builds the
  TextMate `Registry`, registers `typst` + `bibtex`, installs the
  provider, defines/applies `notion-light`.

---

## 2. The port to *this* repo (browser): correspondence table

This repo is plain Vite + CodeMirror, no Tauri, no native code. The
replacement for "link `typst-ide` in-process" is the **tinymist WASM
LSP in a Worker**, already vendored at `src/tinymist/` and fully
specified in `tinymist+typst.md`. The table below states, per typstudio
capability, which browser-side API surface carries it. It prescribes
nothing about UI or scheduling.

| typstudio (native, in-process) | This repo (browser) | Notes |
|---|---|---|
| `typst_ide::autocomplete(world, None, src, byteOff, explicit)` | `textDocument/completion` + `completionItem/resolve` on the tinymist worker (`src/tinymist/worker.js`, `lsp-transport.js`; `tinymist+typst.md` §§10.3–10.4, §22) | `explicit` ↔ LSP `CompletionContext.triggerKind` (Invoked=1 vs TriggerCharacter/TriggerForIncomplete). Tinymist applies its own config instead of `AutocompleteConfig`. Byte↔char offset conversion still required at the boundary (`positionToOffset`/`offsetToPosition` in `src/tinymist/client.js`). |
| `slot_update(path, content)` per keystroke | `textDocument/didOpen` once + `didChange` (full or incremental) per edit; single-virtual-doc sync manager (`tinymist+typst.md` §8) | Same staleness contract: IDE answers lag the buffer until the sync message is processed. |
| `typst_ide::jump_from_click` + glyph walk | Local click handling over rendered SVG + `compiler.query` / `jump_from_cursor`-equivalent mapping (`tinymist+typst.md` §15; `pagebreaks.md` mechanisms 2–5) | No tinymist LSP method returns page coordinates; the mapping is computed from compiler introspection, not the language server. |
| `typst_ide::jump_from_cursor` | Same as above (page attribution via query probes or artifact spans) | Native call needs a cached `PagedDocument`; browser needs a compiled artifact + `query`. |
| `typst::compile::<PagedDocument>` + frame hash + per-page SVG | `$typst` `compiler.compile({mainFilePath, format:'vector', incrementalServer})` + render session `manipulateData`/`renderSvg` (`src/wasm-bridge.js`, `tinymist+typst.md` §§11, 18) | Change detection here is delta/merge based, not SipHash; cancellation is by superseding request ids, mirroring the watch-channel + `AtomicBool` pattern. |
| Error mapping (`source.find(span)` → char range) | `publishDiagnostics` from tinymist + `diagnostics` field of compile results (`tinymist+typst.md` §§10.9, 19) | Tinymist reports LSP `Range` (line/character) directly; the `SourceDiagnostic`-string parsing in `wasm-bridge.js` covers the compiler path. |
| Package cache scan + install | No local package manager surface; `@preview` resolution happens inside the typst.ts compiler's in-browser filesystem/VFS (`src/vfs.js`) | Different trust/storage model; listed for completeness. |
| Regex outline | `textDocument/documentSymbol` from tinymist, or the existing local heading scan | Standard LSP `DocumentSymbol[]`; no page info (see `pagebreaks.md` §6). |
| TextMate grammar + oniguruma | Existing local `highlight.js` / CodeMirror highlighting | No change implied; recorded because typstudio's grammar files (`typst-tm.json`, `typst-config.json`) are reusable data. |
| `notion-light` Monaco theme | Local `styles.css` / CodeMirror theme | Data, not logic. |
| `initializationOptions` / config | `TINYMIST_CONFIG` in `src/tinymist/client.js` passed as `initializationOptions` (`tinymist+typst.md` §9) | `lint.enabled`, `triggerSuggest*`, `colorTheme`, etc. |
| `workspace/configuration`, `workspace/didChangeConfiguration` | Client must answer the server's `workspace/configuration` request (worker already does; `tinymist+typst.md` §10.10) | Server-initiated request; missing answer stalls init. |

### 2.1 Transport facts the port relies on

(All specified in `tinymist+typst.md` §§1–2, 7–8; restated here as the
minimum needed to see why the port is shaped the way it is.)

- `TinymistLanguageServer` (wasm-bindgen class in the vendored
  `src/tinymist/tinymist.js`): `constructor({sendEvent, sendRequest,
  sendNotification})`, `on_request(method, params) → value | Promise`,
  `on_notification(method, params)`, `on_response({id, result, error})`,
  `on_event(eventId)`, `static version()`. Errors surface as returned
  `{code, message}` objects, not throws.
- It must run in a **Worker** (`src/tinymist/worker.js`); the main
  thread speaks JSON-RPC `postMessage`. After every call, queued
  `sendEvent` ids must be pumped through `on_event` (the event-drain
  rule) or completion/hover state goes stale.
- `LSPClient` from `@codemirror/lsp-client` (already in
  `package.json`) connects the worker to CodeMirror in
  `src/tinymist/lsp-transport.js`, including the slice-offset
  translation for block-scoped sub-documents (`tinymist+typst.md` §22).
- Verified-by-strings: the vendored `tinymist_bg.wasm` answers
  `textDocument/{completion,hover,signatureHelp,definition,references,
  documentSymbol,hover,semanticTokens,formatting,codeAction,inlayHint,
  …}`, `workspace/symbol`, `workspace/executeCommand`,
  `experimental/onEnter`, plus `tinymist/compileStatus`,
  `textDocument/publishDiagnostics`, `workspace/configuration`.

---

## 3. Glossary of upstream paths (where to read more)

- typstudio continued: `src-tauri/src/ipc/commands/typst.rs`
  (autocomplete/jump), `src-tauri/src/compiler/service.rs`
  (compile pipeline), `src-tauri/src/engine/engine.rs` (fonts/library),
  `src/lib/ipc/typst.ts` (wire contract), `src/lib/editor/*`
  (Monaco wiring), `src/lib/outline.ts` (regex outline).
- tinymist web server (upstream of our worker):
  `crates/tinymist/src/web.rs`, `editors/vscode/src/web/server.ts`,
  `editors/vscode/src/lsp.web.ts` — full contents in
  `tinymist+typst.md` §§3–5.
- `typst-ide` API docs: docs.rs `typst-ide 0.14`, modules
  `completion` (`autocomplete`, `Completion`, `CompletionKind`),
  `jump` (`jump_from_click`, `jump_from_cursor`, `Jump`).
