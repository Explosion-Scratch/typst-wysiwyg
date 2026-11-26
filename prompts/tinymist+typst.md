# Tinymist LSP + Typst compiler: offline API reference and integration guide

> Readme for an agent with **no internet access**. Everything you need is inlined below:
> full API signatures, the complete reference worker/client sources, build commands,
> exact LSP message shapes with examples, and copy-pasteable client skeletons.
> Where something could not be verified from source, it is marked `[UNVERIFIED]`.
> In a local clone of `Myriad-Dreamin/tinymist`, every cited file lives at the same
> path given in its heading.

Conventions: `→` = message direction. `C` = client (our app), `S` = server (tinymist WASM).
LSP = Language Server Protocol 3.17, JSON-RPC 2.0 framing.

---

## 0. Background in one paragraph

Tinymist is the integrated language service for Typst. For browser use it ships a real
LSP server compiled to WebAssembly: class `TinymistLanguageServer` in
`crates/tinymist/src/web.rs`. The only officially supported browser wiring is the VS Code
web extension (`editors/vscode/src/web/server.ts` runs the server in a Worker;
`src/lsp.web.ts` connects it with `vscode-languageclient/browser`). Our app is plain
Vite with no VS Code APIs and no backend, so we replicate that wiring with a minimal
JSON-RPC client of our own (no `vscode-languageclient` dependency needed). The separate
Typst compiler (`@myriaddreamin/typst.ts`, global `$typst`) keeps doing
rendering/introspection; tinymist does analysis (completion, hover, diagnostics…).

**Version alignment (hard requirement).** Tinymist minor version tracks the Typst
language version (0.12.x ↔ Typst 0.12, 0.13.x ↔ Typst 0.13). Building tinymist 0.13
against compiler output from Typst 0.12 yields subtly wrong completions/diagnostics.
Procedure: read the Typst version our `typst.ts` bundle implements → `git checkout`
the tinymist tag with the same minor → build → at runtime assert
`TinymistLanguageServer.version()` and log both versions on mismatch.

Observed versions at time of writing: `tinymist-web` npm 0.12.18,
`vscode-languageclient ^9.0.0`, `esbuild ^0.24.2`, `esbuild-plugin-polyfill-node ^0.3.0`.

---

## 1. Server API: `TinymistLanguageServer` (exact surface)

Source: `crates/tinymist/src/web.rs`. Exported via wasm-bindgen (`#[wasm_bindgen]`
on struct and impl; `crate-type = ["cdylib", "rlib"]` in `crates/tinymist/Cargo.toml`).
Single-threaded tokio runtime (`Builder::new_current_thread()`), so **no
`SharedArrayBuffer`, no COOP/COEP headers** are required.

```ts
// What `new` receives. This IS the entire transport contract.
interface JsTransportSender {
  sendEvent: (event: unknown) => void;                    // S queues an internal event id
  sendRequest: (req: { id: number|string; method: string; params?: unknown }) => void;
  sendNotification: (notif: { method: string; params?: unknown }) => void;
}

declare class TinymistLanguageServer {
  constructor(init_opts: JsTransportSender);  // throws JsValue on bad shape; installs panic hook; starts logging
  on_request(method: string, js_params: unknown): unknown;       // LSP request  → result object | Promise<result>
  on_notification(method: string, js_params: unknown): void;    // LSP notification → void (errors only logged server-side)
  on_response(js_result: { id: number|string; result?: unknown; error?: { code: number; message: string } }): void;
  on_event(event_id: number): void;                             // pump one queued event (see §2)
  static version(): string;                                     // CARGO_PKG_VERSION
}
```

Return-value convention of `on_request` (from the Rust source, `MaybeDone` match):
- `Ok(Done(Ok(v)))` → returns `v` **synchronously** (plain JS value, maps-as-objects).
- `Ok(Done(Err(e)))` → returns `{ code, message }` synchronously — **this is how
  LSP errors surface; there is no throw**. Check `result.error` on every response.
- `Ok(Future(f))` → returns a real JS `Promise` (via `wasm-bindgen-futures`). Await it.
- `Ok(Gone)` → `{code: -32603, message: "response was weirdly gone"}`; `Err(e)` → `e`.
- `on_notification` deserialization failure → `log::error!` server-side, silent on our side.

## 2. The event-drain rule (do not skip)

While handling a call the server may queue internal follow-up events, delivered to us
through `sendEvent`. They **must** be pumped back through `on_event` after each
response, or hover/completion state goes stale. Upstream wrapper (from `server.ts`):

```js
let events = [];
const h = (res) => {
  while (events.length > 0) for (const event of events.splice(0)) bridge.on_event(event);
  return res;
};
```

Every `on_request`/`on_notification` call site must go through `h(...)`.

## 3. Reference file 1/5 — worker: `editors/vscode/src/web/server.ts` (complete)

This is the entire upstream Worker. Our `src/tinymist/worker.js` is a port of it.

```ts
import {
  createConnection,
  BrowserMessageReader,
  BrowserMessageWriter,
} from "vscode-languageserver/browser";

import { InitializeRequest } from "vscode-languageserver";

// @ts-ignore
import { initSync, TinymistLanguageServer } from "tinymist-web";
// @ts-ignore
import wasmURL from "../../out/tinymist_bg.wasm";

if ("stackTraceLimit" in Error) {
  Error.stackTraceLimit = 64;
}

(async function startServer() {
  const connection = createConnection(
    //@ts-ignore
    new BrowserMessageReader(self),
    //@ts-ignore
    new BrowserMessageWriter(self),
  );

  initSync(wasmURL);
  console.log(`tinymist-web ${TinymistLanguageServer.version()} wasm is loaded...`);

  let events: any[] = [];

  const bridge = new TinymistLanguageServer({
    sendEvent: (event: any): void => void events.push(event),
    sendRequest({ id, method, params }: any): void {
      connection
        .sendRequest(method, params)
        .then((result: any) => bridge.on_response({ id, result }))
        .catch((err: any) =>
          bridge.on_response({ id, error: { code: -32603, message: err.toString() } }),
        );
    },
    sendNotification: ({ method, params }: any): void =>
      void connection.sendNotification(method, params),
  });

  const h = <T>(res: T): T => {
    while (events.length > 0) {
      for (const event of events.splice(0)) {
        bridge.on_event(event);
      }
    }
    return res;
  };

  connection.onInitialize((params) => h(bridge.on_request(InitializeRequest.method, params)));
  connection.onRequest((m, p) => h(bridge.on_request(m, p)));
  connection.onNotification((m, p) => h(bridge.on_notification(m, p)));

  connection.sendNotification("serverWorkerReady");
  connection.listen();
})();
```

