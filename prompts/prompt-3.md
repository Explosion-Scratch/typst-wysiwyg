Use real embedded tinymist for code suggestions, don't
fake it or fetch codex or anything like that.
Additionally, clicking into a custom function sometimes
slows the page to a halt, this happens whenever we move
our cursor into for instance fletcher rendered
section. Also I want you to revise page breaks. Break
pages when:

- Typst compile would normally break them (regular
  typst compile, no WYSIWYG elements)
- Explicit pagebreaks
- Otherwise just grow page size.

Clicking into a custom function shows its tag duplicated, so clicking into #pseudocode-list shows "#pseudocode-list" plus the actual start of that code which overlaps with it, also saying #pseudocode-list. Fix this. Also place color swatches directly before the color, not after, so inside the rgb, e.g. `rgb([swatch] "#color")`. Make it responsive for multiple screen sizes.

Properly use the Typst LSP tinymist and embed it through WASM to give real suggestions. Also the WASM time shows as 143 MS when in reality it should compile in like 5ms. Fix this. Make hhe sidebar take up less room, and when the sidebar is open, move the document accordingly so that it is not obscured as much. I should be able to select via command + select / shift + select pages in teh sidebar, then when multiple selected add an item to the top of the sidebar pos sticky to export those selected pages. Natural page breaks should only happen at the places where typst would naturally cause a page break. Also intermediate line breaks for nstance:

```typst
ABC
DEFG
HiJK
```

Render as "ABCDEFGHiJK" not 3 separate lines. Currently it's rendered as 3 separate lines, maybe because of the intermediate #[⏎] symbol?

When hovering over a table allow hovering over differnt squares to choose the row and columsn of the table like in google docs, also add more things into the header properly. The editor should work with the rendered SVG. Remove any offline fallback, bundle needed things with Vite. Don't hardcode duplicates for config.js e.g. editor-sidebar and also surface errors like with catch{}. Also almost all of src/completion should use tinymist. Remove duplication e.g. of error-badge HTML string or renderMathSnippetHtml / renderMathSnippetState.

Look at the code as you need, then DO TOOL CALLS TO EDIT, BUT DON'T VERIFY, DONT THINK IN BETWEEN, THINK, THEN OUTPUT ALL EDITS. Focus on performance, that rendering is exactly on par with real Typst, and that we don't hardcode anything and use Tinymist and Typst compilers for all functionality.
