Unify CodeMirror LSP to one popup per code block via
@codemirror/lsp-client + Tinymist. No WYSIWYG changes.

Context: src/code-editor.js (createTypstCodeEditor, used by source mode +
inline blocks), src/completion.js (TypstCompletionEngine: detectContext,
PARAM_VALUE_OPTIONS, MARKUP_PRIORITY, snippet parsing, Universe/VFS
fallbacks, publishDiagnostics gating), src/tinymist/worker.js + client.js
(Worker JSON-RPC bridge), src/main.js + src/editor.js (mount points).

Goal: exactly one completion/hover/signature/diagnostics pipeline inside
CodeMirror editors, driven by the live Tinymist worker. Delete the second
path; do not add another popup div.
client.plugin(fileUriFor(activeFile)). Solve the slice-offset problem
explicitly: either full-file docs in inline editors or a documented
offset-mapping wrapper so tokenStart/End and diagnostics ranges stay
file-global. State the choice; no silent misaligned ranges. 3. Replace
completionSource/resolveCompletionItem/hoverTooltip/signatureTooltipField/
setDiagnostics plumbing with the client's equivalents. Keep and reuse:
detectContext trigger rules (end-of-token,
param-value/quote-param/label-ref/image/import), parseSnippetText,
MARKUP_PRIORITY + locals-first ordering, Universe/VFS fallbacks,
completionItem/resolve caching, diagnostics version gating. Delete the
replaced custom code and its imports; no dead exports. 4. Keep syncAllWorkspaceFiles (didOpen/didChange per file:// URI) and the
Errors-panel/badge/footer diagnostic merge in wasm-bridge.js untouched.

I also want you to stop duplicating the LSP functionality. So, for instance, currently it shows two pop-ups for the LSP in code mode and the LSP is really bad in non-code mode. I want you to unify the LSP overall. For instance, when I type hashtag and then author, it does not ever pop up the LSP at all, even though it should be suggesting that variable. I want you to use the native typist LSP as much as possible. Additionally, clicking inside the SVG render places the cursor at the wrong position, as does clicking inside some rendered function. Figure out what's going on here and why it is not working, and ensure that cursor clicking is solid throughout. The header seems to always be cut off, and additionally, the window is grayed out once I open the sidebar. The sidebar should be able to coexist along with the document. I don't know why there is an overlay. There should be no sidebar backdrop.

Remove the fast toggle Also I don't know what the TYPC code block is that shows up on hover it should be properly syntax highlighted and rendered and I want you to use actual tiny mist suggestions and show everything properly it looks really unprofessional right now most importantly is to fix the cursor click implementation and figure out why it is faulty. Think about common and uncommon header buttons as well. For instance, subscript and superscripts aren't very necessary, and clear formatting messes with equations. We should allow Command-Alt 1, 2, 3, etc. to set that as a header at that level. I also don't like the way checked menu items look. They should be much more unified, and the check marks should be aligned properly. Based on the tinymist + typst reference, the prompt, and the context, perform the necessary edits. Output the code that needs to be changed verbatim in code fences then describe where it goes.