Notes for the port: `initSync(wasmURL)` takes raw wasm bytes/module (see `tinymist_core.d.ts`
shape in §9 — same `initSync` convention). `connection.sendNotification("serverWorkerReady")`
is upstream's custom ready handshake, not an LSP method — keep an equivalent barrier so
the main thread never sends LSP before `listen()`. `TinymistLanguageServer.version()`
is logged right after load — keep that log line; it is your skew check.

## 4. Reference file 2/5 — client: `editors/vscode/src/lsp.web.ts` (complete)

```ts
import * as vscode from "vscode";
import { ExtensionContext, Uri } from "vscode";
import { LanguageClient, LanguageClientOptions } from "vscode-languageclient/browser";
import { TinymistConfig } from "./config";

const NAME = "Tinymist Typst Language Server";

export async function createBrowserLanguageClient(
  context: ExtensionContext,
  _config: TinymistConfig,
  clientOptions: LanguageClientOptions,
): Promise<LanguageClient> {
  const serverMain = Uri.joinPath(context.extensionUri, "out/web-server.js");
  // @ts-ignore
  const worker = new Worker(serverMain.toString(true));

  await new Promise((resolve, reject) => {
    function onReady(e: MessageEvent) {
      if (e.data.method !== "serverWorkerReady") return;
      worker.removeEventListener("message", onReady);
      clearTimeout(workerTimeout!);
      resolve!(true);
    }
    const workerTimeout = setTimeout(() => {
      worker.removeEventListener("message", onReady);
      reject(new Error("failed to initialize server worker: timeout"));
    }, 60_000 * 5);

    worker.addEventListener("message", onReady);
  });

  const client = new LanguageClient("tinymist", NAME, clientOptions, worker);
  client.onNotification("tmLog", ({ data }) => clientOptions.outputChannel?.append(data));
  return client;
}
```

What to take: worker-ready barrier with timeout, `LanguageClient("tinymist", NAME, clientOptions, worker)`,
`tmLog` notification wiring. What to drop: `vscode` imports, `ExtensionContext`/`Uri`
(plain `new Worker(url, {type:"module"})`), and the whole `LanguageClient` if you take
the no-dependency path in §7 (recommended here).

## 5. Reference files 3–5 — entry, builds, deps (complete where short)

`editors/vscode/src/extension.web.ts` (complete): builds a feature table with everything
*except* LSP disabled (`lsp: true`, preview/export/tasks/label/package/tool/drag-and-drop/
onEnter/testing/preview/language/renderDocs off), then calls shared `tinymistActivate`.
Lesson: the web server is expected to run **degraded** — completion/hover/diagnostics
only. Mirror that: do not depend on preview/export/tasks APIs in the browser.

`editors/vscode/esbuild.web-server.mjs` (complete):

```js
import { build } from "esbuild";
import { polyfillNode } from "esbuild-plugin-polyfill-node";
import * as path from "path";
import * as fs from "fs";

let wasmPlugin = {
  name: "wasm",
  setup(build) {
    build.onResolve({ filter: /\.wasm$/ }, (args) => {
      if (args.resolveDir === "") return;
      return {
        path: path.isAbsolute(args.path) ? args.path : path.join(args.resolveDir, args.path),
        namespace: "wasm-binary",
      };
    });
    build.onLoad({ filter: /.*/, namespace: "wasm-binary" }, async (args) => ({
      contents: await fs.promises.readFile(args.path),
      loader: "binary",
    }));
  },
};

build({
  entryPoints: ["./src/web/server.ts"],
  bundle: true,
  outfile: "./out/web-server.js",
  external: ["vscode"],
  format: "cjs",
  target: ["es2020", "chrome61", "edge18", "firefox60"],
  define: { global: "globalThis" },
  plugins: [wasmPlugin, polyfillNode({ polyfills: { crypto: "empty" } })],
}).catch(() => process.exit(1));
```

`editors/vscode/esbuild.web.mjs`: same shape, entry `./src/extension.web.ts` → `out/extension.web.js`.
Vite equivalents: `define: {global: "globalThis"}` → `define` in `vite.config.js`;
wasm bytes → `import wasmUrl from "./tinymist_bg.wasm?url"` (fetch + `initSync(bytes)`)
or `public/` + `fetch`.

Dependency versions (from `editors/vscode/package.json`): `vscode-languageclient ^9.0.0`,
`esbuild ^0.24.2`, `esbuild-plugin-polyfill-node ^0.3.0`, and
`"tinymist-web": "link:../../crates/tinymist"` — i.e. **the npm package is built from
the `tinymist` crate itself**. Relevant cargo features (`crates/tinymist/Cargo.toml`):

```toml
[lib]
crate-type = ["cdylib", "rlib"]
[features]
default = ["web", "no-content-hint"]   # todo upstream: remove `web` from default
web = ["console_error_panic_hook", "js-sys", "reflexo-typst/web",
       "serde-wasm-bindgen", "sync-ls/web", "tinymist-project/web",
       "wasm-bindgen", "wasm-bindgen-futures"]
```

## 6. Building the server WASM (only path that works)

The published `tinymist-web` npm package (jsDelivr, 0.12.x) contains only
`pkg/tinymist_core.{js,wasm,d.ts}` (~17KB wasm) exporting `version`/`initSync` —
**it does not export `TinymistLanguageServer`**. Do not `npm i tinymist-web` expecting
a server. Build from source:

```bash
# one-time machine setup (never shipped to users)
rustup toolchain install stable && rustup target add wasm32-unknown-unknown
cargo install wasm-pack
git clone https://github.com/Myriad-Dreamin/tinymist && cd tinymist
git checkout <tag with same Typst minor as your typst.ts bundle>  # see §0
wasm-pack build --target web -- --no-default-features --features web
# outputs pkg/: tinymist_bg.wasm + tinymist.js glue + .d.ts
```

Copy `tinymist_bg.wasm` (+ generated JS glue or its `initSync` equivalent) into
`src/tinymist/`, git-ignore the binary, and record tag + bytes + cold-init ms in a
comment. Expect **tens of MB** and ~1–3s init on desktop; this is why §8 lazy-loads.

## 7. Plain-Vite client (no `vscode-languageclient`)

`vscode-languageclient/browser`'s `LanguageClient` needs a VS Code `ExtensionContext`
for the worker URL and `Uri` helpers — avoid it. Speak JSON-RPC 2.0 over
`worker.postMessage` directly. Framing: `vscode-languageserver/browser` uses
`BrowserMessageReader/Writer` = raw `postMessage` of JSON-RPC objects (no
`Content-Length` headers — those are only for stdio). Both sides exchange:

