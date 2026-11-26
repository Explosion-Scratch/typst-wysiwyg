# Page breaks: how Typst and Tinymist expose automatic page-break positions

> Research report only. No implementation decisions are made in this file.
> It records every known API surface that can answer "on which page is
> this source offset?" / "where do automatic page breaks fall?", with
> signatures, return shapes, and the background needed to interpret them.
>
> Related: `lsp.md` (typstudio's native IDE calls, incl. `jump_from_cursor`),
> `tinymist+typst.md` §§11, 18–20, 22 (compiler API, pagination notes,
> CodeMirror LSP wiring already in this repo).

---

## 0. Background: why automatic breaks are never directly observable

Typst evaluates content and lays it out into pages in one compile.
Only **explicit** breaks exist in source (`#pagebreak()` and friends).
**Automatic** breaks are an emergent property of layout: a paragraph,
heading, figure, or table that does not fit in the remaining page
height is fragmented or pushed, and the break point depends on fonts,
spacing, page size, show rules, and keep-together constraints. There is
no "page break node" in the AST for an automatic break, and no Typst
function returns "the list of automatic breaks".

Every mechanism below therefore works indirectly:

- **Probe + query**: plant invisible markers in the document, compile,
  ask each marker which page it landed on, infer breaks from page
  transitions. (This is what `src/wasm-bridge.js
  detectNaturalPageBreaks` already does; §1.)
- **Locate existing content**: ask Typst where *real* elements
  (headings, figures, labels, explicit `pagebreak`s) landed via
  `query()` + `.location()`. (§2.)
- **Cursor mapping**: ask for the page/point of one specific span
  (`typst-ide`, rendered-frame glyph data). (§§3–4.)
- **Language-server data**: outline/symbols/diagnostics — useful
  neighbours, but page-free. (§5.)

Two vocabulary notes used throughout:

- `here()` is a *contextual* function: inside `context` (or `locate` /
  `measure` / `query` field expressions) it yields the location of the
  content being laid out — `.page()` (a page-number counter value),
  `.position()` (an `alignment`-relative `point`), `.page-numbering()`.
  Outside layout context it is an error, which is why probes wrap it in
  `#context …`.
- A page "number" in introspection is a **counter value**
  (`counter(page)`), not a physical index. With `page-numbering` resets
  (front matter roman numerals, `#set page(numbering: …)` restarts) the
  counter can repeat or skip. Mechanisms that need *physical* pages must
  count distinct counter values in document order or use artifact page
  indices instead.

---

## 1. Mechanism A — metadata probes + `here().page()` + `compiler.query`

### 1.1 The Typst language pieces

| Piece | Reference | Role in probing |
|---|---|---|
| `metadata(value)` | `docs.typst.app/reference/introspection/metadata` | Attaches an invisible, queryable value to the document at the probe point. Takes any Typst value — typically a dictionary holding the source offset and anything else needed to map the answer back. |
| Labels `<name>` | `docs.typst.app/reference/foundations/label`, `docs.typst.app/tutorial/writing-in-typst/#labels` | `<__pb>` attached to the metadata makes it addressable: `query(<__pb>)` returns all probes in document order. Labels on duplicated content match every instance; probes are unique per insertion point so each result maps 1:1 to an offset. |
| `query(selector, location?)` | `docs.typst.app/reference/introspection/query` | Returns `array` of the located elements (here: the `metadata` values), each carrying `.location()` → `{ page, position }`. With `field: "value"` (see §1.2) only the payload is returned. |
| `here()` | `docs.typst.app/reference/introspection/here` | `.page()` → page counter at the probe; `.position()` → `point` with `.x.pt()`, `.y.pt()`. Must appear under `context` — hence the probe form `#context metadata((o: OFF, p: here().page(), x: …, y: …)) <__pb>`. |
| `counter(page)` | `docs.typst.app/reference/introspection/counter` | `.at(loc)`, `.get()`, `.display()` — the underlying page counter; needed to interpret `.page()` when numbering restarts. |
| `locate(loc => …)` | `docs.typst.app/reference/introspection/locate` | Older spelling of context-dependent introspection; equivalent expressive power for probes, more verbose. |
| `selector(...)` combinators | `docs.typst.app/reference/foundations/selector` — `selector.or`, `.and`, `.before`, `.after`, element-function selectors (`heading`, `figure`, `pagebreak`, `metadata`) | Alternative probe targeting (§2) and explicit-break queries (§6). |

Probe construction used in this repo (`wasm-bridge.js:1085-1095`):

```typst
#context metadata((o: BYTE_OFFSET, p: here().page(), x: here().position().x.pt(), y: here().position().y.pt())) <__pb>
```

inserted at chosen offsets between slices of the original source. The
`o` field echoes the source offset so results (which arrive in document
order) can be mapped back even if some probes are dropped or reordered.

### 1.2 The `typst.ts` compiler surface (exact)

From `node_modules/@myriaddreamin/typst.ts/dist/esm/compiler.{d.mts,mjs}`
and the `typst-ts-web-compiler` wasm `.d.ts`:

```ts
export interface QueryOptions extends CompileOptionsCommon {
  selector: string;   // e.g. "<__pb>", "pagebreak", "heading", "metadata"
  field?: string;     // e.g. "value" — return only this field of each match
}
query<T>(options: QueryOptions): Promise<T>;
// runtime: JSON.parse(compiler.query(mainFilePath, convertInputs(inputs), selector, field ?? null))
```

WASM binding:

```ts
query(main_file_path: string, inputs: (Array<any>)[] | null | undefined,
      selector: string, field?: string | null): string;  // JSON string
```

Supporting calls used around it:

```ts
addSource(path: string, source: string): void;  // stage the probe document, e.g. "/__pagebreak_probe.typ"
mapShadow(path, content) / unmapShadow(path) / resetShadow();  // overlay sources without touching the VFS
getAst(mainFilePath: string): Promise<string>;
```

Observed result shape for the probe above (from `wasm-bridge.js`
`detectNaturalPageBreaks`, lines 1097–1134): `query` resolves to an
array; each entry is either `{ value: { o, p, x, y } }` or the bare
`{ o, p, x, y }` when `field: "value"` is honored. `p` is the page
counter (numbers start at 1), `o` the echoed offset, `x`/`y` point
positions in pt. **Inference rule, not API**: sort by `o`; whenever `p`
increases past its previous maximum, a page transition occurred between
the previous anchor and this one; the break is attributed to the
current offset unless an explicit break intervenes (§6).

Costs and semantics (background, not decisions):

- A probe document is a **full extra compile** (evaluation + layout of
  a document roughly the size of the original plus one metadata node
  per probe). Metadata nodes are zero-size but each is still laid out.
- Probes can perturb layout if placed where Typst would otherwise join
  content (e.g. between two paragraphs they add no space, but inside a
  paragraph they split it — which is why the local code only plants
  them at word boundaries with balanced `$…$`, `[…]`, `(…)` state
  checked, and skips directives/comments/code-groups).
- `query` compiles the *probe* document, so `mainFilePath` must be the
  probe path and every `#include`/`#import` the source uses must still
  resolve from it (same directory assumptions or rewritten paths).

### 1.3 Probe placement inputs available in this repo

`detectNaturalPageBreaks(rawSource, astNodes)` derives candidate offsets
from the local lenient AST (`transpiler.js` node types): `paragraph`
(start/end, with intra-paragraph word-boundary interpolation every
~32 chars), `heading`/`list-item` (after `markerEnd`), table cells
(`bodyStart`), `func-quoted-block` (`textStart`), while skipping
`empty-line`, `directive`, `comment-line`, `code-group`, `vspace`,
`container-block` (recursed), `pagebreak` (recorded as explicit), and
`pseudocode` blocks (line-item starts). The AST node fields
(`callStart`, `markerEnd`, `textStart`, `bodyStart`, …) are the
placement vocabulary; any alternative placement strategy consumes the
same fields.

---

## 2. Mechanism B — `query()` over real content (no probes)

`query()` works on any selector, so elements already in the document
report their laid-out pages for free (one compile, the normal one):

```typst
#query(<my-label>)          // labelled elements, document order
#query(heading)             // all headings
#query(figure)              // all figures/tables-as-figures
#query(pagebreak)           // EXPLICIT breaks only (§6)
#query(metadata)            // all metadata, incl. probes
#query(selector.or(heading, figure, pagebreak))
```

Each result supports `.location()` → `(page, position)` (a `location`
type; `location().page()` is the counter, `location().position()` the
point). Via `compiler.query` with `field` unset, results serialize with
their locations, giving an **offset→page sparse map at exactly the
positions of interesting elements** — headings, figures, labelled
blocks — without planting anything. Resolution is coarse (one sample
per element) but costs nothing beyond the compile already performed.

`measure()` (`docs.typst.app/reference/layout/measure`) is the sibling
primitive: it lays out content in a style context and returns its size.
It answers "would this fit?" rather than "where did it break", and is
listed here because any *predictive* (non-probe) pagination estimate
would be built on it.

---

## 3. Mechanism C — `typst-ide::jump_from_cursor` (native reference)

Typstudio's backend (`lsp.md` §1.5) answers "which page is offset X on"
against an already-compiled document, with no probe compile:

```rust
// 1. exact tier: scan every page frame for a glyph whose span matches
find_precise_position(&page.frame, target_span, target_offset) -> Option<Point>
//    walks FrameItem::Text glyphs (span.0 == span, span.1 >= offset),
//    recursing into FrameItem::Group with transforms; first page that hits wins.
// 2. fallback tier:
typst_ide::jump_from_cursor(document: &PagedDocument, source: &Source, cursor: usize /*bytes*/)
  -> Vec<{ page: NonZeroUsize /*1-based*/, point: Point }>
```

Inputs: the cached `PagedDocument` from the last successful compile +
the `World` (for `slot_update` + `Source` + `LinkedNode::leaf_at` to get
the span). Output: physical page index (`page.get() - 1`) and the point
in pt. The browser has no `typst-ide`, but the *contract* is the useful
part: **page attribution from (compiled artifact × source offset)** is a
solved mapping, and §§1–2 + 4 are the browser-side ways to compute it.

The mirror call `typst_ide::jump_from_click(world, doc, frame, click)`
(`lsp.md` §1.4) plus the custom `FrameItem` hit-test is the reference
for click→source; it operates on the same span-annotated frames.

---

## 4. Mechanism D — frame / glyph spans in the rendered artifact

Every glyph Typst lays out carries the `Span` of the source syntax node
that produced it (`typst::syntax::Span`, visible in the SVG the renderer
emits as stable element ids — `data-tid` in typstudio's
`typst-patch.ts`, `data-reuse-from`/page groups `g.typst-page` in this
repo's renderer output). Consequences:

- A page's SVG group contains exactly the spans laid out on that page.
  Collecting spans per page group yields a **page→spans map with no
  extra compile**, at glyph granularity. (This is what typstudio's
  `find_precise_position`/`find_precise_jump` walk natively.)
- Span → source offset needs `source.find(span)` (native) or the
  id→offset bookkeeping the renderer already exposes; span ids survive
  across compiles for unchanged content (the basis of both SVG-patching
  implementations).
- Limitation: spans identify *which* source produced a glyph, not
  "a break happened here" — the break is inferred as the boundary
  between the last span of page N and the first span of page N+1, same
  transition logic as §1.2 but sourced from the artifact instead of
  probes.

---

## 5. Mechanism E — what Tinymist (LSP) can and cannot say

Verified by extracting method strings from the vendored
`src/tinymist/tinymist_bg.wasm` (see `lsp.md` §2.1):

- Available and page-adjacent: `textDocument/documentSymbol`
  (outline: headings/figures as `DocumentSymbol[]` — structure, **no
  page numbers**), `textDocument/publishDiagnostics` (source ranges,
  no pages), `workspace/symbol`, `textDocument/definition` /
  `references` / `hover` (source↔source, no pages).
- `tinymist/compileStatus` notification exists (compile lifecycle, not
  positions).
- **Nothing in the LSP surface reports page numbers, page counts, or
  break positions.** LSP is source-oriented by design; pages only exist
  in compiled artifacts and introspection results.
- Scroll/cursor sync with rendered pages lives in
  `tinymist-preview` (a separate crate driving a WebSocket preview
  server: `preview/scroll`, cursor-position messages). It is **not part
  of the `TinymistLanguageServer` web build** vendored here
  (`tinymist+typst.md` §§1–5 define that build's entire surface), so it
  is not callable from this repo's worker without adding a new WASM
  component and transport.

---

## 6. Explicit vs automatic breaks (disambiguation reference)

Only explicit breaks are queryable *as breaks*:

| Construct | Effect | Queryable? |
|---|---|---|
| `#pagebreak()` | unconditional break | `query(pagebreak)` matches it; `.location().page()` = the new page |
| `#pagebreak(weak: true)` | break only if not already at top of page | same, but may coincide with a natural top-of-page (indistinguishable in output) |
| `#pagebreak(to: "odd" / "even")` | break to odd/even page, possibly inserting a blank | same; blank pages appear as counter skips |
| `#colbreak()` | column break (multi-column layouts) | `query(colbreak)`; not a page break |
| `block(breakable: false)` / `figure` / `table` / `heading` keep rules | content pushed whole to next page | **not** queryable as breaks — they *cause* automatic breaks; only the moved content's `.location()` reveals the outcome |
| Paragraph `widow`/`orphan` costs, `par(leading)`, `block(spacing/above/below)` | shift where natural breaks fall | styling inputs; confirm via probes (§1) |
| `#set page(...)` (size, margins, columns, numbering) | changes all break positions globally | inputs; `here().page-numbering()` exposes numbering |

The local probe code (`wasm-bridge.js:1121-1129`) implements the
standard disambiguation: a page transition is attributed to an explicit
break if an explicit-break offset lies between the previous page start
and the transition offset; otherwise it is recorded as natural. The AST
`pagebreak` node type (`transpiler.js:666-674`, `editor.js:500`) is the
local source of explicit-break offsets.

---

## 7. Mechanism comparison (facts only)

|  | Extra compiles | Granularity | Needs | Distinguishes natural/explicit | Page numbering hazard |
|---|---|---|---|---|---|
| A. metadata probes + `query` | 1 full probe compile | per probe (≈word-level possible) | probe-doc staging, label discipline | via explicit-offset check (§6) | counter repeats on numbering restart — count transitions, don't assume `p` uniqueness |
| B. `query` over real elements | 0 (uses normal compile) | per element (coarse) | labelled/interesting elements in source | explicit `pagebreak` directly queryable | same counter caveat |
| C. `jump_from_cursor` (native ref) | 0 (uses cached doc) | single offset, exact | compiled `PagedDocument` + World | n/a (answers offset→page) | physical index, immune |
| D. artifact glyph spans | 0 (uses rendered SVG) | glyph-level | span→offset bookkeeping | boundary inference, same as A | physical page groups, immune |
| E. Tinymist LSP | 0 | — | — | — | no page data at all |

Background on cost: per the compile-pipeline references
(`tinymist+typst.md` §18; typstudio's watch-channel + `AtomicBool`
cancel in `compiler/service.rs`), any approach that compiles must be
cancellable/supersedeable on keystroke, because results are stale the
moment the buffer changes. Mechanisms C–E never compile and therefore
never go stale independently of the artifact they read.
