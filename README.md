---

<div align="center">
  <img src="docs/images/editor.png" alt="The editor with page thumbnails and a homework document open, editing an equation with a live preview" width="80%">
  <h1>Typst WYSIWYG Editor</h1>
</div>

---

This is a What You See Is What You Get editor for [Typst](https://typst.app). It aims to preserve visual fidelity to what real Typst would compile while letting you edit. It is pretty richly featured and is capable of rendering and editing complex documents. The Typst code itself is still the source of truth. The editor as of now can render and edit:

- Custom Typst blocks, e.g. those from packages, so your `#import "@preview/..."` still work properly
- Text with proper justification and page breaks (uses a modified version of the [Justif](https://github.com/lyallcooper/justif) library for better justification)
- Figures, captions
- Tables (with better editing UI)
- Equations
- Includes (allows you to edit the source file directly from the file it was included in, so for instance a large document like a paper that includes multiple sections will work properly)
- Bibliographies and tables of contents
- Citations (plus suggestions for their keys)
- Footnotes and editing them
- Multiple columned text
- Paste to upload & include an image + visual resize for them
- Standard keyboard shortcuts for text editing (command / option / shift / fn + arrows/delete)
- Multiple files, and switching the preview to a specific file

Some other features include:

- Exporting PNG, SVG, PDF
- Full LSP support from [Tinymist LSP](https://github.com/Myriad-Dreamin/tinymist)
- Incremental rendering - Under 1ms for most documents, and under 25ms even for complex documents
- An overall nicer UI and one more familiar to most users
- Editing margins, page layout, document title visually
- Browsing and adding packages from the Typst Universe
- Page thumbnails
- Rich errors - When things break the editor still works (e.g. autocompleting implied tags)
- Version history (stored in `localStorage`)
- Packaged as a single binary that you can run, and a single HTML file offline capable playground
- Spellcheck
- Outline browser
- Frosted / liquid glass UI theme for kicks
- Toolbar akin to Google Docs

<div align="center">
  <img src="docs/images/history-document.png" alt="Version history showing changes in the rendered document" width="45%">
  <img src="docs/images/history-source.png" alt="Version history showing changes in the Typst source" width="45%">
</div>

Feel free to try it out on [GitHub pages](https://explosion-scratch.github.io/typst-wysiwyg), or download the binary from [releases](https://github.com/explosion-scratch/typst-wysiwyg/releases) and run it yourself, here is what various CLI commands look like (it mainly opens up a specific directory in the editor):

```
Usage:
  tpst [flags] [folder]        open a folder (default: the current one)
  tpst [flags] <file.typ>      open a file, with its folder as the workspace
  tpst new [flags] <folder>    create a project and open it
  tpst new [flags] <file.typ>  create a single document and open it

To open a folder that is itself called "new", use ./new

Flags:
  --host string                address to bind (default 127.0.0.1)
  --no-open                    do not open the system browser
  --package-cache-dir string   directory for cached Typst packages and metadata
  --port int                   port to bind (0 picks one per project)
  --read-only                  never change the files; edits are kept in the browser
  --version                    print version and exit
```

Now you can run `tpst [folder]` and it'll open up an interactive editor that syncs back to the files properly! This all works offline as well!