```ts
// C→S request / notification
{ jsonrpc: "2.0", id: 1, method: "textDocument/completion", params: {...} }
{ jsonrpc: "2.0", method: "textDocument/didOpen", params: {...} }   // no id
// S→C response / server-initiated request / notification
{ jsonrpc: "2.0", id: 1, result: {...} }
{ jsonrpc: "2.0", id: 1, error: { code: -32603, message: "..." } }
{ jsonrpc: "2.0", id: 7, method: "window/showMessageRequest", params: {...} }
{ jsonrpc: "2.0", method: "textDocument/publishDiagnostics", params: {...} }
```

Skeleton (adapt identifiers to this repo; full logic, no dependency):

```js
// src/tinymist/client.js
export function createTinymistClient(worker) {
  let seq = 0;
  const pending = new Map();          // id -> {resolve, reject, timer}
  const notifHandlers = new Map();    // method -> fn[]
  let readyResolve; const ready = new Promise((r) => (readyResolve = r));
  const READY_TIMEOUT_MS = 5 * 60_1000, REQ_TIMEOUT_MS = 15000;

  const readyTimer = setTimeout(() => { throw new Error("tinymist worker: ready timeout"); }, READY_TIMEOUT_MS);
  worker.addEventListener("message", (e) => {
    const msg = e.data;
    if (msg?.method === "serverWorkerReady") { clearTimeout(readyTimer); readyResolve(); return; }
    if (msg?.id !== undefined && pending.has(msg.id)) {
      const { resolve, reject, timer } = pending.get(msg.id); pending.delete(msg.id); clearTimeout(timer);
      if ("error" in msg && msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else resolve(msg.result);
      return;
    }
    if (msg?.method) {
      if (msg.id !== undefined) {
        // server→client request (e.g. window/showMessageRequest, workspace/configuration):
        // answer via bridge.on_response on the worker side; here reply on the same channel:
        const respond = (result) => worker.postMessage({ jsonrpc: "2.0", id: msg.id, result });
        handleServerRequest(msg.method, msg.params, respond);
        return;
      }
      (notifHandlers.get(msg.method) || []).forEach((fn) => { try { fn(msg.params); } catch (_) {} });
    }
  });
  function onNotification(method, fn) {
    if (!notifHandlers.has(method)) notifHandlers.set(method, []);
    notifHandlers.get(method).push(fn);
  }
  async function request(method, params, timeoutMs = REQ_TIMEOUT_MS) {
    await ready;
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`tinymist: request ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      worker.postMessage({ jsonrpc: "2.0", id, method, params });
    });
  }
  function notify(method, params) {
    ready.then(() => worker.postMessage({ jsonrpc: "2.0", method, params }));
  }
  return { ready, request, notify, onNotification };
}

// Server-initiated requests you MUST answer (else the worker stalls on them):
// - "window/showMessageRequest" → respond with the selected action or null.
// - "workspace/configuration"   → respond with [ {} ] (or your config object per §9).
function handleServerRequest(method, params, respond) {
  if (method === "workspace/configuration") {
    respond((params?.items || []).map(() => ({})));
    return;
  }
  if (method === "window/showMessageRequest") { respond(null); return; }
  respond(null); // unknown: null-result keeps the server moving
}
```

## 8. Positions, sync, and lifecycle

### 8.1 Offset ↔ position (exact code)

```js
export function offsetToPosition(src, offset) {
  let line = 0, character = 0;
  const end = Math.max(0, Math.min(offset, src.length));
  for (let i = 0; i < end; i++) {
    if (src[i] === "\n") { line++; character = 0; } else { character++; }
  }
  return { line, character }; // UTF-16 code units; see caveat below
}
export function positionToOffset(src, pos) {
  const lines = src.split("\n");
  const line = Math.max(0, Math.min(pos.line, lines.length - 1));
  const ch = Math.max(0, Math.min(pos.character, lines[line].length));
  let off = 0;
  for (let i = 0; i < line; i++) off += lines[i].length + 1;
  return off + ch;
}
```

Caveat: this counts UTF-16 code units (astral characters count 2). LSP 3.17
mandates UTF-16; tinymist follows the spec, but **verify on a doc containing
CJK/emoji** during the spike — if completions shift by one after non-BMP
characters, switch both functions to code-point counting.

### 8.2 Sync manager (single virtual doc)

```js
const URI = "untitled:/main.typ"; // or "file:///main.typ" — spike which one resolves packages (§14.1)
await client.request("initialize", {
  processId: null, rootUri: null, capabilities: { /* §10 preamble */ },
  initializationOptions: {},      // §9
});
client.notify("initialized", {});
client.notify("textDocument/didOpen", {
  textDocument: { uri: URI, languageId: "typst", version: 1, text: rawSource },
});
let version = 1, syncTimer = null;
export function scheduleSync(getText) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    client.notify("textDocument/didChange", {
      textDocument: { uri: URI, version: ++version },
      contentChanges: [{ text: getText() }],   // full sync; fine at our sizes
    });
  }, 150);
}
// File switch: didClose(oldUri) + didOpen(newUri). Never interleave versions.
```

### 8.3 Lifecycle and failure handling

- Boot: create worker → wait `serverWorkerReady` (5-min upstream timeout; use
  60s in app code) → `initialize` → `initialized` → `didOpen` → first request.
- Every `request()` has a timeout (15s default) that rejects and frees the slot.
- Worker `onerror`/non-zero exit: mark client dead, route completions to the
  existing dynamic providers (codex/docs/scope fallbacks already in
  `completion.js`), show one status-bar notice, retry on next explicit trigger
  (Ctrl+Space) rather than hot-looping.
- Gate features on `InitializeResult.capabilities`: only call
  `completionItem/resolve` if `completionProvider.resolveProvider` is true, etc.

## 9. `initializationOptions` (tinymist config)

`TinymistConfig` (`editors/vscode/src/config.ts`) is a free-form bag
(`{ [key: string]: any }`) passed as `initializationOptions` and re-queried via
`workspace/configuration`. The full key schema lives in
`editors/vscode/package.json` → `contributes.configuration.properties`
(~60KB — read it in a local clone). Keys relevant to a single-file browser app:

| Key | Type | Effect |
|---|---|---|
| `fontPaths` | `string[]` | Extra font dirs. Browser: irrelevant unless you ship fonts; default bundled fonts apply. |
| `rootPath` | `string` | Workspace root for package resolution. Browser: unset/empty for virtual docs. |
| `exportPdf` / output path keys | enum/string | When the server auto-exports on save. Browser: disable (`"never"`-style setting). |
| `lint*` | object | Built-in lint toggles; surface as diagnostics. |
| `previewFeature` / `preview.*` | mixed | Preview server — N/A in browser (upstream disables it on web). |
| `colorTheme` | `"light" \| "dark"` | Upstream forces `"light"` on web (`loadTinymistConfig`). Affects hover doc rendering. |
| `triggerSuggest`, `triggerParameterHints`, `triggerSuggestAndParameterHints` | bool | Injected client capabilities (see `INJECTED_CLIENT_OPTION_CONFIG_KEYS` in `config.ts`): tell the server whether the client renders suggestions/hints. Set true for ours. |
| `supportHtmlInMarkdown`, `supportClientCodelens`, `supportExtendedCodeAction`, `customizedShowDocument`, `delegateFsRequests` | bool | Same injected-capability mechanism. `delegateFsRequests: true` lets the server ask the client for file reads — the hook you would use to serve `TypstVFS` files to package/image resolution later. |
| `serverPath` | string | Native binary path. Web-only: ignored. |
| `typingContinueCommentsOnNewline` | bool | `experimental/onEnter` support. |

Minimal working value to start: `{}`. The server runs with defaults; add keys only
when a feature needs them. Always answer `workspace/configuration` with an array
matching `params.items` length (skeleton in §7 returns one `{}` per item).

## 10. Message catalog (shapes + examples)

Common types used below:

```ts
interface Position { line: number; character: number }          // 0-based both
interface Range { start: Position; end: Position }
interface TextDocumentIdentifier { uri: string }
interface VersionedTextDocumentIdentifier extends TextDocumentIdentifier { version: number }
interface TextEdit { range: Range; newText: string }
```

### 10.1 `initialize` → `InitializeResult`

```js
// C→S  (id: 0; must be the first request)
{ jsonrpc: "2.0", id: 0, method: "initialize", params: {
  processId: null,
  rootUri: null,                       // single virtual doc: no workspace root
  capabilities: {
    textDocument: {
      completion: { completionItem: {
        snippetSupport: true,
        resolveSupport: { properties: ["detail", "documentation"] },
      } },
      hover: { contentFormat: ["markdown", "plaintext"] },
      publishDiagnostics: { relatedInformation: true, versionSupport: true },
    },
  },
  initializationOptions: {},            // §9
} }
// S→C  { id: 0, result: {
//   capabilities: {
//     completionProvider: { triggerCharacters: [...], resolveProvider: true/false, ... },
//     hoverProvider: true,
//     signatureHelpProvider: { triggerCharacters: ["(", ","] },
//     documentColorProvider: true/false, documentSymbolProvider: …, definitionProvider: …,
//   },
//   serverInfo: { name: "tinymist", version: "0.12.x" },
// } }
// Gate every later feature on these flags. Log serverInfo.version (§0 check).
// C→S  { jsonrpc: "2.0", method: "initialized", params: {} }
```

### 10.2 Document sync

```js
// C→S  didOpen:   { textDocument: { uri, languageId: "typst", version: 1, text } }
// C→S  didChange: { textDocument: { uri, version: N },
//                   contentChanges: [{ text }] }              // full sync
// C→S  didClose:  { textDocument: { uri } }
```
Rules: strictly increasing `version` per URI; never send `didChange` before the
matching `didOpen`; full-sync replaces the whole buffer (no `range` form needed).

### 10.3 `textDocument/completion`

```js
// C→S  (id: N)
{ textDocument: { uri }, position: { line: 3, character: 12 },
  context: { triggerKind: 1 } }        // 1=Invoked (Ctrl+Space/popup), 2=TriggerCharacter, 3=Incomplete
