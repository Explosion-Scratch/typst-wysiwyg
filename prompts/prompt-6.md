I want you to properly break pages wherever Typst actually natively breaks pages. This means, if I type many paragraphs of lorem ipsum, you should break the page at exactly the same spot as Typst would. Additionally, I want text rendering (kerning, font size, weight, font itself, ligatures) to be exactly typst - See if you can actually render _with_ typst spans of text (keeping performance). I want each line of text to wrap at exactly where Typst would wrap it, and I want to see page breaks wherever Typst itself woudl auto break the page, even when there's not an explicit page break.

I also want you to make the LSP integration better, for instance if I start typing "#ali" it should suggest "#align" and when I add parentheses it should suggest right, center, left, top, bottom. I also want you to improve syntax highlighting, e.g. underline + bold for headers for instance, and color functions differently (with blue?). Look at docs for tinymist to do this - and figure out how to have really good rich LSP integration, akin to what VSCode would use. Currently the LSP integration is far worse than what we'd see in VSCode for instance, less suggestions, at worse, times, sorted wrong, less rich.

1. completionItem/resolve never fires — biggest gap

@codemirror/lsp-client@6.3.1 contains zero calls to completionItem/resolve
(verified: no such string in dist/index.js). VSCode resolves the selected
item, which is where tinymist puts documentation (the markdown docs
panel), additionalTextEdits (auto-import insertion), and often the full
detail string. Your transport even built the other half —
lsp-transport.js:465 short-circuits resolve for local __synthetic items —
but server items with only label + data never get enriched. completion.js
maps option.info solely from inline item.documentation, so the docs panel
is empty for exactly the items where the server defers docs to resolve.

2.  Prefix filtering + re-sorting vs VSCode fuzzy

Two compounding changes between server response and popup:

- lsp-client sets validFor: prefixRegexp(items) — CodeMirror hides
  anything that doesn't prefix-match, on label = filterText || label.
  VSCode fuzzy-matches. Mid-token typing silently drops good items.
- Your _enrichCmLspCompletion (completion.js:604+) overwrites every item's
  sortText with 0_/1_/2_ locals-first prefixes (the prompt-4 policy from
  tinymist+typst.md §16 — deliberate, but it discards the server's
  ranking), then injects synthetic locals/universe items that can shadow
  server labels.

3.  Config surface is thinner than VSCode's

TINYMIST_CONFIG (client.js:3) sets 6 keys. Your vendored tinymist_bg.wasm
reads more — extracted from the binary: postfix, postfixUfcs,
postfixUfcsLeft, postfixUfcsRight, postfixSnippets, plus formatterMode,
exportPdf, compileStatus, semanticTokens. VSCode's extension ships default
values for all of these via its configuration schema; unset keys fall back
to server defaults, which can disable whole completion families
(postfix/UFCS). Related: your workspace/configuration handler
(lsp-transport.js:224) returns the whole config object for any unknown
section, where VSCode returns the requested subsection — behavior differs
if the server ever asks for a nested section.

4.  Version skew (free to check, often the whole story)

The transport only console.warns on tinymist-minor vs compiler-minor skew
(lsp-transport.js:377). Older tinymist = older typst-ide = worse
completions, full stop — and VSCode auto-updates while your vendored wasm
is pinned. Check the footer/console: getServerInfo() + getWorkerVersion()
vs the marketplace tinymist version and your typst.ts Typst minor.

Secondary: display + workspace gaps

- Kind mapping (dist/index.js kindToType) has no entries for several
  CompletionItemKinds (15, 17–19, 23, 24) — those render untyped.
- rootUri: 'file:///' with no workspace folders: path completions (#import
  "…", #image("…")) and cross-file labels only see what
  syncAllWorkspaceFiles pushed from TypstVFS. A desktop VSCode workspace
  resolves more.
- Your local detectContext computes precise triggerCharacter/token ranges,
  but the outbound request path ignores them — lsp-client builds context
  itself (triggerKind: Invoked for identifier typing, TriggerCharacter
  only for the single just-typed char if advertised). Harmless per spec,
  but the local analysis is dead precision.