// with trigger char: { triggerKind: 2, triggerCharacter: "(" }
// S→C  { id: N, result: {
//   isIncomplete: false,
//   items: [ {
//     label: "rect", kind: 3,                          // 3=Function (see table)
//     detail: "rect(...)", documentation: "…markdown…",
//     insertText: "rect(${1})", insertTextFormat: 2,  // 1=PlainText, 2=Snippet
//     textEdit: { range, newText },                   // alternative to insertText
//     filterText: "rect", sortText: "…", preselect: false,
//     data: {…}                                      // opaque; echo back to resolve
//   } ] } }
// S→C (no suggestions): { id: N, result: { isIncomplete: false, items: [] } }
// — empty result is NORMAL. It is not an error.
```
`CompletionItemKind` values you will actually see: `1 Text, 2 Method, 3 Function,
4 Constructor, 5 Field, 6 Variable, 7 Class, 8 Interface, 9 Module, 10 Property,
11 Unit, 12 Value, 13 Enum, 14 Keyword, 15 Snippet, 17 File, 21 Constant`. Map to
our popup kinds (`fn/fld/var/kw/sym/str/img/pkg/lbl`) in one function.

### 10.4 `completionItem/resolve`

```js
// C→S  (id: N+1)  params = the item verbatim (including .data)
// S→C  { id, result: { …item, detail: "full signature", documentation: { kind: "markdown", value: "…" } } }
```
Call only when the user highlights/selects an item AND `resolveProvider` is true.
Never call per keystroke.

### 10.5 `textDocument/hover`

```js
// C→S  { textDocument: { uri }, position }
// S→C  { id, result: null }                             // no hover — normal
// S→C  { id, result: { contents: { kind: "markdown", value: "…docs…" },
//                      range: { start, end } } }        // range optional
// contents may also be a plain string or an array of the above.
```
Render `value` as markdown in our tooltip. Upstream post-processes trusted HTML
and `data:image/svg+xml;base64` payloads (`lsp.ts` hover middleware) — reuse that
pattern if hover images break layout.

### 10.6 `textDocument/signatureHelp`

```js
// C→S  { textDocument: { uri }, position,
//        context: { triggerKind: 1, isRetrigger: false } }
// S→C  { id, result: { signatures: [{
//   label: "rect(width, height, fill, …)",
//   parameters: [{ label: "width" }, { label: [start, end] }],
//   documentation: "…" }],
//   activeSignature: 0, activeParameter: 2 } }
```
Call when `detectContext` reports param-name/param-value context (after `(` or `,`
inside a call). Render as a one-line hint above the popup — this is what replaces
our hardcoded `functionParams` tables.

### 10.7 `textDocument/documentColor` + `colorPresentation`

```js
// C→S  { textDocument: { uri } }
// S→C  { id, result: [ { range, color: { red, green, blue, alpha } } ] }  // 0..1 floats
// C→S  { textDocument: { uri }, color: {...}, range }
// S→C  { id, result: [ { label: 'rgb("#ff4136")', textEdit: { range, newText } } ] }
```
Replaces our swatch heuristics (`highlight.js` color branches + sidebar picker):
paint one swatch per returned range, apply `textEdit` on pick.

### 10.8 Symbols, definitions, references

```js
// C→S  textDocument/documentSymbol { textDocument: { uri } }
// S→C  { id, result: [ { name: "…", kind: 12 /* Function=12 */,
//   range, selectionRange, children: […] } ] }     // nested variant
//   — or flat variant: [ { name, kind, location: { uri, range }, containerName } ]
// C→S  textDocument/definition { textDocument: { uri }, position }
// S→C  { id, result: { uri, range } | [{ uri, range }] | null }
// C→S  textDocument/references { textDocument: { uri }, position,
//        context: { includeDeclaration: true } }
// S→C  { id, result: [ { uri, range } ] }
```
`documentSymbol` drives the sidebar outline; `definition` gives click-through on
`#show`/`#import` targets later.

### 10.9 `textDocument/publishDiagnostics` (S→C notification)

```js
// { method: "textDocument/publishDiagnostics",
//   params: { uri, version, diagnostics: [ {
//     range, severity: 1|2|3|4,   // 1=Error 2=Warning 3=Information 4=Hint
//     code, source: "tinymist", message: "…" } ] } }
```
Empty array = clean. Route into our compiler-badge/debug-drawer path (same shape
as `TypstWasmBridge.diagnostics`). Subscribe via `client.onNotification(...)`.

### 10.10 Server→client requests you must answer

| Method | Params | Respond |
|---|---|---|
| `window/showMessageRequest` | `{ type, message, actions }` | `{ title }` of chosen action or `null` |
| `workspace/configuration` | `{ items: [{ scopeUri, section }] }` | array with one entry per item (skeleton §7) |
| `client/registerCapability` | `{ registrations }` | `null` (we handle everything statically; just ack) |

Unknown method: respond `null` result — never leave a server request hanging.

### 10.11 Error codes (JSON-RPC + LSP)

`-32700` parse, `-32600` invalid request, `-32601` method not found,
`-32602` invalid params, `-32603` internal error, `-32800` request cancelled
(server gave up — safe to retry on next keystroke), `-32801` content modified
(document changed mid-request — re-send with the new version, then render only if
the cursor is still where the request started).

## 11. Typst compiler API (`typst.ts`, global `$typst`)

Loaded in `index.html` from
`https://cdn.jsdelivr.net/npm/@myriaddreamin/typst.ts/dist/esm/contrib/all-in-one-lite.bundle.js`
(`id="typst-wasm-bundle"`). `$typst` is a prebuilt `TypstSnippet` (shared global
compiler + renderer). Two layers:

**Layer A — `TypstSnippet` facade (what our code uses).**

| Method | Call | Returns |
|---|---|---|
| `svg` | `await $typst.svg({ mainContent })` | SVG string of the compiled doc |
| `pdf` | `await $typst.pdf({ mainContent })` | PDF bytes (`Uint8Array`) |
| `canvas` | `await $typst.canvas(container, { mainContent })` | renders into DOM canvas elements |
| `query` | `await $typst.query({ selector, field })` | parsed JSON — document introspection (labels, headings, figures, counters). `selector` is a Typst selector string, `field` optionally plucks one field |
| `getSemanticTokens` | `await $typst.getSemanticTokens({ mainContent })` | LSP-style semantic tokens + `getSemanticTokenLegend()` — real-compiler highlighting data |
| `vector` | internal | intermediate vector artifact (`svg`/`pdf` build on it) |

`{ mainContent }` compiles an inline string as a temp file; `{ mainFilePath }` uses
the registered FS. `setCompilerInitOptions({ getModule })` / `setRendererInitOptions`
point at the `.wasm` URLs (our `EditorConfig.cdn`); must be set before warm-up.
`TypstVFS.syncToTypstWasm($typst)` mirrors workspace files into the compiler FS —
call before every compile/query that touches `#import`/`#image`.

**Layer B — `TypstCompiler` driver (`await $typst.getCompiler()`).**
`compile({ mainFilePath, format, diagnostics })`, `compileHtml(...)`,
`query({ selector, field, mainFilePath, … })`, `getAst(mainFilePath) → string`,
`getSemanticTokenLegend()`, `getSemanticTokens({…})`,
`withIncrementalServer(fn)`, `reset()`, `evictCache(maxAge)`.
Use Layer B for `getAst` (outline/folding without tinymist) and for diagnostics
mode control; routine rendering stays on Layer A.

**Division of labor (normative for this repo).**
tinymist: completion, resolve, hover, signature help, diagnostics, colors,
goto-def/references, document symbols. `$typst`: SVG/PDF render, snippet renders,
`query`, semantic tokens, AST. Overlap (diagnostics, colors) converges on one
source per UI surface — tinymist once the worker is stable, compiler as fallback.
Never run both for the same keystroke without a documented reason.

## 12. How this maps to our files (reference)

- New `src/tinymist/worker.js` — port of §3 (init, bridge, `h()` drain, ready ping).
- New `src/tinymist/client.js` — §7 skeleton + §8.1 converters + §8.2 sync manager.
- `src/completion.js` — `bootstrapFromWasm` spawns the worker (replacing socket
  probing); `detectContext` unchanged (it already yields trigger char + prefix);
  merge order per popup: LSP items → scope vars/fns → Universe/VFS/labels → cached
  codex/docs; async arrivals re-render through existing `onAsyncUpdate`.
- `src/main.js` — init order: worker boot (lazy) → `TypstWasmBridge.init` →
  `bootstrapFromWasm`; feature flags read from `InitializeResult.capabilities`.
- `src/vfs.js` — later: per-file mirror source for package/image resolution.
- `vite.config.js` — `?url` wasm asset + worker constructor + `define.global`.
- Deleted on cutover: socket probing, `_primeLabelCache`, hardcoded param tables.

## 13. Troubleshooting matrix

| Symptom | Likely cause | Check |
|---|---|---|
| `serverWorkerReady` never arrives | wasm path wrong / `initSync` threw | worker console; network panel for the `.wasm` fetch; `version()` log line |
| `initialize` returns `{code,…}` | bad `initializationOptions` shape | send `{}` first, re-add keys one by one |
| completions always empty | `didChange` not reaching server / wrong URI | log versions each sync; confirm `didOpen` precedes first completion |
| completions off-by-N on non-ASCII | `character` unit mismatch (§8.1) | CJK/emoji test doc |
| `content modified` (-32801) loops | re-requesting without version check | only render if cursor offset unchanged since request |
| package/image items missing | files not mirrored to worker VFS | expected until mirroring phase; use Universe/VFS providers meanwhile |
| huge initial download | full server wasm tens of MB | lazy-load on first trigger; record bytes in comment |
| version skew weirdness | tinymist/typst.ts on different Typst minors | compare `version()` vs compiler version at boot |

## 14. Glossary + where everything lives (tinymist repo paths)

- `TinymistLanguageServer` — `crates/tinymist/src/web.rs`.
- Transport (`JsTransportSender`, `LspClientRoot`, `LsDriver`) — `crates/sync-lsp/src/` (`server.rs`, `server/` dir, `transport.rs`).
- Completion semantics — `crates/tinymist-query/src/completion.rs`.
- Web worker + client — `editors/vscode/src/web/server.ts`, `src/lsp.web.ts`, `src/extension.web.ts`.
- Bundling — `editors/vscode/esbuild.web-server.mjs`, `esbuild.web.mjs`.
- Config schema — `editors/vscode/src/config.ts`, full key list in `editors/vscode/package.json` → `contributes.configuration.properties`.
- Crate wiring/features — `crates/tinymist/Cargo.toml` (`web`, `system` features).
- Rust API docs (needs internet once) — `https://myriad-dreamin.github.io/tinymist/rs/…`.
- Response/request forestry — §7 client skeleton, §8 lifecycle, §10 catalog.
- Click mapping rules — §15. Completion policy — §16 (sortText vs filterText).
- Editor options — §17 (`monaco-languageclient` worker precedent:
  `packages/examples/src/clangd/`, `src/langium/*/.../worker/`).
- Incremental compile — §18 (`IncrementalServer`, `withIncrementalServer`,
  `evictCache`, `CompileOptions` in `packages/typst.ts/src/compiler.mts`).
- Diagnostics parsing + errors panel — §19 (`DiagnosticMessage`, range grammar).
- Pagination sources + zoom/print — §20, §21.
- npm placeholder (NOT the server) — `tinymist-web` on jsDelivr/npm, `pkg/tinymist_core.*` only.

## 15. Click-to-source coordinates (why clicks land wrong)

Prompt-4 reports: clicks off after scroll, clicks inside rendered SVG pills never
correct, clicks inside an expanded function render land wrong or trap the cursor,
long-scroll-up then click misplaces. All four are the same bug class: mixing
coordinate spaces. Reference rules (plain DOM, no library needed):

- `getBoundingClientRect()` returns **viewport** coordinates (scroll already
  applied, CSS transforms already applied — a `transform: scale(s)` element
  reports its *scaled* rect). `clientX/clientY` from mouse events are also
  viewport coordinates. Comparing them directly is correct **only if** both were
  measured in the same frame (no scroll/zoom/re-render between).
- Document/model coordinates need `rect.left - containerRect.left` style
  subtraction, divided by the active scale: `x_model = (clientX - pageRect.left) / scale`.
  Forgetting `/ scale` reproduces "correct target, wrong spot" exactly — the
  offset is right in screen space but wrong in source space, and the error grows
  with distance from the origin (matches "scroll up a long ways" symptom).
- SVG children: our rendered SVGs set `pointer-events: none` on inner nodes
  (see stylesheet), so the event target is the pill container, never the glyph.
  Any code that reads `e.target` expecting the inner span gets the container —
  always resolve via `e.target.closest("[data-seg-start]")` and map
  proportionally inside `[segStart, segEnd]` (our
  `mapClickInsidePillToSource`: hit-test first clamped to the pill, rect-fraction
  fallback). Never trust `document.caretRangeFromPoint` inside an SVG pill —
  it returns positions in the SVG DOM, which has no source mapping.
- Expanded vs collapsed renders are **different DOM subtrees** (live preview +
  code box vs single pill). A click handler written for one subtree silently
  mis-maps in the other. Every click path must branch on which subtree is
  mounted (e.g. `.typ-wasm-live-preview[data-preview-start]` present or not)
  before mapping.
- Scroll-then-click staleness: any cached rects/indices (`rebuildIndex`,
  `visualLines`) must be rebuilt after scroll, zoom, or re-render — or mapping
  must read fresh rects per event. Cache rects per frame at most.
- Double-click-then-drag uses the *expanded* layout's coordinates; if the first
  click expanded a pill, the DOM shifted under the cursor. Resolve the second
  click against the stored offset from the first (`_lastExpandedPillClick`-style
  time/distance gate), not a fresh hit-test.

## 16. Completion UX policy (locals-first, end-of-token gating)

Prompt-4 reports: no variable suggestions, wrong ordering, contextually wrong
suggestions, popup on mid-token clicks, param lists filtered when they should
show all (`shape: |` should list everything; `style: "ita|"` should filter to
`italic`). Policy that fixes all five — implementable client-side, no server
change needed:

1. **End-of-token gate.** Only auto-popup when the cursor is at the end of an
   identifier/string/parameter slot. If the character after the cursor is a word
   character (or closing quote/bracket of the current token), suppress the popup
   entirely — the user clicked *into* something, they are not typing. Explicit
   invocation (Ctrl+Space) bypasses the gate.
2. **Empty-prefix shows all, typed-prefix filters.** Distinguish
   `query === ""` (just opened a slot: `#rect(|`, `shape: |`, `style: "|"` →
   return the full candidate list, capped) from `query !== ""` (`"ita|` →
   prefix-filter). The current bug is applying the filter branch to both.
3. **Ordering: locals first, always.** Merge order per popup:
   document scope vars → document scope fns → LSP items →
   Universe/VFS/labels → cached codex/docs. Within LSP items, honor server
   `sortText` (ordering) separately from `filterText` (matching) — LSP 3.17
   semantics: `filterText` is what the prefix matches against, `sortText`
   (default: `label`) is what sorts. Never sort by `label` when `sortText`
   is present.
4. **Variables need no server.** Scope vars come from our own transpiler
   (`scope.vars`), not tinymist — if they are missing from the popup the bug is
   in `pushScoped`/scope threading, not the LSP. Test with server disabled.
5. **Param values are closed sets.** After `param:` inside a call, candidates
   come from the docs index / signature help (`§10.6`), not from free completion.
   Empty query → full value list for that param; typed query → filter.
6. **`isIncomplete: true`** means "keep asking as the user types" — re-request
   on each keystroke while the popup is open; `false` means the list is final
   for this prefix and can be filtered client-side without round-trips.

## 17. Real code-editor options (prompt-4: "proper code editor, same theming")

Two embeddable editors with first-class LSP support. Monaco is the proven path
(it *is* VS Code's editor); CodeMirror 6 is lighter but needs more hand-rolled
LSP glue. Both are MIT-licensed (Monaco: MIT; `monaco-languageclient`: MIT).

### 17.1 Recommended: Monaco + `monaco-languageclient` against our worker

Packages: `monaco-editor`, `monaco-languageclient` (observed `11.0.3`, aligned
with `monaco-editor 0.57.0`, `@codingame/monaco-vscode-editor-api 37.6.0` —
re-check the compatibility table at `docs/versions-and-history.md` in the
`TypeFox/monaco-languageclient` clone before pinning; the three must move
together). Transports: `vscode-ws-jsonrpc` (WebSocket) for server processes, or
worker-direct — the direct precedent is `packages/examples/src/clangd/`
(clangd compiled to WASM running in a browser worker) and
`packages/examples/src/langium/*/.../worker/*-server.ts` (Langium servers in
workers, client over `vscode-languageserver-protocol/browser`).

Wiring shape (mirrors our §7 client, swapping the transport):

```ts
import * as monaco from "monaco-editor";
import { MonacoLanguageClient } from "monaco-languageclient";
// transport: wrap our tinymist worker postMessage in a VS Code-style
// MessageReader/Writer pair (same BrowserMessageReader/Writer classes the
// tinymist worker already speaks — §3), then:
const client = new MonacoLanguageClient({
  name: "tinymist", clientOptions: { documentSelector: ["typst"], ... },
  connectionProvider: { get: async () => ({ reader, writer }) },
});
await client.start();
const model = monaco.editor.createModel(text, "typst", monaco.Uri.parse("untitled:/main.typ"));
monaco.editor.create(domNode, { model, theme: "typst-wysiwyg", ... });
```

Notes: `MonacoLanguageClient` manages `initialize`→`initialized`→sync for every
open model itself (replaces our §8.2 manager for editor-hosted buffers).
`documentSelector: ["typst"]` routes only Typst models. Our WYSIWYG surface keeps
the custom renderer; Monaco hosts *source mode* and, later, focused code-chip
editing — two models max, not one per chip (a model per chip multiplies workers
and sync traffic).

### 17.2 Theming (exact same look)

```ts
monaco.editor.defineTheme("typst-wysiwyg", {
  base: "vs", inherit: true,
  rules: [
    { token: "comment", foreground: "64748b", fontStyle: "italic" },
    { token: "keyword", foreground: "1d4ed8" },
    // …mirror --bg-page/--text-main/--chip-font-size from styles.css…
  ],
  colors: {
    "editor.background": "#ffffff", "editor.foreground": "#191919",
    "editor.lineHighlightBackground": "#f1f1ef",
  },
});
```
Read the concrete hex values from `src/styles.css` `:root` at integration time;
font family/size should follow `--font-mono`/`--chip-font-size` so chips and
source mode are visually identical.

### 17.3 Alternative: CodeMirror 6

Lighter bundle, no VS Code API surface, but no turnkey LSP client: wire our §7
`request("textDocument/completion")` into a custom `completionSource`, plus
hover/signature handlers by hand. Choose only if Monaco's weight (several MB
with workers) is unacceptable — the LSP protocol work is identical either way.
[UNVERIFIED: no upstream tinymist+CodeMirror example exists; effort is ours.]

### 17.4 What "proper LSP support" actually buys per prompt-4 item

Mid-token suppression, empty-prefix lists, sort/filter separation (§16),
signature help while typing params, hover docs, rename/goto-def later — all
fall out of the protocol once the editor owns the buffer. The WYSIWYG click
mapping (§15) stays custom regardless of editor choice.

## 18. Fast compile: incremental server + cheap paths

Prompt-4 asks for a "fast compile mode" and incremental rendering. It exists in
`typst.ts` — `IncrementalServer` (`packages/typst.ts/src/compiler.mts`):

```ts
class IncrementalServer {
  reset(): void;                              // back to initial state
  current(): Uint8Array | undefined;          // last artifact without recompiling
  setAttachDebugInfo(enable: boolean): void;
}
// Driver: TypstCompilerDriver.withIncrementalServer(
//   async (s: IncrementalServer) => T): Promise<T>
// Compile against it:
type IncrementalCompileOptions = SnapshotOptions & DiagOpts & {
  format?: "vector";                         // only vector; no direct PDF
  incrementalServer: IncrementalServer;
};
// Housekeeping on the same driver:
//   reset(): Promise<void>                   // drop cached state (file switch)
//   evictCache(maxAge: number): Promise<void> // bound memory on long sessions
```
Rules: one server per document (never share across files); `reset()` on file
switch; `format: "vector"` only (export PDF via a separate full `pdf()` call —
which is also the correct print path, §21). `setAttachDebugInfo(true)` while
profiling, off in production. Beyond the server: skip work before compiling —
`diagnostics: "none"` for pure preview renders, debounce already in place, and
per-snippet renders stay cached by `slotKey` (already done in `wasm-bridge.js`).
Measure first: record full-compile ms vs incremental ms on a paste-sized doc
before restructuring render.

## 19. Diagnostics, deep reference (errors panel + click-to-error)

Prompt-4: hover shows unfriendly text, click should jump, sidebar needs a real
errors panel. Two diagnostic shapes exist — do not mix them:

**A. typst.ts `full` (what our compiler produces).**
`DiagnosticMessage = { package, path, severity, range, message }`:
`package` empty ⇒ `path` is workspace-relative; `severity` is a string
(`"error"`/`"warning"`/…); `range` grammar (note: line is **0-based**, character
is **1-based**): range form `"startLine:startCharacter-endLine:endCharacter"`,
point form `"line:character"`, empty string = no location. `unix` format is the
same data as one line:
`cetz:0.2.0@lib.typ:2:9-3:15: error: unexpected type in '+' application`
(`main.typ:2:9-3:15: error: …` without package). Parsing recipe for
click-to-error: split on the last `": "` → message; parse leading
`path:range: severity`; convert with `offset = positionToOffset(src, {line,
character: character - 1})` (§8.1, mind the 1-based character).
Friendly hover = `message` alone; the `path:range: severity` prefix is what
currently leaks into the tooltip ("source diagnostic to string object").
`trace` variant (`full` + traces) is for the debug drawer only.

**B. LSP `publishDiagnostics` (what tinymist sends).** Shape already in §10.9:
`{uri, version, diagnostics: [{range: {start,end}, severity: 1-4, code,
source, message}]}`. Only render diagnostics whose `version` matches the
current buffer; drop stale ones.

Errors panel data model (one row per diagnostic): `{ file, line, character,
severity, message, offset }` — `offset` computed once at insertion via the
recipe above. Click row → set cursor to `offset`, scroll, focus input. Panel
lives in the sidebar next to outline/thumbs; badge count = `diagnostics.length`.

## 20. Pagination reference (auto page breaks)

Prompt-4: pasted overflow never shows a page break though the outline shows N
pages. Three distinct page-boundary sources exist — the bug is using the wrong
one:

1. **Explicit breaks** — `/#pagebreak\(\s*\)/g` over source → `pageStartOffsets`
   (already implemented). Exact and cheap. Covers authored breaks only.
2. **Rendered DOM measurement** — `injectAutoPageBreakMarkers` accumulates
   child `offsetHeight` vs usable page height. Approximate by construction:
   breaks if children reflow (zoom changes `offsetHeight`), if fonts load late,
   or if a single child is taller than a page. Never use for jumping or counts.
3. **Compiler page geometry** — the full-doc SVG root carries the truth:
   root `viewBox="0 0 W H"` plus one `<g class="typst-page">` per page, each
   with `transform="translate(x, y)"` and `data-page-width/height` when present
   (see `extractPagesFromFullSvg` in `wasm-bridge.js`, which already parses all
   three). Page count and per-page aspect always come from here, never from (2).

Source-mapping auto breaks (page N starts at which offset?) has no exact
compiler API in the snippet facade. Options in order of exactness: (a) binary
search with `query`: render progressively longer prefixes and watch `pageCount`
change — O(log n) compiles, expensive but exact; (b) `query` text/heading
positions if the selector set exposes them in this Typst version [UNVERIFIED —
spike `query({selector, field})` variants against the bundled compiler];
(c) keep DOM-measured markers for *display only* and explicit offsets for
jumping. Do not block the worker cutover on this; fix counts/geometry first.

## 21. Zoom, centering, print (layout without reflow)

- **Resize must not reflow: scale, don't resize.** `transform: scale(s)` with
  `transform-origin: top left` changes pixels, not layout — child `offsetHeight`
  and typst geometry stay constant, so §15 mapping and §20 markers survive zoom.
  Reflow happens only if zoom changes layout inputs (page `widthPx`, font
  sizes, padding). Keep one layout pass at scale 1; zoom purely via transform.
  Center with a flex/grid wrapper around the scaled stage, not by recomputing
  margins from zoom.
- **Print the real PDF.** `await $typst.pdf({ mainContent })` (Layer A, §11) →
  `Blob` → `URL.createObjectURL` → print iframe/new tab. Never print the SVG
  preview DOM. Revoke the object URL after print (existing
  `urlRevokeDelayMs` pattern).
- **View-debug gating.** Keep the debug drawer mounted, toggle via a
  view menu / shortcut only; the errors panel (§19) is the always-visible
  surface, debug stays behind the gate.

## 22. Unifying CodeMirror LSP: `@codemirror/lsp-client` + Tinymist (supersedes §17.3)

§17.3 ("no turnkey LSP client" for CodeMirror 6) is outdated. There is now an
official client: `@codemirror/lsp-client` (observed 6.3.x, 2025–2026;
`initializationOptions` support landed via PR #8, Sept 2025 — pin `>=6.3`).
Reference: README + `LSPClientConfig` in the package (`Transport`,
`LSPClient`, `languageServerExtensions()`), docs under `codemirror.net/docs/ref/#lsp-client`.

```ts
import { Transport, LSPClient, languageServerExtensions } from "@codemirror/lsp-client";
// Transport is the only seam: string messages in/out. Everything else
// (initialize→initialized→sync, completion/hover/signature/diagnostics
// plumbing inside CodeMirror) is owned by the client.
const client = new LSPClient({ extensions: languageServerExtensions() }).connect(transport);
// One plugin per editor, keyed by document URI:
client.plugin("file:///main.typ");
```

### 22.1 WorkerTransport adapter (the only new transport code)

Our server already speaks JSON-RPC 3.17 over `postMessage`
(`src/tinymist/worker.js`: client→server requests with `id` / notifications
without; server→client requests incl. `workspace/configuration`,
`window/showMessageRequest`, `client/registerCapability`; lifecycle
`serverWorkerReady` / `serverWorkerError`). The adapter is ~30 lines:
`send` = `JSON.stringify` + `worker.postMessage`; `subscribe`/`unsubscribe` =
fan-out for inbound strings; inbound `serverWorkerError` → surface as
disconnect; server→client requests get answered (`workspace/configuration`
returns our tinymist config from §9, `showMessageRequest` logs + `null`,
`registerCapability` acks `null`). Reuse the existing Worker instance
lifecycle (`readyTimeoutMs`, `requestTimeoutMs`, version-skew warn in
`bootstrapFromWasm`, `footerLspInfo`): do not spawn a second worker.
`initialize` params stay as today: `processId: null`, `rootUri: "file:///"`,
per-file URIs from `fileUriFor` (`file:///...` + `encodeURI`), capabilities =
completion (`snippetSupport`, `resolveSupport`) + hover + signatureHelp +
`definition: {linkSupport: false}` + colorProvider + documentSymbol +
publishDiagnostics (`relatedInformation`, `versionSupport`).

### 22.2 The slice-offset problem (design decision, not an implementation detail)

`client.plugin(uri)` assumes one editor = one full document with file-global
LSP positions. Our inline CM blocks violate that: each hosts a **slice**
(`src/code-editor.js` `getBlockStart()`), so stock `serverCompletion`
token ranges and `setDiagnostics` ranges misalign by the slice offset.
Two options, pick one and state it: (a) inline editors hold full-file docs
with a constrained viewport (bigger change, exact positions for free); or
(b) keep slices + a documented offset-mapping wrapper around the client's
completion/diagnostic application. No silent misaligned ranges. Multi-file
stays as today: one shared `LSPClient`, one plugin per editor/URI,
`didOpen`/`didChange` per `file://` URI (`syncAllWorkspaceFiles`).
Source mode (full file) needs no mapping and migrates first.

### 22.3 What stays custom (Typst layer above the client)

The client replaces RPC + popup/hover/signature/diagnostics plumbing only.
Keep verbatim: `detectContext` trigger rules (end-of-token gate, `param-value`
/ `quote-param` / `label-ref` / `quote-image` / `quote-import`, mid-token and
`math-quoted` suppression, §16), `parseSnippetText` (`$…$` placeholders →
`cursorBack`), `MARKUP_PRIORITY` + locals-first ordering, Universe/VFS
fallbacks (`quote-import`, `quote-image`), `completionItem/resolve` caching
(resolve active item only), `isIncomplete` re-request semantics, and the
version-gated `publishDiagnostics` merge (`wasm-bridge.js`
`setLspDiagnostics`/`getAllDiagnostics`; WYSIWYG Errors panel/badge/footer
stay the consumers). The WYSIWYG surface keeps its own click mapping (§15)
and stays out of this migration — LSP offsets don't map to DOM runs.

### 22.4 Single-popup work order (code blocks only)

1. Add dependency + `src/tinymist/lsp-transport.js` (§22.1); share the live
   worker, assert `TinymistLanguageServer.version()` minor match (§0).
2. In `createTypstCodeEditor`: replace `completionSource` /
   `resolveCompletionItem` / `hoverTooltip` / `signatureTooltipField` /
   `setDiagnostics` wiring with client equivalents; keep §22.3 ranking /
   fallbacks as a layer above `serverCompletion` or a wrapped source.
3. Delete the replaced custom code and the sync `getCompletions` /
   `triggerManualCompletion` / `onAsyncUpdate` repaint loop once no caller
   remains; no dead exports. [UNVERIFIED: exact `languageServerExtensions()`
   facet names for snippet-render and diagnostic-gutter styling — confirm
   against the installed package's `dist` at integration time.]
4. Verify: `npm run build`; source mode + one inline block each show exactly
   one popup, docs resolve once, hover/signature fire once, diagnostics land
   in gutters + Errors pane with correct offsets. Report unimplemented
   capabilities (`definition`/`documentColor`/`documentSymbol` UI) as
   unimplemented, not half-wired.