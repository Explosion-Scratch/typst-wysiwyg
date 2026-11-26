# Project Context

## Project Structure

```
.
├── src
│   ├── tinymist
│   │   ├── client.js
│   │   ├── lsp-transport.js
│   │   ├── tinymist.js
│   │   └── worker.js
│   ├── code-editor.js
│   ├── completion.js
│   ├── config.js
│   ├── cursor.js
│   ├── editor-input.js
│   ├── editor-sidebar.js
│   ├── editor.js
│   ├── highlight.js
│   ├── main.js
│   ├── scope.js
│   ├── styles.css
│   ├── transpiler.js
│   ├── universe.js
│   ├── vfs.js
│   └── wasm-bridge.js
├── .gitignore
├── index.html
├── package.json
└── vite.config.js
```

## File Contents

```.gitignore
node_modules/
dist/
src/tinymist/*.wasm
```

```index.html
<!doctype html>
<html lang="en">
    <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>Typst Document Editor</title>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
        <link
            href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:ital,wght@0,400;0,500;0,600;1,400&family=Libertinus+Math&family=Libertinus+Serif:ital,wght@0,400;0,600;0,700;1,400&display=swap"
            rel="stylesheet"
        />
    </head>
    <body>
        <!-- Primary Menu & Document Header -->
        <header class="app-chrome">
            <div class="topbar">
                <div class="topbar-left">
                    <button
                        class="tb-btn"
                        id="btnToggleSidebar"
                        title="Toggle Sidebar (Cmd+\)"
                    >
                        <svg viewBox="0 0 24 24">
                            <rect x="3" y="3" width="18" height="18" rx="2" />
                            <line x1="9" y1="3" x2="9" y2="21" />
                        </svg>
                    </button>
                    <div class="brand">
                        <span class="brand-dot" id="wasmStatusDot"></span>
                        <span>Typst</span>
                        <span class="doc-filename" id="activeFileNameLabel"
                            >/ main.typ</span
                        >
                    </div>

                    <div class="menu-wrap" data-top-menu>
                        <button class="tb-btn" data-menu-toggle="menuFile">
                            File
                        </button>
                        <div class="dropdown-menu" id="menuFile">
                            <button class="menu-item" data-action="new-file">
                                <span>New File…</span>
                            </button>
                            <button class="menu-item" data-action="open-file">
                                <span>Open File…</span>
                            </button>
                            <button class="menu-item" data-action="open-folder">
                                <span>Open Folder…</span
                                ><span class="menu-kbd">⌘O</span>
                            </button>
                            <div class="menu-divider"></div>
                            <button class="menu-item" data-action="save-typ">
                                <span>Save</span><span class="menu-kbd">⌘S</span>
                            </button>
                            <div class="menu-item has-submenu">
                                <span>Page Setup</span>
                                <span class="submenu-caret">▸</span>
                                <div class="dropdown-submenu">
                                    <button class="menu-item" data-action="page-a4">
                                        <span>A4 (210 × 297 mm)</span>
                                    </button>
                                    <button class="menu-item" data-action="page-letter">
                                        <span>US Letter (8.5 × 11 in)</span>
                                    </button>
                                    <button class="menu-item" data-action="page-a5">
                                        <span>A5 (148 × 210 mm)</span>
                                    </button>
                                    <div class="menu-divider"></div>
                                    <button class="menu-item" data-action="page-margins-normal">
                                        <span>Margins: Normal (1 in)</span>
                                    </button>
                                    <button class="menu-item" data-action="page-margins-narrow">
                                        <span>Margins: Narrow (0.5 in)</span>
                                    </button>
                                    <button class="menu-item" data-action="page-margins-wide">
                                        <span>Margins: Wide (1.25 in)</span>
                                    </button>
                                </div>
                            </div>
                            <div class="menu-item has-submenu">
                                <span>Export</span>
                                <span class="submenu-caret">▸</span>
                                <div class="dropdown-submenu">
                                    <button class="menu-item" data-action="save-pdf-tab">
                                        <span>PDF</span><span class="menu-kbd">⇧⌘S</span>
                                    </button>
                                    <button class="menu-item" data-action="save-typ">
                                        <span>Typst (.typ)</span>
                                    </button>
                                    <button class="menu-item" data-action="export-svg">
                                        <span>SVG</span>
                                    </button>
                                    <button class="menu-item" data-action="export-png">
                                        <span>PNG</span>
                                    </button>
                                    <button class="menu-item" data-action="export-html">
                                        <span>HTML</span>
                                    </button>
                                </div>
                            </div>
                            <div class="menu-divider"></div>
                            <button class="menu-item" data-action="print">
                                <span>Print PDF…</span
                                ><span class="menu-kbd">⌘P</span>
                            </button>
                        </div>
                    </div>

                    <div class="menu-wrap" data-top-menu>
                        <button class="tb-btn" data-menu-toggle="menuEdit">
                            Edit
                        </button>
                        <div class="dropdown-menu" id="menuEdit">
                            <button class="menu-item" data-action="undo">
                                <span>Undo</span><span class="menu-kbd">⌘Z</span>
                            </button>
                            <button class="menu-item" data-action="redo">
                                <span>Redo</span><span class="menu-kbd">⇧⌘Z</span>
                            </button>
                            <div class="menu-divider"></div>
                            <button class="menu-item" data-action="select-all">
                                <span>Select All</span
                                ><span class="menu-kbd">⌘A</span>
                            </button>
                            <button class="menu-item" data-action="find-replace">
                                <span>Find &amp; Replace</span
                                ><span class="menu-kbd">⌘F</span>
                            </button>
                            <div class="menu-divider"></div>
                            <button class="menu-item" data-action="trigger-lsp">
                                <span>Completions (Tinymist)</span
                                ><span class="menu-kbd">⌃Space</span>
                            </button>
                        </div>
                    </div>

                    <div class="menu-wrap" data-top-menu>
                        <button class="tb-btn" data-menu-toggle="menuView">
                            View
                        </button>
                        <div class="dropdown-menu" id="menuView">
                            <button class="menu-item" data-action="mode-wysiwyg">
                                <span>Document View</span>
                            </button>
                            <button class="menu-item" data-action="mode-source">
                                <span>Typst Source Mode</span>
                            </button>
                            <button class="menu-item" data-action="mode-svg">
                                <span>Rendered Typst Preview</span>
                            </button>
                            <div class="menu-divider"></div>
                            <button class="menu-item" data-action="toggle-sidebar">
                                <span>Toggle Sidebar</span><span class="menu-kbd">⌘\</span>
                            </button>
                            <button class="menu-item" data-action="show-errors">
                                <span>Errors Panel</span>
                            </button>
                            <div class="menu-divider"></div>
                            <button class="menu-item" data-action="zoom-in">
                                <span>Zoom In</span>
                            </button>
                            <button class="menu-item" data-action="zoom-out">
                                <span>Zoom Out</span>
                            </button>
                            <button class="menu-item" data-action="zoom-100">
                                <span>Actual Size (100%)</span>
                            </button>
                            <button class="menu-item" data-action="zoom-fit">
                                <span>Fit Page Width</span>
                            </button>
                            <div class="menu-divider"></div>
                            <button class="menu-item" data-action="debug">
                                <span>Debug</span><span class="menu-kbd">⌥⌘D</span>
                            </button>
                        </div>
                    </div>

                    <div class="menu-wrap" data-top-menu>
                        <button class="tb-btn" data-menu-toggle="menuInsert">
                            Insert
                        </button>
                        <div class="dropdown-menu" id="menuInsert">
                            <div class="menu-item has-submenu">
                                <span>Equation</span>
                                <span class="submenu-caret">▸</span>
                                <div class="dropdown-submenu">
                                    <button class="menu-item" data-action="math">
                                        <span>Inline ($…$)</span><span class="menu-kbd">⌘E</span>
                                    </button>
                                    <button class="menu-item" data-action="block-math">
                                        <span>Display ($ … $)</span><span class="menu-kbd">⇧⌘E</span>
                                    </button>
                                </div>
                            </div>
                            <div class="menu-item has-submenu" id="menuInsertTableItem">
                                <span>Table</span>
                                <span class="submenu-caret">▸</span>
                                <div class="dropdown-submenu table-picker-submenu">
                                    <div class="table-grid-picker" data-table-grid-picker></div>
                                </div>
                            </div>
                            <button class="menu-item" data-action="upload-image">
                                <span>Image…</span>
                            </button>
                            <button class="menu-item" data-action="link">
                                <span>Link…</span><span class="menu-kbd">⌘K</span>
                            </button>
                            <div class="menu-divider"></div>
                            <div class="menu-item has-submenu">
                                <span>Layout &amp; Blocks</span>
                                <span class="submenu-caret">▸</span>
                                <div class="dropdown-submenu">
                                    <button class="menu-item" data-action="rect">
                                        <span>Callout Box (#rect)</span>
                                    </button>
                                    <button class="menu-item" data-action="quote">
                                        <span>Block Quote (#quote)</span>
                                    </button>
                                    <button class="menu-item" data-action="columns">
                                        <span>Two Columns (#columns)</span>
                                    </button>
                                    <button class="menu-item" data-action="codeblock">
                                        <span>Code Block (```)</span>
                                    </button>
                                    <button class="menu-item" data-action="figure">
                                        <span>Figure (#figure)</span>
                                    </button>
                                    <button class="menu-item" data-action="line">
                                        <span>Horizontal Line</span>
                                    </button>
                                </div>
                            </div>
                            <button class="menu-item" data-action="footnote">
                                <span>Footnote</span>
                            </button>
                            <button class="menu-item" data-action="outline">
                                <span>Table of Contents</span>
                            </button>
                            <button class="menu-item" data-action="label-ref">
                                <span>Label &amp; Reference</span>
                            </button>
                            <button class="menu-item" data-action="pagebreak">
                                <span>Page Break</span>
                            </button>
                        </div>
                    </div>

                    <div class="menu-wrap" data-top-menu>
                        <button class="tb-btn" data-menu-toggle="menuFormat">
                            Format
                        </button>
                        <div class="dropdown-menu" id="menuFormat">
                            <div class="menu-item has-submenu">
                                <span>Text</span>
                                <span class="submenu-caret">▸</span>
                                <div class="dropdown-submenu">
                                    <button class="menu-item" data-action="bold">
                                        <span>Bold</span><span class="menu-kbd">⌘B</span>
                                    </button>
                                    <button class="menu-item" data-action="italic">
                                        <span>Italic</span><span class="menu-kbd">⌘I</span>
                                    </button>
                                    <button class="menu-item" data-action="underline">
                                        <span>Underline</span><span class="menu-kbd">⌘U</span>
                                    </button>
                                    <button class="menu-item" data-action="strike">
                                        <span>Strikethrough</span>
                                    </button>
                                    <button class="menu-item" data-action="superscript">
                                        <span>Superscript</span>
                                    </button>
                                    <button class="menu-item" data-action="subscript">
                                        <span>Subscript</span>
                                    </button>
                                    <button class="menu-item" data-action="smallcaps">
                                        <span>Small Caps</span>
                                    </button>
                                    <button class="menu-item" data-action="code">
                                        <span>Inline Code</span>
                                    </button>
                                    <div class="menu-divider"></div>
                                    <button class="menu-item" data-action="text-color">
                                        <span>Text Color…</span>
                                    </button>
                                    <button class="menu-item" data-action="highlight-color">
                                        <span>Highlight Color…</span>
                                    </button>
                                </div>
                            </div>
                            <div class="menu-item has-submenu">
                                <span>Paragraph Styles</span>
                                <span class="submenu-caret">▸</span>
                                <div class="dropdown-submenu">
                                    <button class="menu-item" data-action="normal-text">
                                        <span>Normal Text</span><span class="menu-kbd">⌘⌥0</span>
                                    </button>
                                    <button class="menu-item" data-action="heading1">
                                        <span>Heading 1</span><span class="menu-kbd">⌘⌥1</span>
                                    </button>
                                    <button class="menu-item" data-action="heading">
                                        <span>Heading 2</span><span class="menu-kbd">⌘⌥2</span>
                                    </button>
                                    <button class="menu-item" data-action="heading3">
                                        <span>Heading 3</span><span class="menu-kbd">⌘⌥3</span>
                                    </button>
                                </div>
                            </div>
                            <div class="menu-item has-submenu">
                                <span>Lists</span>
                                <span class="submenu-caret">▸</span>
                                <div class="dropdown-submenu">
                                    <button class="menu-item" data-action="bullet-list">
                                        <span>Bulleted List</span>
                                    </button>
                                    <button class="menu-item" data-action="enum-list">
                                        <span>Numbered List</span>
                                    </button>
                                    <div class="menu-divider"></div>
                                    <button class="menu-item" data-action="indent">
                                        <span>Increase Indent</span>
                                    </button>
                                    <button class="menu-item" data-action="outdent">
                                        <span>Decrease Indent</span>
                                    </button>
                                </div>
                            </div>
                            <div class="menu-item has-submenu">
                                <span>Alignment &amp; Spacing</span>
                                <span class="submenu-caret">▸</span>
                                <div class="dropdown-submenu">
                                    <button class="menu-item" data-action="align-left">
                                        <span>Align Left</span>
                                    </button>
                                    <button class="menu-item" data-action="center">
                                        <span>Align Center</span>
                                    </button>
                                    <button class="menu-item" data-action="align-right">
                                        <span>Align Right</span>
                                    </button>
                                    <button class="menu-item" data-action="justify">
                                        <span>Justify</span>
                                    </button>
                                    <div class="menu-divider"></div>
                                    <button class="menu-item" data-action="spacing-single">
                                        <span>Single Spacing (1.0)</span>
                                    </button>
                                    <button class="menu-item" data-action="spacing-115">
                                        <span>1.15 Spacing</span>
                                    </button>
                                    <button class="menu-item" data-action="spacing-15">
                                        <span>1.5 Spacing</span>
                                    </button>
                                    <button class="menu-item" data-action="double-space">
                                        <span>Double Spacing (2.0)</span>
                                    </button>
                                </div>
                            </div>
                            <div class="menu-divider"></div>
                            <button class="menu-item" data-action="clear-formatting">
                                <span>Clear Formatting</span>
                            </button>
                        </div>
                    </div>
                </div>

                <div class="topbar-right">
                    <span
                        id="compilerBadge"
                        class="compiler-badge wasm-idle"
                        title="Open Errors Panel"
                    ></span>

                    <div class="mode-switch" role="group" aria-label="Editor Mode">
                        <button
                            class="mode-switch-btn active"
                            id="btnModeWysiwyg"
                            data-action="mode-wysiwyg"
                            title="Document Editor"
                        >
                            Edit
                        </button>
                        <button
                            class="mode-switch-btn"
                            id="btnModeSource"
                            data-action="mode-source"
                            title="Typst Source Editor"
                        >
                            Source
                        </button>
                        <button
                            class="mode-switch-btn"
                            id="btnModeSvg"
                            data-action="mode-svg"
                            title="Rendered Typst Output"
                        >
                            Preview
                        </button>
                    </div>

                    <div class="menu-wrap">
                        <button
                            class="tb-btn"
                            data-menu-toggle="menuExport"
                            title="Export"
                        >
                            <svg viewBox="0 0 24 24">
                                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                <polyline points="7 10 12 15 17 10" />
                                <line x1="12" y1="15" x2="12" y2="3" />
                            </svg>
                        </button>
                        <div class="dropdown-menu align-right" id="menuExport">
                            <button class="menu-item" data-action="save-pdf-tab">
                                <span>PDF</span><span class="menu-kbd">⇧⌘S</span>
                            </button>
                            <button class="menu-item" data-action="save-typ">
                                <span>Typst (.typ)</span><span class="menu-kbd">⌘S</span>
                            </button>
                            <button class="menu-item" data-action="export-svg">
                                <span>SVG</span>
                            </button>
                            <button class="menu-item" data-action="export-png">
                                <span>PNG</span>
                            </button>
                            <button class="menu-item" data-action="export-html">
                                <span>HTML</span>
                            </button>
                        </div>
                    </div>

                    <button
                        class="tb-btn"
                        data-action="print"
                        title="Print PDF (Cmd+P)"
                    >
                        <svg viewBox="0 0 24 24">
                            <polyline points="6 9 6 2 18 2 18 9" />
                            <path
                                d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"
                            />
                            <rect x="6" y="14" width="12" height="8" />
                        </svg>
                    </button>
                </div>
            </div>

            <!-- Grouped Rich Formatting Ribbon -->
            <div class="formatbar">
                <div class="formatbar-scroll">
                    <div class="tb-group">
                        <button class="tb-btn" data-action="undo" title="Undo (Cmd+Z)">
                            <svg viewBox="0 0 24 24">
                                <path d="M3 7v6h6" />
                                <path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13" />
                            </svg>
                        </button>
                        <button class="tb-btn" data-action="redo" title="Redo (Cmd+Shift+Z)">
                            <svg viewBox="0 0 24 24">
                                <path d="M21 7v6h-6" />
                                <path d="M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l3 2.7" />
                            </svg>
                        </button>
                    </div>
                    <span class="tb-sep"></span>

                    <div class="tb-group">
                        <select class="tb-select" id="blockStyleSelect" title="Paragraph Style">
                            <option value="normal-text">Normal text</option>
                            <option value="heading1">Heading 1</option>
                            <option value="heading">Heading 2</option>
                            <option value="heading3">Heading 3</option>
                            <option value="quote">Block Quote</option>
                            <option value="rect">Callout Box</option>
                            <option value="codeblock">Code Block</option>
                        </select>
                        <select class="tb-select tb-select-sm" id="fontSizeSelect" title="Text Size">
                            <option value="">Size</option>
                            <option value="9pt">9 pt</option>
                            <option value="10pt">10 pt</option>
                            <option value="11pt">11 pt</option>
                            <option value="12pt">12 pt</option>
                            <option value="14pt">14 pt</option>
                            <option value="18pt">18 pt</option>
                            <option value="24pt">24 pt</option>
                        </select>
                    </div>
                    <span class="tb-sep"></span>

                    <div class="tb-group">
                        <button class="tb-btn" data-action="bold" title="Bold (Cmd+B)">
                            <svg viewBox="0 0 24 24">
                                <path d="M6 4h8a4 4 0 0 1 4 4 4 4 0 0 1-4 4H6z" />
                                <path d="M6 12h9a4 4 0 0 1 4 4 4 4 0 0 1-4 4H6z" />
                            </svg>
                        </button>
                        <button class="tb-btn" data-action="italic" title="Italic (Cmd+I)">
                            <svg viewBox="0 0 24 24">
                                <line x1="19" y1="4" x2="10" y2="4" />
                                <line x1="14" y1="20" x2="5" y2="20" />
                                <line x1="15" y1="4" x2="9" y2="20" />
                            </svg>
                        </button>
                        <button class="tb-btn" data-action="underline" title="Underline (Cmd+U)">
                            <svg viewBox="0 0 24 24">
                                <path d="M6 4v6a6 6 0 0 0 12 0V4" />
                                <line x1="4" y1="20" x2="20" y2="20" />
                            </svg>
                        </button>
                        <button class="tb-btn" data-action="strike" title="Strikethrough">
                            <svg viewBox="0 0 24 24">
                                <path d="M16 4H9a3 3 0 0 0-2.83 4" />
                                <path d="M14 12a4 4 0 0 1 0 8H6" />
                                <line x1="4" y1="12" x2="20" y2="12" />
                            </svg>
                        </button>
                        <button class="tb-btn" data-action="code" title="Inline Code">
                            <svg viewBox="0 0 24 24">
                                <polyline points="16 18 22 12 16 6" />
                                <polyline points="8 6 2 12 8 18" />
                            </svg>
                        </button>
                        <button class="tb-btn" data-action="text-color" title="Text Color">
                            <svg viewBox="0 0 24 24">
                                <path d="M6 16L12 4l6 12" />
                                <path d="M8 12h8" />
                                <line x1="4" y1="20" x2="20" y2="20" stroke="#2563eb" stroke-width="2.5" />
                            </svg>
                        </button>
                        <button class="tb-btn" data-action="highlight-color" title="Highlight Color">
                            <svg viewBox="0 0 24 24">
                                <path d="m9 11-6 6v3h9l3-3" />
                                <path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" />
                            </svg>
                        </button>
                        <button class="tb-btn" data-action="clear-formatting" title="Clear Formatting">
                            <svg viewBox="0 0 24 24">
                                <path d="M4 7h12" />
                                <path d="M10 7 6 19" />
                                <path d="m14 13 6 6" />
                                <path d="m20 13-6 6" />
                            </svg>
                        </button>
                    </div>
                    <span class="tb-sep"></span>

                    <div class="tb-group">
                        <button class="tb-btn" data-action="align-left" title="Align Left">
                            <svg viewBox="0 0 24 24">
                                <line x1="3" y1="6" x2="21" y2="6" />
                                <line x1="3" y1="12" x2="15" y2="12" />
                                <line x1="3" y1="18" x2="18" y2="18" />
                            </svg>
                        </button>
                        <button class="tb-btn" data-action="center" title="Align Center">
                            <svg viewBox="0 0 24 24">
                                <line x1="3" y1="6" x2="21" y2="6" />
                                <line x1="7" y1="12" x2="17" y2="12" />
                                <line x1="5" y1="18" x2="19" y2="18" />
                            </svg>
                        </button>
                        <button class="tb-btn" data-action="align-right" title="Align Right">
                            <svg viewBox="0 0 24 24">
                                <line x1="3" y1="6" x2="21" y2="6" />
                                <line x1="9" y1="12" x2="21" y2="12" />
                                <line x1="6" y1="18" x2="21" y2="18" />
                            </svg>
                        </button>
                        <button class="tb-btn" data-action="justify" title="Justify">
                            <svg viewBox="0 0 24 24">
                                <line x1="3" y1="6" x2="21" y2="6" />
                                <line x1="3" y1="12" x2="21" y2="12" />
                                <line x1="3" y1="18" x2="21" y2="18" />
                            </svg>
                        </button>
                    </div>
                    <span class="tb-sep"></span>

                    <div class="tb-group">
                        <button class="tb-btn" data-action="bullet-list" title="Bullet List (-)">
                            <svg viewBox="0 0 24 24">
                                <line x1="8" y1="6" x2="21" y2="6" />
                                <line x1="8" y1="12" x2="21" y2="12" />
                                <line x1="8" y1="18" x2="21" y2="18" />
                                <line x1="3" y1="6" x2="3.01" y2="6" />
                                <line x1="3" y1="12" x2="3.01" y2="12" />
                                <line x1="3" y1="18" x2="3.01" y2="18" />
                            </svg>
                        </button>
                        <button class="tb-btn" data-action="enum-list" title="Numbered List (+)">
                            <svg viewBox="0 0 24 24">
                                <line x1="10" y1="6" x2="21" y2="6" />
                                <line x1="10" y1="12" x2="21" y2="12" />
                                <line x1="10" y1="18" x2="21" y2="18" />
                                <path d="M4 6h1v4" />
                                <path d="M4 10h2" />
                                <path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1" />
                            </svg>
                        </button>
                        <button class="tb-btn" data-action="outdent" title="Decrease Indent">
                            <svg viewBox="0 0 24 24">
                                <polyline points="7 8 3 12 7 16" />
                                <line x1="21" y1="6" x2="11" y2="6" />
                                <line x1="21" y1="12" x2="11" y2="12" />
                                <line x1="21" y1="18" x2="11" y2="18" />
                            </svg>
                        </button>
                        <button class="tb-btn" data-action="indent" title="Increase Indent">
                            <svg viewBox="0 0 24 24">
                                <polyline points="3 8 7 12 3 16" />
                                <line x1="21" y1="6" x2="11" y2="6" />
                                <line x1="21" y1="12" x2="11" y2="12" />
                                <line x1="21" y1="18" x2="11" y2="18" />
                            </svg>
                        </button>
                    </div>
                    <span class="tb-sep"></span>

                    <div class="tb-group">
                        <button class="tb-btn" data-action="link" title="Insert Link (Cmd+K)">
                            <svg viewBox="0 0 24 24">
                                <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                                <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                            </svg>
                        </button>
                        <button class="tb-btn" data-action="math" title="Equation ($...$, Cmd+E)">
                            <svg viewBox="0 0 24 24">
                                <path d="M18 4H6l6 8-6 8h12" />
                            </svg>
                        </button>
                        <div class="menu-wrap" id="toolbarTableWrap">
                            <button class="tb-btn" id="btnToolbarTable" title="Insert Table">
                                <svg viewBox="0 0 24 24">
                                    <rect x="3" y="3" width="18" height="18" rx="2" />
                                    <line x1="3" y1="9" x2="21" y2="9" />
                                    <line x1="3" y1="15" x2="21" y2="15" />
                                    <line x1="9" y1="3" x2="9" y2="21" />
                                    <line x1="15" y1="3" x2="15" y2="21" />
                                </svg>
                            </button>
                            <div class="dropdown-menu table-picker-dropdown" id="toolbarTableDropdown">
                                <div class="table-grid-picker" data-table-grid-picker></div>
                            </div>
                        </div>
                        <button class="tb-btn" data-action="upload-image" title="Insert Image">
                            <svg viewBox="0 0 24 24">
                                <rect x="3" y="3" width="18" height="18" rx="2" />
                                <circle cx="8.5" cy="8.5" r="1.5" />
                                <polyline points="21 15 16 10 5 21" />
                            </svg>
                        </button>
                    </div>
                </div>

                <div class="formatbar-right">
                    <button class="tb-btn tb-compact" data-action="zoom-out" title="Zoom Out">−</button>
                    <span
                        id="zoomBadge"
                        class="zoom-badge"
                        data-action="zoom-fit"
                        title="Fit Page Width"
                        >100%</span
                    >
                    <button class="tb-btn tb-compact" data-action="zoom-in" title="Zoom In">+</button>
                </div>
            </div>
        </header>

        <!-- Main Workspace, Toggleable Sidebar & Hidden Debug Drawer -->
        <div class="main-area">
            <aside class="left-sidebar" id="leftSidebar" aria-hidden="true">
                <div class="sidebar-tabs">
                    <button class="sidebar-tab active" data-side-tab="thumbs">
                        Pages
                    </button>
                    <button class="sidebar-tab" data-side-tab="outline">
                        Outline
                    </button>
                    <button class="sidebar-tab" data-side-tab="errors">
                        Errors<span class="tab-count-badge" id="errorsCountTabBadge"></span>
                    </button>
                    <button class="sidebar-tab" data-side-tab="files">
                        Files
                    </button>
                    <button class="sidebar-tab" data-side-tab="packages">
                        Universe
                    </button>
                </div>

                <div class="sidebar-pane active" id="sidePane-thumbs"></div>
                <div class="sidebar-pane" id="sidePane-outline"></div>
                <div class="sidebar-pane" id="sidePane-errors">
                    <div class="side-section-header">
                        <span>Errors &amp; Warnings</span>
                    </div>
                    <div id="errorsListHost"></div>
                </div>

                <div class="sidebar-pane" id="sidePane-files">
                    <div class="side-section-header">
                        <span>Files</span>
                        <div class="side-header-actions">
                            <button class="side-btn" id="btnSideOpenFolder" title="Open Folder">
                                Folder
                            </button>
                            <button class="side-btn" id="btnSideUploadFile" title="Upload File">
                                Upload
                            </button>
                            <button class="side-btn" id="btnSideNewFile" title="New .typ File">
                                + New
                            </button>
                        </div>
                    </div>
                    <div id="fileTreeList"></div>
                </div>

                <div class="sidebar-pane" id="sidePane-packages">
                    <div class="side-section-header">
                        <span>Packages</span>
                        <button class="side-btn" id="btnRefreshUniverse" title="Sync Index">
                            Sync
                        </button>
                    </div>
                    <div class="pkg-input-row">
                        <input
                            type="text"
                            class="pkg-input"
                            id="pkgSearchInput"
                            placeholder="Search @preview/…"
                        />
                    </div>
                    <div id="pkgRegistryStatus" class="side-status-text">
                        Loading…
                    </div>
                    <div id="pkgInstalledList"></div>
                </div>
            </aside>

            <!-- Main Workspace (WYSIWYG / Source / Preview) -->
            <main class="workspace" id="workspace">
                <div class="page-scale-stage" id="pageScaleStage">
                    <div class="typst-page" id="typstPage" spellcheck="false">
                        <div class="page-content" id="pageContent"></div>
                        <div class="selection-layer" id="selectionLayer"></div>
                        <div class="caret-layer" id="caretLayer"></div>
                    </div>
                </div>
                <div class="source-mode-container" id="sourceModeContainer"></div>
            </main>

            <!-- Debug Drawer (Accessible only via View -> Debug) -->
            <aside class="debug-drawer" id="debugDrawer" aria-hidden="true">
                <div class="debug-header">
                    <span>Debug</span>
                    <button
                        class="tb-btn"
                        id="btnCloseDebug"
                        style="color: #94a3b8; padding: 2px 6px"
                    >
                        ✕
                    </button>
                </div>
                <div class="debug-stats">
                    <div class="stat-box">
                        <div class="stat-label">Cursors</div>
                        <div class="stat-val" id="dbgCaret">0</div>
                    </div>
                    <div class="stat-box">
                        <div class="stat-label">Visual Line</div>
                        <div class="stat-val" id="dbgVLine">0 / 0</div>
                    </div>
                    <div class="stat-box">
                        <div class="stat-label">AST / WASM</div>
                        <div class="stat-val" id="dbgTime">0.0 ms</div>
                    </div>
                </div>
                <div class="debug-tabs">
                    <button type="button" class="debug-tab active" data-debug-tab="inter">
                        Intermediate
                    </button>
                    <button type="button" class="debug-tab" data-debug-tab="diagnostics">
                        Diagnostics
                    </button>
                    <button type="button" class="debug-tab" data-debug-tab="heals">
                        Heals &amp; Scope
                    </button>
                    <button type="button" class="debug-tab" data-debug-tab="segments">
                        AST &amp; VLines
                    </button>
                </div>
                <div class="debug-body">
                    <div class="debug-pane active" id="dbgPane-inter"></div>
                    <div class="debug-pane" id="dbgPane-diagnostics"></div>
                    <div class="debug-pane" id="dbgPane-heals"></div>
                    <div class="debug-pane" id="dbgPane-segments"></div>
                </div>
            </aside>
        </div>

        <!-- Unified Document Status Bar -->
        <footer class="status-footer" id="statusFooter">
            <div class="status-footer-left">
                <span class="footer-item" id="footerPageInfo">Page 1 of 1</span>
                <span class="footer-sep">·</span>
                <span class="footer-item" id="footerWordCount">0 words</span>
            </div>
            <div class="status-footer-right">
                <span class="footer-item" id="footerCompileInfo">Ready</span>
                <span class="footer-sep">·</span>
                <span class="footer-item" id="footerLspInfo">LSP</span>
            </div>
        </footer>

        <div class="lsp-popup" id="lspPopup"></div>
        <div class="err-hover-tooltip" id="errHoverTooltip"></div>

        <!-- Table Corner Context Menu -->
        <div class="table-context-menu" id="tableContextMenu">
            <div class="ctx-item">
                <span>Add</span>
                <span>▸</span>
                <div class="ctx-submenu">
                    <div class="ctx-item">
                        <span>Column</span>
                        <span>▸</span>
                        <div class="ctx-submenu">
                            <div class="ctx-item" data-tbl-op="add-col-before">Add Column Left</div>
                            <div class="ctx-item" data-tbl-op="add-col-after">Add Column Right</div>
                        </div>
                    </div>
                    <div class="ctx-item">
                        <span>Row</span>
                        <span>▸</span>
                        <div class="ctx-submenu">
                            <div class="ctx-item" data-tbl-op="add-row-above">Add Row Above</div>
                            <div class="ctx-item" data-tbl-op="add-row-below">Add Row Below</div>
                        </div>
                    </div>
                </div>
            </div>
            <div class="ctx-item">
                <span>Remove</span>
                <span>▸</span>
                <div class="ctx-submenu">
                    <div class="ctx-item" data-tbl-op="remove-col">Remove Column</div>
                    <div class="ctx-item" data-tbl-op="remove-row">Remove Row</div>
                </div>
            </div>
        </div>

        <!-- Pasted Image Modal -->
        <div class="modal-backdrop" id="imagePasteModal">
            <div class="modal-card">
                <div class="modal-title">Add Image</div>
                <input type="text" class="modal-input" id="imagePasteNameInput" value="" />
                <div class="modal-actions">
                    <button class="side-btn" id="btnCancelImagePaste">Cancel</button>
                    <button class="side-btn modal-primary-btn" id="btnConfirmImagePaste">Insert</button>
                </div>
            </div>
        </div>

        <!-- New File Modal -->
        <div class="modal-backdrop" id="newFileModal">
            <div class="modal-card">
                <div class="modal-title">New File</div>
                <input
                    type="text"
                    class="modal-input"
                    id="newFileNameInput"
                    placeholder="section.typ"
                    value=""
                />
                <div class="modal-actions">
                    <button class="side-btn" id="btnCancelNewFile">Cancel</button>
                    <button class="side-btn modal-primary-btn" id="btnConfirmNewFile">Create</button>
                </div>
            </div>
        </div>

        <div class="status-toast" id="statusToast"></div>

        <textarea
            id="hiddenInput"
            class="hidden-input"
            autocapitalize="off"
            autocomplete="off"
            autocorrect="off"
            spellcheck="false"
        ></textarea>
        <input
            type="color"
            id="colorPickerInput"
            style="position: fixed; opacity: 0; pointer-events: none; width: 1px; height: 1px; top: 0; left: 0;"
        />
        <input
            type="file"
            id="fileUploadInput"
            multiple
            style="position: fixed; opacity: 0; pointer-events: none; width: 1px; height: 1px; top: 0; left: 0;"
        />

        <script type="module" src="/src/main.js"></script>
    </body>
</html>
```

```package.json
{
  "name": "typst-wysiwyg-page",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "preview": "vite preview"
  },
  "dependencies": {
    "@codemirror/autocomplete": "^6.18.6",
    "@codemirror/commands": "^6.8.1",
    "@codemirror/language": "^6.11.0",
    "@codemirror/lint": "^6.8.5",
    "@codemirror/lsp-client": "^6.3.0",
    "@codemirror/search": "^6.5.10",
    "@codemirror/state": "^6.5.2",
    "@codemirror/view": "^6.38.1",
    "@lezer/highlight": "^1.2.1",
    "@myriaddreamin/typst-ts-renderer": "^0.5.5-rc7",
    "@myriaddreamin/typst-ts-web-compiler": "^0.5.5-rc7",
    "@myriaddreamin/typst.ts": "^0.5.5-rc7"
  },
  "devDependencies": {
    "vite": "^8.3.8"
  }
}
```

```src/code-editor.js
import { EditorState, Compartment } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection,
  Decoration,
  ViewPlugin,
  WidgetType,
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from '@codemirror/commands';
import {
  StreamLanguage,
  HighlightStyle,
  syntaxHighlighting,
  bracketMatching,
  indentOnInput,
} from '@codemirror/language';
import {
  completionKeymap,
  startCompletion,
} from '@codemirror/autocomplete';
import { searchKeymap, openSearchPanel, highlightSelectionMatches } from '@codemirror/search';
import { tags } from '@lezer/highlight';

import { TypstScopeEvaluator } from './scope.js';
import { TypstSyntaxHighlighter, renderTypstMarkdownHtml } from './highlight.js';
import { TypstVFS } from './vfs.js';
import { fileUriFor } from './tinymist/client.js';
import { initTinymistLsp } from './tinymist/lsp-transport.js';

const TYPST_KEYWORDS = new Set([
  'let', 'set', 'show', 'import', 'include', 'context', 'if', 'else',
  'for', 'while', 'in', 'return', 'break', 'continue', 'and', 'or',
  'not', 'true', 'false', 'none', 'auto', 'as',
]);

const typstStreamLanguage = StreamLanguage.define({
  startState() {
    return { blockCommentDepth: 0, inMath: false };
  },
  token(stream, state) {
    if (state.blockCommentDepth > 0) {
      while (!stream.eol()) {
        if (stream.match('/*')) {
          state.blockCommentDepth++;
        } else if (stream.match('*/')) {
          state.blockCommentDepth--;
          if (state.blockCommentDepth === 0) break;
        } else {
          stream.next();
        }
      }
      return 'comment';
    }

    if (stream.eatSpace()) return null;

    if (stream.match('//')) {
      stream.skipToEnd();
      return 'comment';
    }

    if (stream.match('/*')) {
      state.blockCommentDepth = 1;
      while (!stream.eol()) {
        if (stream.match('/*')) {
          state.blockCommentDepth++;
        } else if (stream.match('*/')) {
          state.blockCommentDepth--;
          if (state.blockCommentDepth === 0) break;
        } else {
          stream.next();
        }
      }
      return 'comment';
    }

    if (stream.peek() === '"') {
      stream.next();
      while (!stream.eol()) {
        const ch = stream.next();
        if (ch === '\\') {
          stream.next();
        } else if (ch === '"') {
          break;
        }
      }
      return 'string';
    }

    if (stream.peek() === '$') {
      stream.next();
      while (!stream.eol()) {
        const ch = stream.next();
        if (ch === '\\') stream.next();
        else if (ch === '$') break;
      }
      return 'atom';
    }

    if (stream.match(/^<[a-zA-Z_][a-zA-Z0-9_:-]*>/)) {
      return 'labelName';
    }
    if (stream.match(/^@[a-zA-Z_][a-zA-Z0-9_:-]*/)) {
      return 'labelName';
    }

    if (stream.match(/^-?\d+(?:\.\d+)?(?:pt|mm|cm|in|em|%|deg|rad|fr)?\b/)) {
      return 'number';
    }

    if (stream.match(/^#[a-zA-Z_][a-zA-Z0-9_-]*/)) {
      const word = stream.current().slice(1);
      if (TYPST_KEYWORDS.has(word)) return 'keyword';
      if (stream.peek() === '(' || stream.peek() === '[') return 'function';
      return 'variableName';
    }

    if (stream.match(/^[a-zA-Z_][a-zA-Z0-9_-]*/)) {
      const word = stream.current();
      if (TYPST_KEYWORDS.has(word)) return 'keyword';
      if (stream.peek() === '(' || stream.peek() === '[') return 'function';
      return 'variableName';
    }

    if (stream.match(/^[=+\-*/<>!&|:,;.()[\]{}#]+/)) {
      return 'punctuation';
    }

    stream.next();
    return null;
  },
});

const typstHighlightStyle = HighlightStyle.define([
  { tag: tags.keyword, color: '#7c3aed', fontWeight: '600' },
  { tag: tags.function(tags.variableName), color: '#2563eb' },
  { tag: tags.string, color: '#059669' },
  { tag: tags.number, color: '#d97706' },
  { tag: tags.atom, color: '#0d9488' },
  { tag: tags.comment, color: '#94a3b8', fontStyle: 'italic' },
  { tag: tags.punctuation, color: '#64748b' },
  { tag: tags.labelName, color: '#0284c7' },
  { tag: tags.variableName, color: '#191919' },
]);

function createTypstTheme(isFullSource) {
  return EditorView.theme({
    '&': {
      backgroundColor: isFullSource ? '#ffffff' : 'transparent',
      color: '#191919',
      fontFamily: 'var(--font-mono)',
      fontSize: isFullSource ? '13px' : 'var(--chip-font-size)',
      lineHeight: isFullSource ? '1.55' : '1.45',
      height: isFullSource ? '100%' : 'auto',
    },
    '&.cm-focused': {
      outline: 'none',
    },
    '.cm-scroller': {
      fontFamily: 'var(--font-mono)',
      lineHeight: isFullSource ? '1.55' : '1.45',
      overflow: isFullSource ? 'auto' : 'visible',
    },
    '.cm-content': {
      padding: isFullSource ? '16px 20px' : '0',
      caretColor: '#2563eb',
    },
    '.cm-line': {
      padding: isFullSource ? '0 4px' : '0',
    },
    '.cm-cursor, .cm-dropCursor': {
      borderLeftColor: '#2563eb',
      borderLeftWidth: '1.8px',
      transition: 'left 65ms cubic-bezier(0.22, 1, 0.36, 1), top 65ms cubic-bezier(0.22, 1, 0.36, 1)',
    },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
      backgroundColor: 'rgba(37, 99, 235, 0.18)',
    },
    '.cm-gutters': {
      backgroundColor: '#f7f7f5',
      borderRight: '1px solid #e6e6e4',
      color: '#9b9b97',
      fontSize: '11px',
      userSelect: 'none',
    },
    '.cm-activeLineGutter': {
      backgroundColor: '#ebebea',
    },
    '.cm-activeLine': {
      backgroundColor: isFullSource ? 'rgba(241, 241, 239, 0.72)' : 'rgba(37, 99, 235, 0.04)',
    },
    '.cm-matchingBracket': {
      backgroundColor: 'rgba(37, 99, 235, 0.14)',
      outline: '1px solid rgba(37, 99, 235, 0.35)',
      borderRadius: '2px',
    },
    '.cm-tooltip': {
      backgroundColor: '#ffffff',
      border: '1px solid #e6e6e4',
      borderRadius: '7px',
      boxShadow: '0 10px 28px rgba(15, 23, 42, 0.12), 0 1px 3px rgba(15, 23, 42, 0.06)',
      fontFamily: 'var(--font-sans)',
      fontSize: '12px',
      zIndex: 140,
      maxWidth: '420px',
    },
    '.cm-tooltip-hover': {
      padding: '8px 10px',
      maxHeight: '260px',
      overflowY: 'auto',
      lineHeight: '1.45',
    },
    '.cm-tooltip-autocomplete > ul': {
      fontFamily: 'var(--font-mono)',
      fontSize: '11.5px',
      maxHeight: '230px',
      minWidth: '250px',
      padding: '4px',
    },
    '.cm-tooltip-autocomplete > ul > li': {
      padding: '4px 8px',
      borderRadius: '5px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '8px',
    },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
      backgroundColor: '#eff6ff',
      color: '#1d4ed8',
    },
    '.cm-completionLabel': {
      flex: '1',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
    },
    '.cm-completionDetail': {
      fontFamily: 'var(--font-sans)',
      fontSize: '11px',
      color: '#9b9b97',
      maxWidth: '160px',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
      fontStyle: 'normal',
    },
    '.cm-completionInfo': {
      padding: '8px 10px',
      maxWidth: '340px',
      fontSize: '11.5px',
      color: '#191919',
      lineHeight: '1.45',
    },
    '.cm-panels': {
      backgroundColor: '#f7f7f5',
      borderBottom: '1px solid #e6e6e4',
      color: '#191919',
      fontFamily: 'var(--font-sans)',
    },
    '.cm-search input, .cm-search button': {
      fontFamily: 'var(--font-sans)',
      fontSize: '12px',
    },
  });
}

class ColorSwatchWidget extends WidgetType {
  constructor(css, hex, start, end, mode) {
    super();
    this.css = css;
    this.hex = hex;
    this.start = start;
    this.end = end;
    this.mode = mode;
  }

  eq(other) {
    return (
      other.css === this.css &&
      other.hex === this.hex &&
      other.start === this.start &&
      other.end === this.end
    );
  }

  toDOM(view) {
    const span = document.createElement('span');
    span.className = 'color-swatch';
    span.style.background = this.css;
    span.title = 'Pick color (' + this.hex + ')';
    span.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const picker = document.getElementById('colorPickerInput');
      if (!picker) return;
      const alphaSuffix = this.hex.length === 9 ? this.hex.slice(7, 9) : '';
      picker.value = this.hex.slice(0, 7);
      picker.onchange = () => {
        const chosen = picker.value + alphaSuffix;
        const replacement = this.mode === 'expr' ? ('rgb("' + chosen + '")') : chosen;
        view.dispatch({
          changes: { from: this.start, to: this.end, insert: replacement },
        });
        view.focus();
      };
      picker.click();
    });
    return span;
  }

  ignoreEvent() {
    return true;
  }
}

function buildColorSwatchDecorations(view) {
  const builder = [];
  const doc = view.state.doc;
  const re = /(#?(?:rgb|luma)\(\s*(?:"#[0-9a-fA-F]{3,8}"|'#[0-9a-fA-F]{3,8}'|[^)\n]+)\s*\))|(["']#[0-9a-fA-F]{3,8}["'])/g;

  for (const { from, to } of view.visibleRanges) {
    const text = doc.sliceString(from, to);
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(text)) !== null) {
      const tok = m[0];
      const absStart = from + m.index;
      if (m[1]) {
        const clean = tok.replace(/^#/, '');
        const hexIn = clean.match(/^rgb\(\s*["'](#[0-9a-fA-F]{3,8})["']\s*\)$/);
        const evalCol = TypstScopeEvaluator.evalExpr(clean, null);
        if (evalCol && evalCol.type === 'color') {
          if (hexIn) {
            const qIdx = tok.indexOf(hexIn[1]);
            builder.push(
              Decoration.widget({
                widget: new ColorSwatchWidget(evalCol.css, hexIn[1], absStart + qIdx, absStart + qIdx + hexIn[1].length, 'hex'),
                side: -1,
              }).range(absStart + qIdx),
            );
          } else {
            builder.push(
              Decoration.widget({
                widget: new ColorSwatchWidget(evalCol.css, evalCol.hex || '#2563eb', absStart, absStart + tok.length, 'expr'),
                side: -1,
              }).range(absStart),
            );
          }
        }
      } else if (m[2]) {
        const hexVal = tok.slice(1, -1);
        const parsed = TypstScopeEvaluator.parseHexColor(hexVal);
        builder.push(
          Decoration.widget({
            widget: new ColorSwatchWidget(parsed.css, hexVal, absStart + 1, absStart + tok.length - 1, 'hex'),
            side: -1,
          }).range(absStart + 1),
        );
      }
    }
  }
  return Decoration.set(builder, true);
}

const colorSwatchPlugin = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.decorations = buildColorSwatchDecorations(view);
    }
    update(update) {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = buildColorSwatchDecorations(update.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

let activeTooltipObserver = null;
let tooltipScopeProvider = () => null;

function enhanceTooltipNode(root) {
  if (!root || root.nodeType !== 1) return;
  const tooltips = root.classList.contains('cm-tooltip')
    ? [root]
    : Array.from(root.querySelectorAll('.cm-tooltip'));

  for (let i = 0; i < tooltips.length; i++) {
    const tip = tooltips[i];
    if (tip.classList.contains('cm-tooltip-autocomplete')) continue;

    const codeBlocks = tip.querySelectorAll('pre > code');
    if (codeBlocks.length > 0) {
      for (let c = 0; c < codeBlocks.length; c++) {
        const codeEl = codeBlocks[c];
        if (codeEl.getAttribute('data-typst-hl') === '1') continue;
        const rawCode = (codeEl.textContent || '').replace(/\n+$/, '');
        codeEl.innerHTML = TypstSyntaxHighlighter.renderSyntaxSpan(rawCode, 0, 'chip-inner', tooltipScopeProvider());
        codeEl.setAttribute('data-typst-hl', '1');
        if (codeEl.parentElement) codeEl.parentElement.classList.add('tm-md-code');
      }
      continue;
    }

    const hoverTargets = tip.classList.contains('cm-tooltip-hover') || tip.classList.contains('cm-completionInfo')
      ? [tip]
      : Array.from(tip.querySelectorAll('.cm-tooltip-hover, .cm-completionInfo'));

    for (let h = 0; h < hoverTargets.length; h++) {
      const target = hoverTargets[h];
      if (target.getAttribute('data-typst-md') === '1') continue;
      const txt = target.textContent || '';
      if (target.children.length === 0 && txt.includes('```')) {
        target.innerHTML = renderTypstMarkdownHtml(txt, tooltipScopeProvider());
        target.setAttribute('data-typst-md', '1');
      }
    }
  }
}

function ensureTooltipHighlighter(getScope) {
  tooltipScopeProvider = getScope;
  if (activeTooltipObserver || typeof MutationObserver === 'undefined') return;
  activeTooltipObserver = new MutationObserver((mutations) => {
    for (let i = 0; i < mutations.length; i++) {
      const added = mutations[i].addedNodes;
      for (let j = 0; j < added.length; j++) {
        enhanceTooltipNode(added[j]);
      }
    }
  });
  activeTooltipObserver.observe(document.body, { childList: true, subtree: true });
}

export function createTypstCodeEditor(opts) {
  const {
    parentEl,
    initialText,
    isFullSource = false,
    getBlockStart = () => 0,
    getRawSource = () => '',
    getScope = () => null,
    onDocChange,
    onSelectionChange,
    onExitUp,
    onExitDown,
    onEscape,
    onSave,
    onSetHeadingLevel,
  } = opts;

  let suppressEvents = false;
  const readOnlyCompartment = new Compartment();
  const lspCompartment = new Compartment();

  ensureTooltipHighlighter(getScope);

  const lsp = initTinymistLsp();
  let sliceUri = null;
  let pluginUri = fileUriFor(TypstVFS.activeFile);
  let view = null;

  if (!isFullSource) {
    sliceUri = lsp.registerSlice({
      fileName: TypstVFS.activeFile,
      getBlockStart,
      getRawSource,
      getSliceText: () => (view ? view.state.doc.toString() : (initialText || '')),
    });
    pluginUri = sliceUri;
  }

  const headingKeymaps = [0, 1, 2, 3, 4, 5, 6].map((lvl) => ({
    key: `Mod-Alt-${lvl}`,
    run: () => {
      if (onSetHeadingLevel) {
        onSetHeadingLevel(lvl);
        return true;
      }
      return false;
    },
  }));

  const extraKeymaps = [
    ...headingKeymaps,
    {
      key: 'Mod-s',
      run: () => {
        if (onSave) onSave();
        return true;
      },
    },
    {
      key: 'Escape',
      run: () => {
        if (onEscape) {
          onEscape();
          return true;
        }
        return false;
      },
    },
    {
      key: 'ArrowUp',
      run: (cmView) => {
        if (!isFullSource && onExitUp) {
          const head = cmView.state.selection.main.head;
          const line = cmView.state.doc.lineAt(head);
          if (line.number === 1) {
            onExitUp();
            return true;
          }
        }
        return false;
      },
    },
    {
      key: 'ArrowDown',
      run: (cmView) => {
        if (!isFullSource && onExitDown) {
          const head = cmView.state.selection.main.head;
          const line = cmView.state.doc.lineAt(head);
          if (line.number === cmView.state.doc.lines) {
            onExitDown();
            return true;
          }
        }
        return false;
      },
    },
  ];

  const extensions = [
    typstStreamLanguage,
    syntaxHighlighting(typstHighlightStyle),
    createTypstTheme(isFullSource),
    history(),
    drawSelection(),
    bracketMatching(),
    indentOnInput(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    colorSwatchPlugin,
    lspCompartment.of(lsp.client.plugin(pluginUri, 'typst')),
    keymap.of([
      ...extraKeymaps,
      ...completionKeymap,
      ...searchKeymap,
      ...historyKeymap,
      indentWithTab,
      ...defaultKeymap,
    ]),
    readOnlyCompartment.of(EditorState.readOnly.of(false)),
    EditorView.lineWrapping,
    EditorView.updateListener.of((update) => {
      if (suppressEvents) return;

      if (update.docChanged) {
        const newText = update.state.doc.toString();
        const sel = update.state.selection.main;
        if (onDocChange) {
          onDocChange(newText, sel.anchor, sel.head);
        }
      } else if (update.selectionSet && onSelectionChange) {
        const sel = update.state.selection.main;
        onSelectionChange(sel.anchor, sel.head);
      }
    }),
  ];

  if (isFullSource) {
    extensions.push(lineNumbers(), highlightActiveLineGutter());
  }

  const state = EditorState.create({
    doc: initialText || '',
    extensions,
  });

  view = new EditorView({
    state,
    parent: parentEl,
  });

  return {
    view,
    getValue: () => view.state.doc.toString(),
    setValue: (text, anchorOffset, headOffset) => {
      const cur = view.state.doc.toString();
      const targetLen = String(text || '').length;
      const safeAnchor = anchorOffset !== undefined ? Math.max(0, Math.min(targetLen, anchorOffset)) : undefined;
      const safeHead = headOffset !== undefined ? Math.max(0, Math.min(targetLen, headOffset)) : safeAnchor;
      if (cur === text && safeAnchor === undefined) return;
      suppressEvents = true;
      try {
        view.dispatch({
          changes: cur !== text ? { from: 0, to: cur.length, insert: text || '' } : undefined,
          selection: safeAnchor !== undefined ? { anchor: safeAnchor, head: safeHead } : undefined,
        });
      } finally {
        suppressEvents = false;
      }
    },
    setFileUri: (nextFileName) => {
      if (!isFullSource) return;
      const nextUri = fileUriFor(nextFileName);
      if (nextUri === pluginUri) return;
      pluginUri = nextUri;
      view.dispatch({
        effects: lspCompartment.reconfigure(lsp.client.plugin(pluginUri, 'typst')),
      });
    },
    setSelection: (anchor, head) => {
      const len = view.state.doc.length;
      const a = Math.max(0, Math.min(len, anchor));
      const h = Math.max(0, Math.min(len, head !== undefined ? head : anchor));
      suppressEvents = true;
      try {
        view.dispatch({
          selection: { anchor: a, head: h },
          scrollIntoView: true,
        });
      } finally {
        suppressEvents = false;
      }
    },
    openFind: () => openSearchPanel(view),
    triggerCompletion: () => startCompletion(view),
    focus: () => view.focus(),
    hasFocus: () => view.hasFocus,
    destroy: () => {
      if (sliceUri) {
        lsp.unregisterSlice(sliceUri);
        sliceUri = null;
      }
      view.destroy();
    },
  };
}
```

```src/completion.js
import { EditorConfig } from './config.js';
import { TypstUniverseRegistry } from './universe.js';
import { TypstVFS } from './vfs.js';
import { TypstScopeEvaluator } from './scope.js';
import { TypstBidirectionalTranspiler } from './transpiler.js';
import { fileUriFor, offsetToPosition, positionToOffset } from './tinymist/client.js';
import { initTinymistLsp, getTinymistLsp } from './tinymist/lsp-transport.js';

const LSP_KIND_MAP = {
  1: 'txt',
  2: 'fn',
  3: 'fn',
  4: 'fn',
  5: 'fld',
  6: 'var',
  7: 'cls',
  8: 'iface',
  9: 'mod',
  10: 'prop',
  11: 'unit',
  12: 'val',
  13: 'enum',
  14: 'kw',
  15: 'snip',
  16: 'col',
  17: 'file',
  18: 'ref',
  19: 'dir',
  21: 'sym',
};

const WYSIWYG_TO_LSP_KIND = {
  var: 6,
  fn: 3,
  val: 12,
  pkg: 9,
  file: 17,
  ref: 18,
  kw: 14,
  txt: 1,
};

const PARAM_VALUE_OPTIONS = {
  style: [
    { label: '"normal"', insert: 'normal', quotedInsert: 'normal', detail: 'Upright text style' },
    { label: '"italic"', insert: 'italic', quotedInsert: 'italic', detail: 'Italic text style' },
    { label: '"oblique"', insert: 'oblique', quotedInsert: 'oblique', detail: 'Slanted oblique text style' },
  ],
  weight: [
    { label: '"thin"', insert: 'thin', quotedInsert: 'thin', detail: 'Weight 100' },
    { label: '"extralight"', insert: 'extralight', quotedInsert: 'extralight', detail: 'Weight 200' },
    { label: '"light"', insert: 'light', quotedInsert: 'light', detail: 'Weight 300' },
    { label: '"regular"', insert: 'regular', quotedInsert: 'regular', detail: 'Weight 400' },
    { label: '"medium"', insert: 'medium', quotedInsert: 'medium', detail: 'Weight 500' },
    { label: '"semibold"', insert: 'semibold', quotedInsert: 'semibold', detail: 'Weight 600' },
    { label: '"bold"', insert: 'bold', quotedInsert: 'bold', detail: 'Weight 700' },
    { label: '"extrabold"', insert: 'extrabold', quotedInsert: 'extrabold', detail: 'Weight 800' },
    { label: '"black"', insert: 'black', quotedInsert: 'black', detail: 'Weight 900' },
  ],
  shape: [
    { label: 'circle', insert: 'circle', detail: 'Circular node shape' },
    { label: 'rect', insert: 'rect', detail: 'Rectangular node shape' },
    { label: 'ellipse', insert: 'ellipse', detail: 'Elliptical node shape' },
    { label: 'diamond', insert: 'diamond', detail: 'Diamond node shape' },
    { label: 'triangle', insert: 'triangle', detail: 'Triangular node shape' },
    { label: 'hexagon', insert: 'hexagon', detail: 'Hexagonal node shape' },
    { label: 'octagon', insert: 'octagon', detail: 'Octagonal node shape' },
    { label: 'pill', insert: 'pill', detail: 'Rounded pill shape' },
    { label: 'parallelogram', insert: 'parallelogram', detail: 'Parallelogram shape' },
    { label: 'house', insert: 'house', detail: 'House shape' },
    { label: 'chevron', insert: 'chevron', detail: 'Chevron shape' },
  ],
  align: [
    { label: 'left', insert: 'left', detail: 'Align left' },
    { label: 'center', insert: 'center', detail: 'Align center' },
    { label: 'right', insert: 'right', detail: 'Align right' },
    { label: 'top', insert: 'top', detail: 'Align top' },
    { label: 'bottom', insert: 'bottom', detail: 'Align bottom' },
    { label: 'horizon', insert: 'horizon', detail: 'Vertically centered' },
  ],
  alignment: [
    { label: 'left', insert: 'left', detail: 'Align left' },
    { label: 'center', insert: 'center', detail: 'Align center' },
    { label: 'right', insert: 'right', detail: 'Align right' },
  ],
  justify: [
    { label: 'true', insert: 'true', detail: 'Enable text justification' },
    { label: 'false', insert: 'false', detail: 'Disable text justification' },
  ],
  breakable: [
    { label: 'true', insert: 'true', detail: 'Allow breaking across pages' },
    { label: 'false', insert: 'false', detail: 'Keep together on one page' },
  ],
  reflow: [
    { label: 'true', insert: 'true', detail: 'Reflow surrounding layout' },
    { label: 'false', insert: 'false', detail: 'Keep original layout bounds' },
  ],
  paper: [
    { label: '"a4"', insert: 'a4', quotedInsert: 'a4', detail: '210 × 297 mm' },
    { label: '"us-letter"', insert: 'us-letter', quotedInsert: 'us-letter', detail: '8.5 × 11 in' },
    { label: '"a5"', insert: 'a5', quotedInsert: 'a5', detail: '148 × 210 mm' },
    { label: '"legal"', insert: 'legal', quotedInsert: 'legal', detail: '8.5 × 14 in' },
  ],
  numbering: [
    { label: '"1."', insert: '1.', quotedInsert: '1.', detail: 'Decimal numbering' },
    { label: '"1.1"', insert: '1.1', quotedInsert: '1.1', detail: 'Hierarchical numbering' },
    { label: '"(1)"', insert: '(1)', quotedInsert: '(1)', detail: 'Parenthesized numbering' },
    { label: '"I."', insert: 'I.', quotedInsert: 'I.', detail: 'Roman numerals' },
    { label: 'none', insert: 'none', detail: 'No numbering' },
  ],
  dir: [
    { label: 'ltr', insert: 'ltr', detail: 'Left to right' },
    { label: 'rtl', insert: 'rtl', detail: 'Right to left' },
    { label: 'ttb', insert: 'ttb', detail: 'Top to bottom' },
    { label: 'btt', insert: 'btt', detail: 'Bottom to top' },
  ],
  fill: [
    { label: 'none', insert: 'none', detail: 'Transparent / no fill' },
    { label: 'white', insert: 'white', detail: 'White color' },
    { label: 'black', insert: 'black', detail: 'Black color' },
    { label: 'rgb("#")', insert: 'rgb("#")', detail: 'Hex RGB color' },
    { label: 'luma(240)', insert: 'luma(240)', detail: 'Grayscale luma' },
  ],
  stroke: [
    { label: 'none', insert: 'none', detail: 'No stroke' },
    { label: '0.5pt + black', insert: '0.5pt + black', detail: 'Thin black border' },
    { label: '1pt + gray', insert: '1pt + gray', detail: '1pt gray border' },
  ],
};

const MARKUP_PRIORITY = new Map([
  ['table', 1], ['figure', 2], ['image', 3], ['rect', 4], ['align', 5],
  ['text', 6], ['emph', 7], ['strong', 8], ['underline', 9], ['strike', 10],
  ['highlight', 11], ['footnote', 12], ['outline', 13], ['pagebreak', 14],
  ['v', 15], ['h', 16], ['line', 17], ['quote', 18], ['columns', 19],
  ['link', 20], ['ref', 21], ['cite', 22], ['block', 23], ['box', 24],
  ['set', 25], ['let', 26], ['show', 27], ['import', 28],
]);

function parseSnippetText(rawInsert) {
  const str = String(rawInsert || '');
  let cursorBack = 0;
  let cleaned = '';
  let firstStopIdx = -1;
  let i = 0;

  while (i < str.length) {
    if (str[i] === '\\' && i + 1 < str.length && (str[i + 1] === '$' || str[i + 1] === '}')) {
      cleaned += str[i + 1];
      i += 2;
      continue;
    }
    if (str[i] === '$') {
      const braceMatch = str.slice(i).match(/^\$\{(\d+)(?::([^}]*))?\}/);
      if (braceMatch) {
        const placeholder = braceMatch[2] || '';
        if (firstStopIdx === -1) firstStopIdx = cleaned.length + placeholder.length;
        cleaned += placeholder;
        i += braceMatch[0].length;
        continue;
      }
      const simpleMatch = str.slice(i).match(/^\$(\d+)/);
      if (simpleMatch) {
        if (firstStopIdx === -1) firstStopIdx = cleaned.length;
        i += simpleMatch[0].length;
        continue;
      }
    }
    cleaned += str[i];
    i++;
  }

  if (firstStopIdx !== -1 && firstStopIdx <= cleaned.length) {
    cursorBack = cleaned.length - firstStopIdx;
  }
  return { text: cleaned, cursorBack };
}

function formatDocumentation(doc) {
  if (!doc) return '';
  if (typeof doc === 'string') return doc;
  if (typeof doc.value === 'string') return doc.value;
  return '';
}

function isInsideCodeRegion(rawSource, offset) {
  const before = rawSource.slice(0, offset);
  let dp = 0;
  let db = 0;
  let dbrace = 0;
  let inQ = null;
  for (let i = 0; i < before.length; i++) {
    const ch = before[i];
    if (inQ) {
      if (ch === '\\') { i++; continue; }
      if (ch === inQ) inQ = null;
      continue;
    }
    if (ch === '/' && before[i + 1] === '/') {
      const nl = before.indexOf('\n', i + 2);
      if (nl === -1) return false;
      i = nl;
      continue;
    }
    if (ch === '"') inQ = '"';
    else if (ch === '(') dp++;
    else if (ch === ')') dp = Math.max(0, dp - 1);
    else if (ch === '[') db++;
    else if (ch === ']') db = Math.max(0, db - 1);
    else if (ch === '{') dbrace++;
    else if (ch === '}') dbrace = Math.max(0, dbrace - 1);
  }
  if (dbrace > 0 || dp > 0) return true;
  const lineStart = rawSource.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
  const lineBefore = rawSource.slice(lineStart, offset).trimStart();
  return /^#(let|set|show|import|include|if|for|while)\b/.test(lineBefore);
}

function collectLocalSymbols(rawSource, cursorOffset, scope) {
  const vars = [];
  const fns = [];
  const labels = [];
  const seenVar = new Set();
  const seenFn = new Set();
  const seenLbl = new Set();

  const builtinColors = TypstScopeEvaluator.namedColors || {};
  if (scope && scope.vars) {
    const keys = Object.keys(scope.vars);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (Object.prototype.hasOwnProperty.call(builtinColors, k)) continue;
      if (!seenVar.has(k)) {
        seenVar.add(k);
        const val = scope.vars[k];
        const detail = val?.value !== undefined ? String(val.value) : (val?.hex || val?.css || 'local variable');
        vars.push({ name: k, kind: 'var', detail });
      }
    }
  }
  if (scope && scope.fns) {
    const fKeys = Object.keys(scope.fns);
    for (let i = 0; i < fKeys.length; i++) {
      const fn = fKeys[i];
      if (!seenFn.has(fn)) {
        seenFn.add(fn);
        const fObj = scope.fns[fn];
        const sig = fn + '(' + (fObj?.params || []).join(', ') + ')';
        fns.push({ name: fn, kind: 'fn', detail: sig, params: fObj?.params || [] });
      }
    }
  }

  const sliceBefore = rawSource.slice(0, cursorOffset);
  const letFnRe = /(?:^|[\s;{])#?let\s+([a-zA-Z_][a-zA-Z0-9_-]*)\s*\(([^)]*)\)\s*=/g;
  let m;
  while ((m = letFnRe.exec(sliceBefore)) !== null) {
    const fnName = m[1];
    if (!seenFn.has(fnName)) {
      seenFn.add(fnName);
      const pList = m[2].split(',').map((s) => s.trim()).filter(Boolean);
      fns.push({ name: fnName, kind: 'fn', detail: fnName + '(' + pList.join(', ') + ')', params: pList });
    }
  }

  const letVarRe = /(?:^|[\s;{])#?let\s+([a-zA-Z_][a-zA-Z0-9_-]*)\s*=\s*([^\n;]+)/g;
  while ((m = letVarRe.exec(sliceBefore)) !== null) {
    const vName = m[1];
    if (!seenVar.has(vName) && !seenFn.has(vName)) {
      seenVar.add(vName);
      vars.push({ name: vName, kind: 'var', detail: m[2].trim().slice(0, 48) });
    }
  }

  const lambdaRe = /([a-zA-Z_][a-zA-Z0-9_-]*)\s*=>/g;
  while ((m = lambdaRe.exec(sliceBefore)) !== null) {
    if (!seenVar.has(m[1])) {
      seenVar.add(m[1]);
      vars.push({ name: m[1], kind: 'var', detail: 'closure parameter' });
    }
  }

  const forRe = /\bfor\s+([a-zA-Z_][a-zA-Z0-9_-]*)\s+in\b/g;
  while ((m = forRe.exec(sliceBefore)) !== null) {
    if (!seenVar.has(m[1])) {
      seenVar.add(m[1]);
      vars.push({ name: m[1], kind: 'var', detail: 'loop variable' });
    }
  }

  const labelRe = /<([a-zA-Z_][a-zA-Z0-9_:-]*)>/g;
  while ((m = labelRe.exec(rawSource)) !== null) {
    if (!seenLbl.has(m[1])) {
      seenLbl.add(m[1]);
      labels.push(m[1]);
    }
  }

  return { vars, fns, labels };
}

var TypstCompletionEngine = {
  onAsyncUpdate: null,
  onDiagnosticsUpdate: null,

  _bootstrapped: false,
  _bootstrapPromise: null,
  _lspDiagnosticsByUri: new Map(),

  _lastCompletionKey: null,
  _lastCompletionResult: [],
  _pendingCompletionKey: null,
  _pendingAutoOpen: false,
  _lastSignatureHelp: null,
  _resolvedCache: new Map(),

  isReady: function() {
    const lsp = getTinymistLsp();
    return Boolean(lsp && lsp.isReady() && this._bootstrapped);
  },

  getDiagnostics: function(fileName) {
    const uri = fileUriFor(fileName || TypstVFS.activeFile);
    return this._lspDiagnosticsByUri.get(uri) || [];
  },

  getLastError: function() {
    const lsp = getTinymistLsp();
    return lsp ? lsp.getLastError() : null;
  },

  bootstrapFromWasm: function(compilerVersion) {
    if (this._bootstrapPromise) return this._bootstrapPromise;
    var self = this;

    const lsp = initTinymistLsp({
      compilerVersion,
      completionEnricher: function(rawResult, fullText, globalOffset) {
        return self._enrichCmLspCompletion(rawResult, fullText, globalOffset);
      },
      resolveHandler: function(item) {
        return item;
      },
      onDiagnostics: function(params) {
        const uri = params?.uri || fileUriFor(TypstVFS.activeFile);
        const diags = Array.isArray(params?.diagnostics) ? params.diagnostics : [];
        const mapped = diags.map(function(d) {
          return {
            severity: d.severity === 1 ? 'error' : (d.severity === 2 ? 'warning' : 'info'),
            source: d.source || 'tinymist',
            message: d.message || '',
            range: d.range || null,
            uri,
          };
        });
        self._lspDiagnosticsByUri.set(uri, mapped);
        const activeUri = fileUriFor(TypstVFS.activeFile);
        if (uri === activeUri && self.onDiagnosticsUpdate) {
          self.onDiagnosticsUpdate(mapped);
        }
      },
      onError: function() {
        if (self.onDiagnosticsUpdate) {
          self.onDiagnosticsUpdate(self.getDiagnostics());
        }
      },
    });

    this._bootstrapPromise = lsp.ready.then(function() {
      self._bootstrapped = true;
      if (self.onAsyncUpdate) self.onAsyncUpdate(false);
      return true;
    }).catch(function() {
      return false;
    });

    return this._bootstrapPromise;
  },

  syncAllWorkspaceFiles: async function() {
    const lsp = getTinymistLsp();
    if (!lsp) return;
    await lsp.syncAllWorkspaceFiles();
  },

  syncDocument: async function(rawSource, fileName) {
    const lsp = getTinymistLsp();
    if (!lsp) return 0;
    const uri = fileUriFor(fileName || TypstVFS.activeFile);
    return await lsp.syncDocument(uri, rawSource);
  },

  detectContext: function(rawSource, offset) {
    var lineStart = rawSource.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
    var lineEnd = rawSource.indexOf('\n', offset);
    if (lineEnd === -1) lineEnd = rawSource.length;

    var beforeOnLine = rawSource.slice(lineStart, offset);
    var afterOnLine = rawSource.slice(offset, lineEnd);
    var beforeAll = rawSource.slice(Math.max(0, offset - 400), offset);

    var trailingWordMatch = afterOnLine.match(/^([a-zA-Z0-9_-]+)/);
    var trailingWord = trailingWordMatch ? trailingWordMatch[1] : '';
    var isMidToken = trailingWord.length > 0;

    var dollarCount = 0;
    var lastDollarIdx = -1;
    for (var i = 0; i < beforeOnLine.length; i++) {
      if (beforeOnLine[i] === '$' && (i === 0 || beforeOnLine[i - 1] !== '\\')) {
        dollarCount++;
        lastDollarIdx = i;
      }
    }
    if (dollarCount % 2 === 1) {
      var mathPrefix = beforeOnLine.slice(lastDollarIdx + 1);
      if (((mathPrefix.match(/"/g) || []).length % 2) === 1) return { mode: 'math-quoted' };
      var mIdent = mathPrefix.match(/([a-zA-Z_][a-zA-Z0-9_.:-]*)$/);
      return {
        mode: 'math',
        query: isMidToken ? '' : (mIdent ? mIdent[1] : ''),
        triggerCharacter: mIdent ? null : '$',
        midToken: isMidToken,
        tokenStart: offset - (mIdent ? mIdent[1].length : 0),
        tokenEnd: offset + trailingWord.length,
      };
    }

    var atRef = beforeOnLine.match(/@([a-zA-Z0-9_:-]*)$/);
    if (atRef) {
      return {
        mode: 'label-ref',
        query: isMidToken ? '' : atRef[1],
        triggerCharacter: atRef[1] ? null : '@',
        midToken: isMidToken,
        tokenStart: offset - atRef[1].length,
        tokenEnd: offset + trailingWord.length,
      };
    }
    var labelOpen = beforeAll.match(/<([a-zA-Z0-9_:-]*)$/);
    if (labelOpen && /#ref\s*\($/.test(beforeAll.slice(0, beforeAll.length - labelOpen[0].length))) {
      return {
        mode: 'label-ref',
        query: isMidToken ? '' : labelOpen[1],
        triggerCharacter: labelOpen[1] ? null : '<',
        midToken: isMidToken,
        tokenStart: offset - labelOpen[1].length,
        tokenEnd: offset + trailingWord.length,
      };
    }

    var importQuote = beforeOnLine.match(/#import\s+"([^"]*)$/);
    if (importQuote) {
      var afterImportQ = afterOnLine.match(/^([^"\n]*)/);
      var importTrail = afterImportQ ? afterImportQ[1] : '';
      return {
        mode: 'quote-import',
        query: importTrail ? '' : importQuote[1],
        triggerCharacter: importQuote[1] ? null : '"',
        midToken: importTrail.length > 0,
        tokenStart: offset - importQuote[1].length,
        tokenEnd: offset + importTrail.length,
      };
    }
    var imageQuote = beforeOnLine.match(/#?image\(\s*"([^"]*)$/);
    if (imageQuote) {
      var afterImgQ = afterOnLine.match(/^([^"\n]*)/);
      var imgTrail = afterImgQ ? afterImgQ[1] : '';
      return {
        mode: 'quote-image',
        query: imgTrail ? '' : imageQuote[1],
        triggerCharacter: imageQuote[1] ? null : '"',
        midToken: imgTrail.length > 0,
        tokenStart: offset - imageQuote[1].length,
        tokenEnd: offset + imgTrail.length,
      };
    }
    var namedParamQuote = beforeOnLine.match(/([a-zA-Z_][a-zA-Z0-9_-]*)\s*:\s*"([^"]*)$/);
    if (namedParamQuote) {
      var afterParamQ = afterOnLine.match(/^([a-zA-Z0-9_.-]*)/);
      var paramTrail = afterParamQ ? afterParamQ[1] : '';
      return {
        mode: 'quote-param',
        paramName: namedParamQuote[1],
        query: paramTrail ? '' : namedParamQuote[2],
        triggerCharacter: namedParamQuote[2] ? null : '"',
        midToken: paramTrail.length > 0,
        inCall: true,
        tokenStart: offset - namedParamQuote[2].length,
        tokenEnd: offset + paramTrail.length,
      };
    }

    var parenDepth = 0;
    var lastCommaOrParen = -1;
    for (var p = beforeAll.length - 1; p >= 0; p--) {
      var ch = beforeAll[p];
      if (ch === ')') parenDepth++;
      else if (ch === '(') {
        if (parenDepth === 0) { lastCommaOrParen = p; break; }
        parenDepth--;
      } else if (ch === ',' && parenDepth === 0) {
        lastCommaOrParen = p;
        break;
      }
    }
    if (lastCommaOrParen !== -1) {
      var inside = beforeAll.slice(lastCommaOrParen + 1);
      var insideTrim = inside.trimStart();
      if (inside.indexOf('\n\n') === -1 && inside.length < 220) {
        var fnMatch = beforeAll.slice(0, lastCommaOrParen + 1).match(/([a-zA-Z_][a-zA-Z0-9_.-]*)\s*\($/);
        var colonPos = inside.lastIndexOf(':');
        if (colonPos !== -1 && /^[a-zA-Z_][a-zA-Z0-9_-]*\s*:\s*[a-zA-Z0-9_"-]*$/.test(insideTrim)) {
          var pvName = inside.slice(0, colonPos).trim();
          var pvQuery = (inside.slice(colonPos + 1).match(/([a-zA-Z0-9_"-]*)$/) || ['', ''])[1];
          var pvTokenStart = pvQuery ? offset - pvQuery.length : offset;
          return {
            mode: 'param-value',
            fnName: fnMatch ? fnMatch[1] : null,
            paramName: pvName,
            query: isMidToken ? '' : pvQuery,
            triggerCharacter: pvQuery ? null : ':',
            midToken: isMidToken,
            inCall: true,
            tokenStart: pvTokenStart,
            tokenEnd: offset + trailingWord.length,
          };
        }
        var pnIdent = inside.match(/([a-zA-Z_][a-zA-Z0-9_.-]*)$/);
        if (pnIdent && !/:\s*\S+\s+\S+$/.test(insideTrim)) {
          return {
            mode: 'param-name',
            fnName: fnMatch ? fnMatch[1] : null,
            query: isMidToken ? '' : pnIdent[1],
            midToken: isMidToken,
            inCall: true,
            tokenStart: offset - pnIdent[1].length,
            tokenEnd: offset + trailingWord.length,
          };
        }
        if (insideTrim === '' && (beforeAll[lastCommaOrParen] === '(' || beforeAll[lastCommaOrParen] === ',')) {
          return {
            mode: 'call-open',
            fnName: fnMatch ? fnMatch[1] : null,
            query: '',
            inCall: true,
            midToken: isMidToken,
            triggerCharacter: beforeAll[lastCommaOrParen],
            tokenStart: offset,
            tokenEnd: offset + trailingWord.length,
          };
        }
      }
    }

    var setTarget = beforeOnLine.match(/#(?:set|show)\s+([a-zA-Z_][a-zA-Z0-9_.-]*)$/);
    if (setTarget) {
      return {
        mode: 'code',
        query: isMidToken ? '' : setTarget[1],
        midToken: isMidToken,
        tokenStart: offset - setTarget[1].length,
        tokenEnd: offset + trailingWord.length,
      };
    }

    var dotAccess = beforeOnLine.match(/([a-zA-Z_][a-zA-Z0-9_-]*\.[a-zA-Z0-9_.-]*)$/);
    if (dotAccess) {
      return {
        mode: 'code',
        query: isMidToken ? '' : dotAccess[1],
        triggerCharacter: dotAccess[1].endsWith('.') ? '.' : null,
        midToken: isMidToken,
        tokenStart: offset - dotAccess[1].length,
        tokenEnd: offset + trailingWord.length,
      };
    }

    var hashMatch = beforeOnLine.match(/#([a-zA-Z0-9_.-]*)$/);
    if (hashMatch) {
      var q = hashMatch[1] || '';
      return {
        mode: 'code',
        query: isMidToken ? '' : q,
        triggerCharacter: q === '' ? '#' : null,
        midToken: isMidToken,
        tokenStart: offset - q.length,
        tokenEnd: offset + trailingWord.length,
      };
    }

    if (isInsideCodeRegion(rawSource, offset)) {
      var bareIdent = beforeOnLine.match(/([a-zA-Z_][a-zA-Z0-9_-]*)$/);
      if (bareIdent) {
        return {
          mode: 'code-ident',
          query: isMidToken ? '' : bareIdent[1],
          midToken: isMidToken,
          tokenStart: offset - bareIdent[1].length,
          tokenEnd: offset + trailingWord.length,
        };
      }
    }

    return null;
  },

  _enrichCmLspCompletion: function(rawResult, rawSource, cursorOffset) {
    const ctx = this.detectContext(rawSource, cursorOffset);
    if (ctx && ctx.mode === 'math-quoted') {
      return { isIncomplete: false, items: [] };
    }
    const activeCtx = ctx || {
      mode: 'manual',
      query: '',
      tokenStart: cursorOffset,
      tokenEnd: cursorOffset,
    };

    const rawList = Array.isArray(rawResult) ? rawResult : (Array.isArray(rawResult?.items) ? rawResult.items : []);
    const isIncomplete = Boolean(!Array.isArray(rawResult) && rawResult?.isIncomplete);
    const isCodeRegion = isInsideCodeRegion(rawSource, cursorOffset);
    const compiledScope = TypstBidirectionalTranspiler.compile(rawSource, [cursorOffset]).scope;
    const locals = collectLocalSymbols(rawSource, cursorOffset, compiledScope);

    const localNames = new Set([
      ...locals.vars.map((v) => v.name),
      ...locals.fns.map((f) => f.name),
    ]);

    const itemsByKey = new Map();
    for (let i = 0; i < rawList.length; i++) {
      const it = rawList[i];
      if (!it || !it.label) continue;
      const baseLabel = String(it.label).replace(/^#/, '');
      let prioPrefix = '2_';
      if (localNames.has(baseLabel)) {
        prioPrefix = '0_';
      } else if (!isCodeRegion && (activeCtx.mode === 'code' || activeCtx.mode === 'manual')) {
        const mRank = MARKUP_PRIORITY.get(baseLabel);
        if (mRank !== undefined) {
          prioPrefix = '1_' + String(mRank).padStart(3, '0') + '_';
        }
      }
      const enrichedItem = {
        ...it,
        sortText: prioPrefix + String(it.sortText || it.label),
      };
      itemsByKey.set(baseLabel, enrichedItem);
    }

    const tokenRange = {
      start: offsetToPosition(rawSource, activeCtx.tokenStart),
      end: offsetToPosition(rawSource, activeCtx.tokenEnd),
    };

    const addSynthetic = (label, kindName, insertText, detail, sortKey, isSnippet) => {
      if (itemsByKey.has(label)) return;
      itemsByKey.set(label, {
        label,
        kind: WYSIWYG_TO_LSP_KIND[kindName] || 1,
        detail,
        insertText,
        insertTextFormat: isSnippet ? 2 : 1,
        filterText: label,
        sortText: sortKey,
        textEdit: { range: tokenRange, newText: insertText },
        data: { __synthetic: true },
      });
    };

    if (activeCtx.mode === 'param-value' || activeCtx.mode === 'quote-param') {
      const pName = (activeCtx.paramName || '').toLowerCase();
      const paramOpts = PARAM_VALUE_OPTIONS[pName] || [];
      for (let i = 0; i < paramOpts.length; i++) {
        const opt = paramOpts[i];
        const insertStr = activeCtx.mode === 'quote-param'
          ? (opt.quotedInsert !== undefined ? opt.quotedInsert : opt.insert.replace(/^"|"$/g, ''))
          : opt.insert;
        const labelStr = activeCtx.mode === 'quote-param' ? insertStr : opt.label;
        addSynthetic(labelStr, 'val', insertStr, opt.detail || '', '0_' + String(i).padStart(3, '0'), false);
      }
    }

    if (activeCtx.mode !== 'quote-import' && activeCtx.mode !== 'quote-image' && activeCtx.mode !== 'label-ref') {
      const needsHash = activeCtx.mode === 'manual' && !isCodeRegion;
      for (let v = 0; v < locals.vars.length; v++) {
        const lv = locals.vars[v];
        addSynthetic(lv.name, 'var', (needsHash ? '#' : '') + lv.name, lv.detail, '0_0_' + lv.name, false);
      }
      for (let f = 0; f < locals.fns.length; f++) {
        const lf = locals.fns[f];
        addSynthetic(lf.name, 'fn', (needsHash ? '#' : '') + lf.name + '($1)', lf.detail, '0_1_' + lf.name, true);
      }
    }

    if (activeCtx.mode === 'quote-import') {
      const pkgs = TypstUniverseRegistry.search(activeCtx.query || '');
      for (let i = 0; i < Math.min(16, pkgs.length); i++) {
        addSynthetic(pkgs[i].spec, 'pkg', pkgs[i].spec, pkgs[i].description, '0_' + pkgs[i].spec, false);
      }
    }

    if (activeCtx.mode === 'quote-image') {
      const imgs = TypstVFS.getImageFiles();
      for (let i = 0; i < imgs.length; i++) {
        addSynthetic(imgs[i], 'file', imgs[i], 'Workspace image', '0_' + imgs[i], false);
      }
    }

    return {
      isIncomplete,
      items: Array.from(itemsByKey.values()),
    };
  },

  triggerManualCompletion: function(rawSource, cursorOffset, fileName, manual, allowAutoOpen) {
    var ctx = this.detectContext(rawSource, cursorOffset) || {
      mode: 'manual',
      query: '',
      tokenStart: cursorOffset,
      tokenEnd: cursorOffset,
    };
    this._requestTinymistCompletion(rawSource, cursorOffset, ctx, fileName, true, true);
  },

  getCompletions: function(rawSource, cursorOffset, scope, fileName, manual, allowAutoOpen) {
    var ctx = this.detectContext(rawSource, cursorOffset);
    if (!manual && (!ctx || ctx.mode === 'math-quoted')) return null;

    if (!manual && ctx && ctx.midToken) {
      return null;
    }

    var activeCtx = ctx || {
      mode: 'manual',
      query: '',
      tokenStart: cursorOffset,
      tokenEnd: cursorOffset,
    };

    if (!manual && activeCtx.mode === 'math' && !activeCtx.query) {
      return null;
    }
    if (!manual && activeCtx.mode === 'call-open') {
      return null;
    }

    const key = (fileName || TypstVFS.activeFile) + '@' + cursorOffset + ':' + rawSource.length + ':' + activeCtx.mode + ':' + (activeCtx.query || '');
    if (this._lastCompletionKey !== key) {
      this._requestTinymistCompletion(rawSource, cursorOffset, activeCtx, fileName, Boolean(manual), Boolean(allowAutoOpen || manual));
    } else if (allowAutoOpen || manual) {
      this._pendingAutoOpen = true;
    }

    const lspRaw = this._lastCompletionKey === key ? this._lastCompletionResult.slice() : [];
    return this._mergeAndRankCompletions(lspRaw, rawSource, cursorOffset, scope, activeCtx);
  },

  _mergeAndRankCompletions: function(lspItems, rawSource, cursorOffset, scope, ctx) {
    const q = (ctx.query || '').toLowerCase();
    const isCodeRegion = isInsideCodeRegion(rawSource, cursorOffset);
    const locals = collectLocalSymbols(rawSource, cursorOffset, scope);
    const byKey = new Map();

    const putCandidate = (cand, preferNew) => {
      const cleanLabel = String(cand.label || '').replace(/^#/, '');
      const k = cleanLabel + ':' + cand.kind;
      const existing = byKey.get(k);
      if (!existing) {
        byKey.set(k, cand);
      } else if (preferNew) {
        byKey.set(k, {
          ...cand,
          priority: Math.min(existing.priority, cand.priority),
          modeLabel: existing.modeLabel || cand.modeLabel,
        });
      }
    };

    if (ctx.mode === 'param-value' || ctx.mode === 'quote-param') {
      const pName = (ctx.paramName || '').toLowerCase();
      const paramOpts = PARAM_VALUE_OPTIONS[pName] || [];
      for (let i = 0; i < paramOpts.length; i++) {
        const opt = paramOpts[i];
        const insertStr = ctx.mode === 'quote-param'
          ? (opt.quotedInsert !== undefined ? opt.quotedInsert : opt.insert.replace(/^"|"$/g, ''))
          : opt.insert;
        const labelStr = ctx.mode === 'quote-param' ? insertStr : opt.label;
        if (q && !labelStr.toLowerCase().includes(q) && !insertStr.toLowerCase().includes(q)) continue;
        putCandidate({
          modeLabel: (ctx.paramName || 'parameter') + ' options',
          label: labelStr,
          kind: 'val',
          insert: insertStr,
          cursorBack: 0,
          detail: opt.detail || '',
          priority: 1,
          sortText: String(i).padStart(3, '0'),
          tokenStart: ctx.tokenStart,
          tokenEnd: ctx.tokenEnd,
        }, false);
      }
    }

    if (ctx.mode !== 'quote-import' && ctx.mode !== 'quote-image' && ctx.mode !== 'label-ref') {
      const needsHash = ctx.mode === 'manual' && !isCodeRegion;
      for (let v = 0; v < locals.vars.length; v++) {
        const lv = locals.vars[v];
        if (q && !lv.name.toLowerCase().includes(q)) continue;
        putCandidate({
          modeLabel: 'Local Scope',
          label: lv.name,
          kind: 'var',
          insert: (needsHash ? '#' : '') + lv.name,
          cursorBack: 0,
          detail: lv.detail,
          priority: 0,
          sortText: '0_' + lv.name,
          tokenStart: ctx.tokenStart,
          tokenEnd: ctx.tokenEnd,
        }, false);
      }
      for (let f = 0; f < locals.fns.length; f++) {
        const lf = locals.fns[f];
        if (q && !lf.name.toLowerCase().includes(q)) continue;
        putCandidate({
          modeLabel: 'Local Scope',
          label: lf.name,
          kind: 'fn',
          insert: (needsHash ? '#' : '') + lf.name + '()',
          cursorBack: 1,
          detail: lf.detail,
          priority: 0,
          sortText: '1_' + lf.name,
          tokenStart: ctx.tokenStart,
          tokenEnd: ctx.tokenEnd,
        }, false);
      }
    }

    if (ctx.mode === 'label-ref') {
      for (let l = 0; l < locals.labels.length; l++) {
        const lbl = locals.labels[l];
        if (q && !lbl.toLowerCase().includes(q)) continue;
        putCandidate({
          modeLabel: 'Labels',
          label: lbl,
          kind: 'ref',
          insert: lbl,
          cursorBack: 0,
          detail: 'Document label',
          priority: 0,
          sortText: '0_' + lbl,
          tokenStart: ctx.tokenStart,
          tokenEnd: ctx.tokenEnd,
        }, false);
      }
    }

    for (let i = 0; i < lspItems.length; i++) {
      const it = lspItems[i];
      const baseLabel = String(it.label).replace(/^#/, '');
      let prio = 2;
      if (locals.vars.some((v) => v.name === baseLabel) || locals.fns.some((f) => f.name === baseLabel)) {
        prio = 0;
      } else if (!isCodeRegion && (ctx.mode === 'code' || ctx.mode === 'manual')) {
        const mRank = MARKUP_PRIORITY.get(baseLabel);
        if (mRank !== undefined) {
          prio = 1;
        }
      }
      putCandidate({
        ...it,
        priority: prio,
        markupRank: MARKUP_PRIORITY.get(baseLabel) || 999,
      }, true);
    }

    if (ctx.mode === 'quote-import') {
      const pkgs = TypstUniverseRegistry.search(ctx.query || '');
      for (let i = 0; i < Math.min(12, pkgs.length); i++) {
        const pkg = pkgs[i];
        putCandidate({
          modeLabel: 'Typst Universe',
          label: pkg.spec,
          kind: 'pkg',
          insert: pkg.spec,
          cursorBack: 0,
          detail: pkg.description,
          priority: 3,
          sortText: pkg.spec,
          tokenStart: ctx.tokenStart,
          tokenEnd: ctx.tokenEnd,
        }, false);
      }
    }

    if (ctx.mode === 'quote-image') {
      const imgs = TypstVFS.getImageFiles();
      for (let i = 0; i < imgs.length; i++) {
        const fn = imgs[i];
        if (q && !fn.toLowerCase().includes(q)) continue;
        putCandidate({
          modeLabel: 'Workspace Images',
          label: fn,
          kind: 'file',
          insert: fn,
          cursorBack: 0,
          detail: 'Workspace image',
          priority: 1,
          sortText: fn,
          tokenStart: ctx.tokenStart,
          tokenEnd: ctx.tokenEnd,
        }, false);
      }
    }

    const out = Array.from(byKey.values());
    out.sort(function(a, b) {
      if (a.priority !== b.priority) return a.priority - b.priority;
      if (q) {
        const aStarts = a.label.toLowerCase().startsWith(q) ? 0 : 1;
        const bStarts = b.label.toLowerCase().startsWith(q) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
      }
      if (a.priority === 1 && a.markupRank !== undefined && b.markupRank !== undefined && a.markupRank !== b.markupRank) {
        return a.markupRank - b.markupRank;
      }
      return String(a.sortText || a.label).localeCompare(String(b.sortText || b.label));
    });

    const capped = out.slice(0, 32);
    return capped.length ? capped : null;
  },

  getActiveSignatureHint: function() {
    return this._lastSignatureHelp;
  },

  _fetchTinymistCompletion: async function(rawSource, cursorOffset, ctx, fileName, manual) {
    const lsp = getTinymistLsp();
    if (!lsp || !lsp.isReady()) return { items: [], isIncomplete: false };

    const fName = fileName || TypstVFS.activeFile;
    const uri = fileUriFor(fName);
    await lsp.syncDocument(uri, rawSource);
    const pos = offsetToPosition(rawSource, cursorOffset);

    const caps = lsp.getCapabilities();
    const triggerCharacters = caps?.completionProvider?.triggerCharacters || [];
    const canUseTriggerChar = ctx.triggerCharacter && triggerCharacters.includes(ctx.triggerCharacter);
    const completionContext = manual
      ? { triggerKind: 1 }
      : canUseTriggerChar
        ? { triggerKind: 2, triggerCharacter: ctx.triggerCharacter }
        : { triggerKind: 1 };

    const reqs = [
      lsp.requestInternal('textDocument/completion', {
        textDocument: { uri },
        position: pos,
        context: completionContext,
      }),
    ];

    if (ctx.inCall && caps?.signatureHelpProvider) {
      reqs.push(
        lsp
          .requestInternal('textDocument/signatureHelp', {
            textDocument: { uri },
            position: pos,
            context: { triggerKind: 1, isRetrigger: false },
          })
          .catch(function() { return null; }),
      );
    }

    const [res, sigRes] = await Promise.all(reqs);

    if (sigRes && Array.isArray(sigRes.signatures) && sigRes.signatures.length > 0) {
      const activeSig = sigRes.signatures[sigRes.activeSignature || 0] || sigRes.signatures[0];
      this._lastSignatureHelp = {
        label: activeSig.label,
        activeParameter: sigRes.activeParameter ?? activeSig.activeParameter ?? 0,
        parameters: activeSig.parameters || [],
      };
    } else if (!ctx.inCall) {
      this._lastSignatureHelp = null;
    }

    const rawList = Array.isArray(res) ? res : (Array.isArray(res?.items) ? res.items : []);
    const isIncomplete = Boolean(!Array.isArray(res) && res?.isIncomplete);
    return {
      items: this._normalizeLspItems(rawList, rawSource, ctx),
      isIncomplete,
    };
  },

  _requestTinymistCompletion: async function(rawSource, cursorOffset, ctx, fileName, manual, allowAutoOpen) {
    const lsp = getTinymistLsp();
    if (!lsp || !this._bootstrapped) return;
    const fName = fileName || TypstVFS.activeFile;
    const key = fName + '@' + cursorOffset + ':' + rawSource.length + ':' + ctx.mode + ':' + (ctx.query || '');

    this._pendingAutoOpen = Boolean(allowAutoOpen || manual);
    if (this._pendingCompletionKey === key) return;
    this._pendingCompletionKey = key;

    try {
      const res = await this._fetchTinymistCompletion(rawSource, cursorOffset, ctx, fName, manual);
      this._pendingCompletionKey = null;
      this._lastCompletionKey = key;
      this._lastCompletionResult = res.items;
      if (this.onAsyncUpdate) this.onAsyncUpdate(this._pendingAutoOpen);
    } catch (err) {
      this._pendingCompletionKey = null;
      if (err && (err.code === -32800 || err.code === -32801)) return;
    }
  },

  _normalizeLspItems: function(rawItems, rawSource, ctx) {
    const q = (ctx.query || '').toLowerCase();
    const out = [];
    const headerTitle = this._lastSignatureHelp?.label
      ? this._lastSignatureHelp.label
      : 'Tinymist LSP';

    for (let i = 0; i < rawItems.length; i++) {
      const it = rawItems[i];
      if (!it || !it.label) continue;
      const label = String(it.label);
      const filterTarget = String(it.filterText || label).toLowerCase();
      if (q && !filterTarget.includes(q) && !label.toLowerCase().includes(q)) {
        continue;
      }

      let tokenStart = ctx.tokenStart;
      let tokenEnd = ctx.tokenEnd;
      let rawInsert = typeof it.insertText === 'string' ? it.insertText : label;

      if (it.textEdit) {
        if (it.textEdit.range && !ctx.midToken) {
          tokenStart = positionToOffset(rawSource, it.textEdit.range.start);
          tokenEnd = positionToOffset(rawSource, it.textEdit.range.end);
        }
        if (typeof it.textEdit.newText === 'string') {
          rawInsert = it.textEdit.newText;
        }
      }

      if (ctx.mode === 'code' && tokenStart > 0 && rawSource[tokenStart - 1] === '#' && rawInsert.startsWith('#')) {
        rawInsert = rawInsert.slice(1);
      } else if (ctx.mode === 'code' && rawSource[tokenStart] === '#' && !rawInsert.startsWith('#')) {
        tokenStart += 1;
      }

      if (ctx.mode === 'quote-param') {
        rawInsert = rawInsert.replace(/^"|"$/g, '');
      }

      const parsed = it.insertTextFormat === 2
        ? parseSnippetText(rawInsert)
        : { text: rawInsert, cursorBack: 0 };

      out.push({
        modeLabel: headerTitle,
        label,
        kind: LSP_KIND_MAP[it.kind] || 'fn',
        insert: parsed.text,
        cursorBack: parsed.cursorBack,
        detail: String(it.detail || '').slice(0, 160),
        documentation: formatDocumentation(it.documentation),
        sortText: it.sortText || label,
        tokenStart,
        tokenEnd,
        rawLspItem: it,
      });
    }

    return out;
  },

  resolveCompletionItem: async function(item) {
    const lsp = getTinymistLsp();
    if (!item?.rawLspItem || !lsp || !lsp.isReady() || !lsp.getCapabilities()?.completionProvider?.resolveProvider) {
      return item;
    }
    const cacheKey = item.label + ':' + (item.detail || '');
    if (this._resolvedCache.has(cacheKey)) {
      return this._resolvedCache.get(cacheKey);
    }
    try {
      const resolved = await lsp.requestInternal('completionItem/resolve', item.rawLspItem);
      if (resolved) {
        const docStr = formatDocumentation(resolved.documentation);
        item.detail = String(resolved.detail || item.detail || '').slice(0, 200);
        item.documentation = docStr || item.documentation || '';
        this._resolvedCache.set(cacheKey, item);
      }
    } catch (err) {
      console.warn('Tinymist completionItem/resolve failed:', err);
    }
    return item;
  },
};

export { TypstCompletionEngine };
```

```src/config.js
var EditorConfig = {
  cdn: {
    universeIndexUrl: 'https://packages.typst.org/preview/index.json'
  },
  page: {
    widthPx: 793.7,
    heightPx: 1122.5,
    ptPerPx: 72 / 96,
    paddingV: 72,
    paddingH: 84,
    minScale: 0.25,
    zoomMin: 0.35,
    zoomMax: 2.0,
    zoomStep: 0.1,
    workspaceGutter: 32,
    sidebarWidthPx: 252,
    pngExportScale: 2
  },
  overlays: {
    lspPopupMarginX: 280,
    lspPopupMarginY: 230,
    lspPopupOffsetY: 22,
    tableMenuMarginX: 220,
    tableMenuMarginY: 160,
    tableMenuOffsetY: 4,
    tablePickerRows: 8,
    tablePickerCols: 8,
    toastDurationMs: 2200,
    urlRevokeDelayMs: 4000,
    modalFocusDelayMs: 20,
    printRestoreDelayMs: 300,
    menuHoverGraceMs: 240,
    scrollTopOffsetThumbPx: 60,
    scrollTopOffsetOutlinePx: 80
  },
  timing: {
    wasmCompileDebounceMs: 35,
    fastDiagDebounceMs: 420,
    repeatCompileDebounceMs: 120,
    spinnerShowDelayMs: 50,
    snippetBatchMs: 16,
    lspSyncDebounceMs: 120,
    lspReadyTimeoutMs: 60000,
    lspRequestTimeoutMs: 15000
  },
  hitTest: {
    verticalWeight: 14,
    rowGroupTolerancePx: 6,
    defaultLineHeightPx: 17,
    pillBoxTolerancePx: 2,
    tieBreakEpsilon: 0.25,
    lineGroupToleranceY: 3,
    selectionMergeTopPx: 6,
    selectionMergeBottomPx: 8,
    selectionMergeGapX: 4,
    selectionMinWidthPx: 2,
    selectionMinHeightPx: 12,
    rectMinDimensionPx: 0.2,
    caretMinHeightPx: 14,
    caretMaxHeightPx: 28,
    dragSelectThresholdPx: 4,
    pillClickMergeWindowMs: 450,
    pillClickMergeRadiusPx: 12
  },
  scrub: {
    moveThresholdPx: 2,
    coarseDivisor: 2,
    fineDivisor: 3,
    fineStep: 0.1,
    allowedUnits: ['pt', 'mm', 'cm', 'in', 'em', '%', 'deg', 'rad', 'fr']
  },
  files: {
    defaultMain: 'main.typ',
    defaultExportBasename: 'document',
    selectedPagesExportPrefix: 'selected-pages',
    defaultPastedImagePrefix: 'figure-',
    defaultPastedImageExt: '.png',
    defaultNewSectionPrefix: 'section-',
    defaultNewSectionExt: '.typ',
    defaultImageWidth: '60%',
    maxUndoHistory: 120
  },
  formatting: {
    headingPrefixes: ['====== ', '===== ', '==== ', '=== ', '== ', '= '],
    listPrefixes: ['+ ', '- ']
  }
};

var EditorDefaults = {
  snippets: {
    inlineMath: 'x_1',
    blockMath: 'optv(1) = v_1',
    underline: 'text',
    strike: 'text',
    highlight: 'highlighted text',
    superscript: '2',
    subscript: 'i',
    smallcaps: 'Small Caps',
    link: '#link("https://typst.app")[Typst]',
    centerBlock: 'Centered content',
    rectBlock: 'Callout content',
    quoteBlock: 'Quoted passage',
    footnote: 'Footnote text',
    columnsBlock: 'Left column\n#colbreak()\nRight column',
    figureBlock: '\n#figure(\n  rect(inset: 12pt)[Figure content],\n  caption: [Figure caption],\n)\n',
    outline: '\n#outline()\n',
    codeblock: '\n```typ\n// code\n```\n',
    line: '\n#line(length: 100%, stroke: 0.6pt)\n',
    pagebreak: '\n#pagebreak()\n',
    table: '\n#table(columns: 3, [Header 1], [Header 2], [Header 3], [Cell 1], [Cell 2], [Cell 3])\n',
    newSectionContent: '= New Section\n\nWrite Typst here.\n'
  },
  initialSource: [
    '#import "@preview/lovelace:0.3.0": *',
    '#import "@preview/fletcher:0.5.8" as fletcher: diagram, node, edge',
    '#let author = "Jane Doe"',
    '#let double-space = false',
    '#let col = rgb("#1D5942")',
    '#let optv(value) = $"OPT"_V (#value)$',
    '#let comment(body) = text(fill: rgb("#64748b"), style: "italic", size: 0.92em)[#"//" #body]',
    '#set par(justify: true, leading: if double-space { 1.35em } else { 0.65em }, spacing: if double-space { 1.8em } else { 1.1em })',
    '',
    '#align(center)[',
    '  #block(text(weight: 700, 1.75em, "Design & Analysis of Algorithms"))',
    '  #v(4pt)',
    '  #text(size: 10.5pt, style: "italic")[#author — Dynamic Programming & State Transitions]',
    '  #v(6pt)',
    '  #line(length: 28%, stroke: 0.6pt + col)',
    ']',
    '',
    '= Recurrence Relations & Optimal Substructure',
    'We analyze the recurrence for value-indexed dynamic programming where inline equations such as $optv(1) = v_1$ and $s / v = (L - V) / V$ typeset alongside display blocks:',
    '',
    '$ "OPT"(i, w) = max("OPT"(i - 1, w), v_i + "OPT"(i - 1, w - w_i)) $',
    '',
    '== Divide-and-Conquer Pseudocode',
    '- Base cases are evaluated in constant time before merging subproblems.',
    '- Recurrence bounds assume balanced binary partitioning across markers.',
    '',
    '#pseudocode-list[',
    '+ $"bikepath"(M_m, M_e)$:',
    '  + if $|M_m| <= 4$: return the best pair with $f-s>=3$ by brute force #comment[Constant work]',
    '  + let $M_m^L$ = first half of $M_m$, $M_m^R$ = second half of $M_m$ #comment[Split by mile]',
    '  + filter $M_e$ into $M_e^L$ and $M_e^R$: markers of $M_m^L$ and of $M_m^R$',
    '  + let $A$ = $"bikepath"(M_m^L, M_e^L)$ #comment[Left subproblem]',
    '  + let $B$ = $"bikepath"(M_m^R, M_e^R)$ #comment[Right subproblem]',
    '  + return whichever of $A$, $B$ has the largest decline',
    ']',
    '',
    '== State Transition Graph',
    '#layout(size => {',
    '  let body = diagram(',
    '    edge-stroke: 1pt,',
    '    node-stroke: 1pt,',
    '    node-corner-radius: 5pt,',
    '    edge-corner-radius: 8pt,',
    '    mark-scale: 80%,',
    '    spacing: 28pt,',
    '    node((0, -1), [3], shape: circle, name: <n3>),',
    '    node((0, 0), [5], shape: circle, name: <n5>),',
    '    node((0, 1), [7], shape: circle, name: <n7>),',
    '    node((1.5, 0), [1], shape: circle, name: <n1>),',
    '    node((3, 0), [2], shape: circle, name: <n2>),',
    '    node((4.5, -1), [4], shape: circle, name: <n4>),',
    '    node((4.5, 1), [6], shape: circle, name: <n6>),',
    '    edge(<n3>, <n1>, "->", bend: -20deg),',
    '    edge(<n5>, <n1>, "->"),',
    '    edge(<n7>, <n1>, "->", bend: 20deg),',
    '    edge(<n1>, <n2>, "->"),',
    '    edge(<n2>, <n1>, "->", bend: 35deg),',
    '    edge(<n4>, <n2>, "->", bend: 20deg),',
    '    edge(<n6>, <n2>, "->", bend: -20deg),',
    '  )',
    '  let m = measure(body)',
    '  let factor = if m.width > size.width { size.width / m.width * 100% } else { 100% }',
    '  scale(x: factor, y: factor, reflow: true, body)',
    '})',
    '',
    '== Summary Comparison Table',
    '#table(columns: 3, [Algorithm], [Recurrence], [Time Bound], [Divide & Conquer], [$T(n) = 2 T(n / 2) + O(n)$], [$O(n log n)$], [Knapsack DP], [$optv(1) = v_1$], [$O(n W)$])',
    '',
    '#rect(fill: rgb("#f0fdf4"), stroke: 1pt + col, inset: 10pt, radius: 5pt)[',
    '  *Summary*: Optimal substructure holds across both divide-and-conquer and value-indexed formulations.',
    ']'
  ].join('\n')
};

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg) {
  var el = document.getElementById('statusToast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._timer);
  el._timer = setTimeout(function() {
    el.classList.remove('show');
  }, EditorConfig.overlays.toastDurationMs);
}

export { EditorConfig, EditorDefaults, escapeHtml, showToast };
```

```src/cursor.js
import { EditorConfig } from './config.js';
import { TypstWasmBridge } from './wasm-bridge.js';

function TypstBidirectionalCursor(pageEl, contentEl, selectionLayerEl, caretLayerEl) {
  this.pageEl = pageEl;
  this.contentEl = contentEl;
  this.selectionLayerEl = selectionLayerEl;
  this.caretLayerEl = caretLayerEl;
  this.segments = [];
  this.visualLines = [];
  this.scale = 1;
  this._sharedRange = document.createRange();
  this._caretEls = [];
  this._prevCaretCoords = [];
}

TypstBidirectionalCursor.prototype.clientToModel = function(clientX, clientY) {
  var pageRect = this.pageEl.getBoundingClientRect();
  var scale = this.scale || 1;
  return {
    x: (clientX - pageRect.left) / scale,
    y: (clientY - pageRect.top) / scale,
    pageRect: pageRect,
    scale: scale,
  };
};

TypstBidirectionalCursor.prototype.modelToClient = function(modelX, modelY) {
  var pageRect = this.pageEl.getBoundingClientRect();
  var scale = this.scale || 1;
  return {
    x: pageRect.left + modelX * scale,
    y: pageRect.top + modelY * scale,
    pageRect: pageRect,
    scale: scale,
  };
};

TypstBidirectionalCursor.prototype.rebuildIndex = function() {
  this.segments = [];
  var self = this;

  function walk(el) {
    for (var c = el.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 1) {
        if (c.hasAttribute('data-seg-start')) {
          var s = parseInt(c.getAttribute('data-seg-start'), 10);
          var e = parseInt(c.getAttribute('data-seg-end'), 10);
          var kind = c.getAttribute('data-seg-kind') || 'run';
          var textNode = c.firstChild && c.firstChild.nodeType === 3 ? c.firstChild : null;
          self.segments.push({
            start: s,
            end: e,
            el: c,
            textNode: textNode,
            kind: kind
          });
        } else {
          var tag = c.tagName ? c.tagName.toLowerCase() : '';
          if (
            tag === 'svg' ||
            (c.classList && (
              c.classList.contains('typ-wasm-live-preview') ||
              c.classList.contains('typ-wasm-block-render') ||
              c.classList.contains('math-live-tooltip') ||
              c.classList.contains('typ-image-container') ||
              c.classList.contains('cm-inline-host') ||
              c.classList.contains('cm-editor')
            ))
          ) {
            continue;
          }
          walk(c);
        }
      }
    }
  }

  walk(this.contentEl);
  this.segments.sort(function(a, b) {
    return a.start !== b.start ? a.start - b.start : a.end - b.end;
  });

  this.buildVisualLines();
};

TypstBidirectionalCursor.prototype.buildVisualLines = function() {
  var pageRect = this.pageEl.getBoundingClientRect();
  var scale = this.scale || 1;
  var vlineEls = this.contentEl.querySelectorAll('.vline');
  var lines = [];
  var rowTol = EditorConfig.hitTest.rowGroupTolerancePx * scale;

  for (var i = 0; i < vlineEls.length; i++) {
    var vl = vlineEls[i];
    if (vl.querySelector('.vline')) continue;
    if (vl.closest && vl.closest('.cm-editor')) continue;
    var r = vl.getBoundingClientRect();
    var s = parseInt(vl.getAttribute('data-line-start'), 10);
    var e = parseInt(vl.getAttribute('data-line-end'), 10);
    if (isNaN(s) || isNaN(e) || r.height <= 0) continue;

    var subRows = [];
    var segEls = vl.querySelectorAll('[data-seg-start]');
    for (var j = 0; j < segEls.length; j++) {
      var cRects = segEls[j].getClientRects();
      for (var k = 0; k < cRects.length; k++) {
        var cr = cRects[k];
        if (cr.height <= 0) continue;
        var cMid = (cr.top + cr.bottom) / 2;
        var matchedRow = null;
        for (var m = 0; m < subRows.length; m++) {
          if (Math.abs(subRows[m].clientMidY - cMid) <= rowTol) {
            matchedRow = subRows[m];
            break;
          }
        }
        if (matchedRow) {
          matchedRow.clientTop = Math.min(matchedRow.clientTop, cr.top);
          matchedRow.clientBottom = Math.max(matchedRow.clientBottom, cr.bottom);
          matchedRow.clientLeft = Math.min(matchedRow.clientLeft, cr.left);
          matchedRow.clientRight = Math.max(matchedRow.clientRight, cr.right);
          matchedRow.clientMidY = (matchedRow.clientTop + matchedRow.clientBottom) / 2;
        } else {
          subRows.push({
            clientTop: cr.top,
            clientBottom: cr.bottom,
            clientLeft: cr.left,
            clientRight: cr.right,
            clientMidY: cMid
          });
        }
      }
    }

    if (subRows.length <= 1) {
      lines.push({
        el: vl,
        top: (r.top - pageRect.top) / scale,
        bottom: (r.bottom - pageRect.top) / scale,
        left: (r.left - pageRect.left) / scale,
        right: (r.right - pageRect.left) / scale,
        midY: ((r.top + r.bottom) / 2 - pageRect.top) / scale,
        start: s,
        end: e
      });
    } else {
      subRows.sort(function(a, b) { return a.clientTop - b.clientTop; });
      for (var sr = 0; sr < subRows.length; sr++) {
        var row = subRows[sr];
        lines.push({
          el: vl,
          top: (row.clientTop - pageRect.top) / scale,
          bottom: (row.clientBottom - pageRect.top) / scale,
          left: (row.clientLeft - pageRect.left) / scale,
          right: (row.clientRight - pageRect.left) / scale,
          midY: (row.clientMidY - pageRect.top) / scale,
          start: s,
          end: e
        });
      }
    }
  }

  lines.sort(function(a, b) {
    return Math.abs(a.top - b.top) > EditorConfig.hitTest.lineGroupToleranceY ? a.top - b.top : a.start - b.start;
  });
  this.visualLines = lines;
};

TypstBidirectionalCursor.prototype.sourceToVisualPosition = function(offset) {
  var pageRect = this.pageEl.getBoundingClientRect();
  var scale = this.scale || 1;
  var segs = this.segments;
  var chosen = null;

  for (var i = 0; i < segs.length; i++) {
    var seg = segs[i];
    if (offset >= seg.start && offset <= seg.end) {
      chosen = seg;
      if (offset === seg.end && i + 1 < segs.length && segs[i + 1].start === offset) {
        var nextSeg = segs[i + 1];
        if (seg.kind === 'run' && (nextSeg.kind === 'bracket-close' || nextSeg.kind === 'pill')) {
          chosen = seg;
        } else if (seg.kind !== 'chip-inner' && nextSeg.kind !== 'bracket-close') {
          chosen = nextSeg;
        }
      }
      break;
    }
  }

  if (!chosen && segs.length > 0) {
    var bestSeg = segs[0];
    var bestDist = Infinity;
    for (var n = 0; n < segs.length; n++) {
      var dEdge = offset < segs[n].start ? segs[n].start - offset : offset - segs[n].end;
      if (dEdge < bestDist) {
        bestDist = dEdge;
        bestSeg = segs[n];
      }
    }
    chosen = bestSeg;
  }

  var defLineH = EditorConfig.hitTest.defaultLineHeightPx * scale;
  var clientX = pageRect.left + EditorConfig.page.paddingH * scale;
  var clientY = pageRect.top + EditorConfig.page.paddingV * scale;
  var height = defLineH;

  if (chosen) {
    if ((chosen.kind === 'run' || chosen.kind === 'chip-inner') && chosen.textNode) {
      var nodeVal = chosen.textNode.nodeValue || '';
      var localOff = Math.max(0, Math.min(nodeVal.length, offset - chosen.start));
      if (nodeVal.length === 0) {
        var vlineHost = chosen.el.closest ? chosen.el.closest('.vline') : null;
        var emptyElR = chosen.el.getBoundingClientRect();
        var hostR = vlineHost ? vlineHost.getBoundingClientRect() : emptyElR;
        clientX = emptyElR.left;
        clientY = emptyElR.height > 2 ? emptyElR.top : hostR.top;
        height = emptyElR.height > 2 ? emptyElR.height : (hostR.height || defLineH);
      } else if (localOff > 0 && localOff === nodeVal.length && nodeVal[localOff - 1] !== '\n') {
        this._sharedRange.setStart(chosen.textNode, localOff - 1);
        this._sharedRange.setEnd(chosen.textNode, localOff);
        var endRects = this._sharedRange.getClientRects();
        if (endRects.length > 0 && endRects[endRects.length - 1].height > 0) {
          var er = endRects[endRects.length - 1];
          clientX = er.right;
          clientY = er.top;
          height = er.height || defLineH;
        } else {
          var fbRect = chosen.el.getBoundingClientRect();
          clientX = fbRect.right;
          clientY = fbRect.top;
          height = fbRect.height || defLineH;
        }
      } else {
        this._sharedRange.setStart(chosen.textNode, localOff);
        this._sharedRange.setEnd(chosen.textNode, localOff + 1);
        var charRects = this._sharedRange.getClientRects();
        if (charRects.length > 0 && charRects[0].height > 0) {
          clientX = charRects[0].left;
          clientY = charRects[0].top;
          height = charRects[0].height || defLineH;
        } else {
          var elR = chosen.el.getBoundingClientRect();
          clientX = elR.left;
          clientY = elR.top;
          height = elR.height || defLineH;
        }
      }
    } else {
      var elRect = chosen.el.getBoundingClientRect();
      if (chosen.end > chosen.start) {
        var frac = Math.max(0, Math.min(1, (offset - chosen.start) / (chosen.end - chosen.start)));
        clientX = elRect.left + frac * elRect.width;
      } else {
        clientX = elRect.left;
      }
      clientY = elRect.top;
      height = elRect.height || defLineH;
    }
  }

  var y = (clientY - pageRect.top) / scale;
  var x = (clientX - pageRect.left) / scale;
  var unscaledH = height / scale;
  var caretMidModelY = y + unscaledH / 2;

  var vlineIdx = 0;
  var bestScore = Infinity;
  for (var j = 0; j < this.visualLines.length; j++) {
    var vl = this.visualLines[j];
    var inRange = offset >= vl.start && offset <= vl.end;
    var dy = Math.abs(vl.midY - caretMidModelY);
    var score = dy + (inRange ? 0 : 10000);
    if (score < bestScore) {
      bestScore = score;
      vlineIdx = j;
    }
  }

  return {
    x: x,
    y: y,
    height: Math.min(EditorConfig.hitTest.caretMaxHeightPx, Math.max(EditorConfig.hitTest.caretMinHeightPx, unscaledH)),
    clientX: clientX,
    clientY: clientY,
    vlineIndex: vlineIdx
  };
};

TypstBidirectionalCursor.prototype.visualToSourcePosition = function(clientX, clientY) {
  if (this.visualLines.length === 0) return 0;

  var modelPt = this.clientToModel(clientX, clientY);
  var modelY = modelPt.y;
  var pageRect = modelPt.pageRect;
  var scale = modelPt.scale;
  var tolModel = EditorConfig.hitTest.pillBoxTolerancePx / scale;

  var candidateLines = [];
  var bestYDist = Infinity;
  for (var i = 0; i < this.visualLines.length; i++) {
    var vl = this.visualLines[i];
    var dy = 0;
    if (modelY < vl.top) dy = vl.top - modelY;
    else if (modelY > vl.bottom) dy = modelY - vl.bottom;
    if (dy < bestYDist - tolModel) {
      bestYDist = dy;
      candidateLines = [vl];
    } else if (Math.abs(dy - bestYDist) <= tolModel) {
      candidateLines.push(vl);
    }
  }

  var targetLine = candidateLines[0];
  if (candidateLines.length > 1) {
    var bestHoriz = Infinity;
    for (var c = 0; c < candidateLines.length; c++) {
      var tdParent = candidateLines[c].el.closest ? candidateLines[c].el.closest('td') : null;
      var box = tdParent ? tdParent.getBoundingClientRect() : candidateLines[c].el.getBoundingClientRect();
      var hx = clientX < box.left ? box.left - clientX : (clientX > box.right ? clientX - box.right : 0);
      if (hx < bestHoriz) {
        bestHoriz = hx;
        targetLine = candidateLines[c];
      }
    }
  }

  if (targetLine.start === targetLine.end) return targetLine.start;

  var bestOffset = targetLine.start;
  var bestDist = Infinity;
  var vWeight = EditorConfig.hitTest.verticalWeight;
  var tol = EditorConfig.hitTest.pillBoxTolerancePx * scale;
  var eps = EditorConfig.hitTest.tieBreakEpsilon;
  var liveLineTop = pageRect.top + targetLine.top * scale;
  var liveLineBottom = pageRect.top + targetLine.bottom * scale;
  var rowCheckY = Math.max(liveLineTop, Math.min(liveLineBottom, clientY));

  var considerCandidate = function(candOff, edgeX, rTop, rBottom, isChipInner) {
    var dx = Math.abs(clientX - edgeX);
    var dy = 0;
    if (rowCheckY < rTop - tol) dy = rTop - rowCheckY;
    else if (rowCheckY > rBottom + tol) dy = rowCheckY - rBottom;
    // Characters outside the clicked visual row receive a large penalty so clicks
    // past the end of a short wrapped line stay on that line instead of jumping.
    var rowPenalty = dy > 0 ? (10000 + dy * vWeight) : 0;
    var dist = dx + rowPenalty;
    if (
      dist < bestDist - eps ||
      (Math.abs(dist - bestDist) <= eps && (isChipInner || candOff >= bestOffset))
    ) {
      bestDist = dist;
      bestOffset = candOff;
    }
  };

  for (var sIdx = 0; sIdx < this.segments.length; sIdx++) {
    var seg = this.segments[sIdx];
    if (seg.end < targetLine.start || seg.start > targetLine.end) continue;
    if (!targetLine.el.contains(seg.el)) continue;

    if ((seg.kind === 'run' || seg.kind === 'chip-inner') && seg.textNode) {
      var txt = seg.textNode.nodeValue || '';
      var len = txt.length;
      var isChip = seg.kind === 'chip-inner';
      if (len === 0) {
        var emptyRect = seg.el.getBoundingClientRect();
        considerCandidate(seg.start, emptyRect.left, emptyRect.top, emptyRect.bottom, isChip);
      } else {
        for (var k = 0; k < len; k++) {
          this._sharedRange.setStart(seg.textNode, k);
          this._sharedRange.setEnd(seg.textNode, k + 1);
          var cRects = this._sharedRange.getClientRects();
          for (var crIdx = 0; crIdx < cRects.length; crIdx++) {
            var r = cRects[crIdx];
            if (r.height <= 0) continue;
            considerCandidate(seg.start + k, r.left, r.top, r.bottom, isChip);
            if (txt[k] !== '\n') {
              considerCandidate(seg.start + k + 1, r.right, r.top, r.bottom, isChip);
            }
          }
        }
      }
    } else if (seg.kind === 'pill') {
      var pillRect = seg.el.getBoundingClientRect();
      var withinPillY = rowCheckY >= pillRect.top - tol && rowCheckY <= pillRect.bottom + tol;
      var withinPillX = clientX >= pillRect.left - tol && clientX <= pillRect.right + tol;
      if (withinPillY && withinPillX) {
        var explicitFocus = parseInt(seg.el.getAttribute('data-focus-offset'), 10);
        if (!isNaN(explicitFocus)) {
          return explicitFocus;
        }
      }
      considerCandidate(seg.start, pillRect.left, pillRect.top, pillRect.bottom, false);
      considerCandidate(seg.end, pillRect.right, pillRect.top, pillRect.bottom, false);
    } else {
      var elRect = seg.el.getBoundingClientRect();
      if (seg.kind === 'bracket-close') {
        var useRight = clientX > elRect.right + tol;
        considerCandidate(useRight ? seg.end : seg.start, useRight ? elRect.right : elRect.left, elRect.top, elRect.bottom, false);
      } else {
        considerCandidate(seg.start, elRect.left, elRect.top, elRect.bottom, false);
        considerCandidate(seg.end, elRect.right, elRect.top, elRect.bottom, false);
      }
    }
  }

  return bestOffset;
};

function splitGlyphsIntoClusters(boxes, scale) {
  if (!boxes || boxes.length === 0) return [];
  boxes.sort(function(a, b) { return a.midY - b.midY; });

  var rowTol = EditorConfig.hitTest.rowGroupTolerancePx * scale;
  var bands = [];
  for (var b = 0; b < boxes.length; b++) {
    var bx = boxes[b];
    var band = bands.length ? bands[bands.length - 1] : null;
    if (band && Math.abs(band.midY - bx.midY) <= rowTol) {
      band.items.push(bx);
      band.top = Math.min(band.top, bx.top);
      band.bottom = Math.max(band.bottom, bx.bottom);
      band.midY = (band.top + band.bottom) / 2;
    } else {
      bands.push({ items: [bx], top: bx.top, bottom: bx.bottom, midY: bx.midY });
    }
  }

  var clusters = [];
  for (var r = 0; r < bands.length; r++) {
    var items = bands[r].items;
    items.sort(function(a, b) { return a.left - b.left; });

    var hSum = 0;
    for (var h = 0; h < items.length; h++) {
      hSum += Math.max(6 * scale, items[h].bottom - items[h].top);
    }
    var avgH = hSum / items.length;
    var gapThreshold = Math.max(18 * scale, avgH * 1.35);

    var cur = [items[0]];
    var curLeft = items[0].left;
    var curRight = items[0].right;
    var curTop = items[0].top;
    var curBottom = items[0].bottom;

    var flushCluster = function() {
      clusters.push({
        bandIndex: r,
        items: cur,
        left: curLeft,
        right: curRight,
        top: curTop,
        bottom: curBottom,
        midX: (curLeft + curRight) / 2,
        midY: (curTop + curBottom) / 2
      });
    };

    for (var k = 1; k < items.length; k++) {
      var it = items[k];
      if (it.left - curRight > gapThreshold) {
        flushCluster();
        cur = [it];
        curLeft = it.left;
        curRight = it.right;
        curTop = it.top;
        curBottom = it.bottom;
      } else {
        cur.push(it);
        curRight = Math.max(curRight, it.right);
        curTop = Math.min(curTop, it.top);
        curBottom = Math.max(curBottom, it.bottom);
      }
    }
    flushCluster();
  }

  return clusters;
}

function extractDiagramTextTargets(slice, sliceOffset) {
  var targets = [];
  var len = slice.length;
  var i = 0;
  var inQuote = null;

  while (i < len) {
    var ch = slice[i];
    if (inQuote) {
      if (ch === '\\') { i += 2; continue; }
      if (ch === inQuote) inQuote = null;
      i++;
      continue;
    }
    if (ch === '/' && slice[i + 1] === '/') {
      var nl = slice.indexOf('\n', i + 2);
      if (nl === -1) break;
      i = nl + 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch;
      i++;
      continue;
    }

    if (/[a-zA-Z_]/.test(ch) && (i === 0 || !/[a-zA-Z0-9_-]/.test(slice[i - 1]))) {
      var idMatch = slice.slice(i).match(/^([a-zA-Z_][a-zA-Z0-9_-]*)\s*\(/);
      if (idMatch) {
        var openParen = i + idMatch[0].length - 1;
        var depthP = 0, depthB = 0, depthC = 0, q = null;
        var closeParen = -1;
        for (var p = openParen; p < len; p++) {
          var c = slice[p];
          if (q) {
            if (c === '\\') { p++; continue; }
            if (c === q) q = null;
          } else if (c === '"' || c === "'") q = c;
          else if (c === '(') depthP++;
          else if (c === ')') { depthP--; if (depthP === 0) { closeParen = p; break; } }
          else if (c === '[') depthB++;
          else if (c === ']') depthB = Math.max(0, depthB - 1);
          else if (c === '{') depthC++;
          else if (c === '}') depthC = Math.max(0, depthC - 1);
        }

        if (closeParen !== -1) {
          var args = [];
          var argStart = openParen + 1;
          depthP = 0; depthB = 0; depthC = 0; q = null;
          for (var a = openParen + 1; a < closeParen; a++) {
            var ac = slice[a];
            if (q) {
              if (ac === '\\') { a++; continue; }
              if (ac === q) q = null;
            } else if (ac === '"' || ac === "'") q = ac;
            else if (ac === '(') depthP++;
            else if (ac === ')') depthP = Math.max(0, depthP - 1);
            else if (ac === '[') depthB++;
            else if (ac === ']') depthB = Math.max(0, depthB - 1);
            else if (ac === '{') depthC++;
            else if (ac === '}') depthC = Math.max(0, depthC - 1);
            else if (ac === ',' && depthP === 0 && depthB === 0 && depthC === 0) {
              args.push({ raw: slice.slice(argStart, a), start: argStart, end: a });
              argStart = a + 1;
            }
          }
          if (argStart < closeParen) {
            args.push({ raw: slice.slice(argStart, closeParen), start: argStart, end: closeParen });
          }

          if (args.length >= 2) {
            var coordMatch = args[0].raw.trim().match(/^\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)$/);
            if (coordMatch) {
              var gx = parseFloat(coordMatch[1]);
              var gy = parseFloat(coordMatch[2]);
              var bodyStart = -1;
              var bodyEnd = -1;

              for (var k = 1; k < args.length; k++) {
                var trimmedArg = args[k].raw.trim();
                var leadWs = args[k].raw.indexOf(trimmedArg);
                var absArgStart = args[k].start + leadWs;
                var absArgEnd = absArgStart + trimmedArg.length;

                if (trimmedArg.startsWith('[') && trimmedArg.endsWith(']')) {
                  bodyStart = sliceOffset + absArgStart + 1;
                  bodyEnd = sliceOffset + absArgEnd - 1;
                  break;
                }
                var namedBracket = trimmedArg.match(/^(?:label|body|caption)\s*:\s*\[([\s\S]*)\]$/);
                if (namedBracket) {
                  var ob = trimmedArg.indexOf('[');
                  bodyStart = sliceOffset + absArgStart + ob + 1;
                  bodyEnd = sliceOffset + absArgEnd - 1;
                  break;
                }
                if (/^"[^"]*"$/.test(trimmedArg)) {
                  bodyStart = sliceOffset + absArgStart + 1;
                  bodyEnd = sliceOffset + absArgEnd - 1;
                  break;
                }
              }

              if (bodyStart !== -1 && bodyEnd >= bodyStart) {
                targets.push({ gx: gx, gy: gy, bodyStart: bodyStart, bodyEnd: bodyEnd });
              }
            }
          }
          i = openParen + 1;
          continue;
        }
      }
    }
    i++;
  }

  return targets;
}

function matchClusterToDiagramTarget(clusters, chosenCluster, targets, hxFrac) {
  if (!chosenCluster || !targets || targets.length < 2 || clusters.length < 2) return null;

  var minCx = Infinity, maxCx = -Infinity, minCy = Infinity, maxCy = -Infinity;
  for (var i = 0; i < clusters.length; i++) {
    if (clusters[i].midX < minCx) minCx = clusters[i].midX;
    if (clusters[i].midX > maxCx) maxCx = clusters[i].midX;
    if (clusters[i].midY < minCy) minCy = clusters[i].midY;
    if (clusters[i].midY > maxCy) maxCy = clusters[i].midY;
  }

  var minGx = Infinity, maxGx = -Infinity, minGy = Infinity, maxGy = -Infinity;
  for (var j = 0; j < targets.length; j++) {
    if (targets[j].gx < minGx) minGx = targets[j].gx;
    if (targets[j].gx > maxGx) maxGx = targets[j].gx;
    if (targets[j].gy < minGy) minGy = targets[j].gy;
    if (targets[j].gy > maxGy) maxGy = targets[j].gy;
  }

  var cNormX = maxCx > minCx ? (chosenCluster.midX - minCx) / (maxCx - minCx) : 0.5;
  var cNormY = maxCy > minCy ? (chosenCluster.midY - minCy) / (maxCy - minCy) : 0.5;

  var bestTarget = targets[0];
  var bestScore = Infinity;
  for (var t = 0; t < targets.length; t++) {
    var tg = targets[t];
    var tNormX = maxGx > minGx ? (tg.gx - minGx) / (maxGx - minGx) : 0.5;
    var tNormY = maxGy > minGy ? (tg.gy - minGy) / (maxGy - minGy) : 0.5;
    var distSq = (cNormX - tNormX) * (cNormX - tNormX) + (cNormY - tNormY) * (cNormY - tNormY);
    if (distSq < bestScore) {
      bestScore = distSq;
      bestTarget = tg;
    }
  }

  return Math.round(bestTarget.bodyStart + hxFrac * (bestTarget.bodyEnd - bestTarget.bodyStart));
}

TypstBidirectionalCursor.prototype.mapRenderedSvgClickToSource = function(svgEl, segStart, segEnd, clientX, clientY, rawSource, pageIdx) {
  var s = parseInt(segStart, 10) || 0;
  var e = parseInt(segEnd, 10) || s;
  if (e <= s || !svgEl) return s;

  var scale = this.scale || 1;
  var svgRect = svgEl.getBoundingClientRect();
  var textGlyphs = svgEl.querySelectorAll('g.typst-text use, g.typst-text path, text');
  var glyphNodes = textGlyphs.length > 0
    ? textGlyphs
    : svgEl.querySelectorAll('use, path.typst-shape');

  var boxes = [];
  for (var i = 0; i < glyphNodes.length && boxes.length < 2500; i++) {
    var gn = glyphNodes[i];
    if (gn.closest && gn.closest('defs')) continue;
    var br = gn.getBoundingClientRect();
    if (br.width <= 0.2 && br.height <= 0.2) continue;
    if (svgRect.width > 0 && svgRect.height > 0) {
      if (br.width > svgRect.width * 0.7 && br.height < 6) continue;
      if (br.height > svgRect.height * 0.7 && br.width < 6) continue;
      if (br.width > svgRect.width * 0.75 && br.height > svgRect.height * 0.75) continue;
    }
    boxes.push({
      left: br.left,
      right: br.right,
      top: br.top,
      bottom: br.bottom,
      midX: (br.left + br.right) / 2,
      midY: (br.top + br.bottom) / 2
    });
  }

  var clusters = splitGlyphsIntoClusters(boxes, scale);
  var chosenCluster = null;
  var bestBandIdx = 0;
  var maxBandIdx = 0;

  if (clusters.length > 0) {
    var bestDist = Infinity;
    for (var c = 0; c < clusters.length; c++) {
      var cl = clusters[c];
      if (cl.bandIndex > maxBandIdx) maxBandIdx = cl.bandIndex;
      var dx = clientX < cl.left ? cl.left - clientX : (clientX > cl.right ? clientX - cl.right : 0);
      var dy = clientY < cl.top ? cl.top - clientY : (clientY > cl.bottom ? clientY - cl.bottom : 0);
      var d = Math.hypot(dx, dy * 1.4);
      if (d < bestDist) {
        bestDist = d;
        chosenCluster = cl;
        bestBandIdx = cl.bandIndex;
      }
    }
  }

  var computeClusterFrac = function(cluster, isPseudo) {
    if (!cluster || !cluster.items.length) return 0;
    var rowItems = cluster.items;
    if (isPseudo && rowItems.length > 1) {
      var gutterCutoff = svgRect.left + 26 * scale;
      var withoutGutter = rowItems.filter(function(it) { return it.right > gutterCutoff; });
      if (withoutGutter.length > 0) rowItems = withoutGutter;
    }
    var rowLeft = rowItems[0].left;
    var rowRight = rowItems[rowItems.length - 1].right;
    var rowWidth = Math.max(1, rowRight - rowLeft);
    var spatialFrac = Math.max(0, Math.min(1, (clientX - rowLeft) / rowWidth));

    var boundaryIdx = 0;
    for (var gi = 0; gi < rowItems.length; gi++) {
      var gMid = (rowItems[gi].left + rowItems[gi].right) / 2;
      if (clientX >= gMid) {
        boundaryIdx = gi + 1;
      } else {
        break;
      }
    }
    var glyphFrac = Math.max(0, Math.min(1, boundaryIdx / rowItems.length));
    if (rowItems.length === 1) return boundaryIdx;
    return rowItems.length >= 3 ? (glyphFrac * 0.75 + spatialFrac * 0.25) : glyphFrac;
  };

  if (typeof pageIdx === 'number' && TypstWasmBridge.svgAnchorPoints && TypstWasmBridge.svgAnchorPoints.length > 0 && svgRect.width > 0 && svgRect.height > 0) {
    var vb = (svgEl.getAttribute('viewBox') || '').trim().split(/\s+/);
    var vbW = vb.length === 4 ? parseFloat(vb[2]) : TypstWasmBridge.pageWidthPt;
    var vbH = vb.length === 4 ? parseFloat(vb[3]) : TypstWasmBridge.pageHeightPt;
    var clickXPt = ((clientX - svgRect.left) / svgRect.width) * vbW;
    var clickYPt = ((clientY - svgRect.top) / svgRect.height) * vbH;

    var pageNum = pageIdx + 1;
    var pageAnchors = TypstWasmBridge.svgAnchorPoints.filter(function(a) { return a.p === pageNum; });
    if (pageAnchors.length > 0) {
      pageAnchors.sort(function(a, b) { return a.o - b.o; });

      var prevIdx = 0;
      for (var ai = 0; ai < pageAnchors.length; ai++) {
        var a = pageAnchors[ai];
        if (a.y < clickYPt - 6 || (Math.abs(a.y - clickYPt) <= 6 && a.x <= clickXPt + 4)) {
          prevIdx = ai;
        } else {
          break;
        }
      }

      var prevA = pageAnchors[prevIdx];
      var nextA = prevIdx + 1 < pageAnchors.length ? pageAnchors[prevIdx + 1] : null;
      var loOff = prevA.o;
      var hiOff = nextA ? nextA.o : e;

      if (nextA && Math.abs(nextA.y - prevA.y) <= 8 && nextA.x > prevA.x + 2) {
        var sameLineFrac = Math.max(0, Math.min(1, (clickXPt - prevA.x) / (nextA.x - prevA.x)));
        return Math.max(s, Math.min(e, Math.round(loOff + sameLineFrac * (hiOff - loOff))));
      }

      var sliceBetween = (rawSource || '').slice(loOff, hiOff);
      var diagTargetsBetween = extractDiagramTextTargets(sliceBetween, loOff);
      if (diagTargetsBetween.length >= 2 && chosenCluster && svgRect.height > 0) {
        var minBandY = svgRect.top + (prevA.y / vbH) * svgRect.height - 8;
        var maxBandY = nextA ? (svgRect.top + (nextA.y / vbH) * svgRect.height + 8) : svgRect.bottom;
        var subClusters = clusters.filter(function(cl) {
          return cl.midY >= minBandY && cl.midY <= maxBandY;
        });
        var matchedDiag = matchClusterToDiagramTarget(
          subClusters,
          chosenCluster,
          diagTargetsBetween,
          computeClusterFrac(chosenCluster, false)
        );
        if (matchedDiag !== null) {
          return Math.max(s, Math.min(e, matchedDiag));
        }
      }

      var ySpan = nextA ? Math.max(12, nextA.y - prevA.y) : Math.max(12, vbH - prevA.y - 72);
      var rowFrac = Math.max(0, Math.min(1, (clickYPt - prevA.y) / ySpan));
      var xFrac = chosenCluster
        ? computeClusterFrac(chosenCluster, false)
        : Math.max(0, Math.min(1, (clickXPt - 54) / Math.max(100, vbW - 108)));

      var linesBetween = sliceBetween.split('\n');
      if (linesBetween.length > 1) {
        var targetLineIdx = Math.min(linesBetween.length - 1, Math.round(rowFrac * (linesBetween.length - 1)));
        var offAcc = loOff;
        for (var li = 0; li < targetLineIdx; li++) offAcc += linesBetween[li].length + 1;
        return Math.max(s, Math.min(e, offAcc + Math.round(xFrac * linesBetween[targetLineIdx].length)));
      }
      var approxOff = Math.round(loOff + (rowFrac * 0.55 + xFrac * 0.45) * (hiOff - loOff));
      return Math.max(s, Math.min(e, approxOff));
    }
  }

  if (!chosenCluster) return null;

  var slice = (rawSource || '').slice(s, e);
  var isPseudocode = /^#pseudocode(?:-list)?\b/.test(slice.trimStart());
  var hxFrac = computeClusterFrac(chosenCluster, isPseudocode);

  var diagTargets = extractDiagramTextTargets(slice, s);
  if (diagTargets.length >= 2) {
    var diagOff = matchClusterToDiagramTarget(clusters, chosenCluster, diagTargets, hxFrac);
    if (diagOff !== null) {
      return Math.max(s, Math.min(e, diagOff));
    }
  }

  var srcLines = slice.split('\n');
  if (srcLines.length > 1) {
    var contentIndices = [];
    var nonEmptyIndices = [];
    for (var idx = 0; idx < srcLines.length; idx++) {
      var trimmedLn = srcLines[idx].trim();
      if (!trimmedLn) continue;
      nonEmptyIndices.push(idx);
      var isWrapper = (
        /^#(?:layout|pseudocode-list|pseudocode|figure|grid|columns)\s*(?:\([^)]*\))?\s*[\[{]?\s*$/.test(trimmedLn) ||
        /^let\s+(?:m\s*=\s*measure|factor\s*=)/.test(trimmedLn) ||
        /^scale\s*\([^)]*\)\s*$/.test(trimmedLn) ||
        /^[\[\]{}(),;]+$/.test(trimmedLn) ||
        /^(?:let\s+body\s*=\s*diagram\s*\(|edge-stroke:|node-stroke:|node-corner-radius:|edge-corner-radius:|mark-scale:|spacing:)/.test(trimmedLn)
      );
      if (!isWrapper) contentIndices.push(idx);
    }
    var targetPool = contentIndices.length > 0
      ? contentIndices
      : (nonEmptyIndices.length > 0 ? nonEmptyIndices : srcLines.map(function(_, idx) { return idx; }));
    var mappedPoolPos = Math.min(
      targetPool.length - 1,
      Math.max(0, Math.round((bestBandIdx / Math.max(1, maxBandIdx)) * (targetPool.length - 1)))
    );
    var lineIdx = targetPool[mappedPoolPos];
    var lineStart = s;
    for (var l = 0; l < lineIdx; l++) {
      lineStart += srcLines[l].length + 1;
    }
    var lineStr = srcLines[lineIdx];

    var wrapperMatch = lineStr.match(/^(\s*(?:[a-zA-Z_][a-zA-Z0-9_-]*\s*(?::\s*|\([^)]*\)\s*))?\[)([^\[\]]*)(\]\s*,?\s*)$/);
    if (wrapperMatch) {
      var innerStart = lineStart + wrapperMatch[1].length;
      var innerLen = wrapperMatch[2].length;
      return Math.max(s, Math.min(e, innerStart + Math.round(hxFrac * innerLen)));
    }

    var leadMatch = lineStr.match(/^(\s*(?:[-+]\s+)?)/);
    var leadCols = leadMatch ? leadMatch[1].length : 0;
    var trimmedLen = Math.max(0, lineStr.length - leadCols);
    var charOff = leadCols + Math.round(hxFrac * trimmedLen);
    return Math.max(s, Math.min(e, lineStart + charOff));
  }

  return Math.max(s, Math.min(e, Math.round(s + hxFrac * (e - s))));
};

TypstBidirectionalCursor.prototype.mapClickInsidePillToSource = function(el, segStart, segEnd, clientX, clientY, rawSource, pageIdx) {
  var s = parseInt(segStart, 10);
  var e = parseInt(segEnd, 10);
  if (isNaN(s)) s = 0;
  if (isNaN(e)) e = s;
  if (e < s) { var tmp = s; s = e; e = tmp; }
  if (e === s) return s;

  var mapS = s;
  var mapE = e;
  if (typeof pageIdx !== 'number' && el && el.getAttribute) {
    var innerS = parseInt(el.getAttribute('data-inner-start'), 10);
    var innerE = parseInt(el.getAttribute('data-inner-end'), 10);
    if (!isNaN(innerS) && !isNaN(innerE) && innerS >= s && innerE <= e && innerE >= innerS) {
      mapS = innerS;
      mapE = innerE;
      if (rawSource && rawSource[mapS] === ' ' && rawSource[mapE - 1] === ' ' && mapE - mapS >= 2) {
        mapS += 1;
        mapE -= 1;
      }
    }
  }

  try {
    var svgEl = el && el.tagName && el.tagName.toLowerCase() === 'svg'
      ? el
      : (el && el.querySelector ? el.querySelector('svg') : null);
    if (svgEl) {
      var svgMapped = this.mapRenderedSvgClickToSource(svgEl, mapS, mapE, clientX, clientY, rawSource, pageIdx);
      if (typeof svgMapped === 'number' && !isNaN(svgMapped)) {
        return svgMapped;
      }
    }

    if (this.visualLines && this.visualLines.length > 0 && el && !svgEl) {
      var off = this.visualToSourcePosition(clientX, clientY);
      if (typeof off === 'number' && !isNaN(off)) {
        return Math.max(s, Math.min(e, Math.round(off)));
      }
    }
  } catch (err) {
    console.error('mapClickInsidePillToSource hit-test error:', err);
  }

  try {
    var rect = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    if (!rect || (rect.width <= 0 && rect.height <= 0)) return mapS;
    var fx = rect.width > 0 ? (clientX - rect.left) / rect.width : 0;
    var fy = rect.height > 0 ? (clientY - rect.top) / rect.height : 0;
    fx = Math.max(0, Math.min(1, fx));
    fy = Math.max(0, Math.min(1, fy));
    var frac = rect.height > rect.width * 1.5 ? (fy * 0.6 + fx * 0.4) : fx;
    return Math.max(mapS, Math.min(mapE, Math.round(mapS + frac * (mapE - mapS))));
  } catch (err2) {
    console.error('mapClickInsidePillToSource bounding-rect fallback error:', err2);
    return mapS;
  }
};

TypstBidirectionalCursor.prototype.renderSelections = function(selections) {
  this.selectionLayerEl.innerHTML = '';
  if (!selections || selections.length === 0) return;

  var pageRect = this.pageEl.getBoundingClientRect();
  var scale = this.scale || 1;
  var rawRects = [];
  var minDim = EditorConfig.hitTest.rectMinDimensionPx;

  for (var s = 0; s < selections.length; s++) {
    var sel = selections[s];
    if (sel.anchor === sel.head) continue;
    var selMin = Math.min(sel.anchor, sel.head);
    var selMax = Math.max(sel.anchor, sel.head);

    for (var i = 0; i < this.segments.length; i++) {
      var seg = this.segments[i];
      if (seg.end <= selMin || seg.start >= selMax) continue;

      var overStart = Math.max(seg.start, selMin);
      var overEnd = Math.min(seg.end, selMax);
      if (overStart >= overEnd) continue;

      if ((seg.kind === 'run' || seg.kind === 'chip-inner') && seg.textNode) {
        var nodeLen = seg.textNode.nodeValue.length;
        var lStart = Math.max(0, Math.min(nodeLen, overStart - seg.start));
        var lEnd = Math.max(lStart, Math.min(nodeLen, overEnd - seg.start));
        if (lEnd > lStart) {
          this._sharedRange.setStart(seg.textNode, lStart);
          this._sharedRange.setEnd(seg.textNode, lEnd);
          var clientRects = this._sharedRange.getClientRects();
          for (var rIdx = 0; rIdx < clientRects.length; rIdx++) {
            var cr = clientRects[rIdx];
            if (cr.width > minDim && cr.height > minDim) {
              rawRects.push({
                left: (cr.left - pageRect.left) / scale,
                top: (cr.top - pageRect.top) / scale,
                right: (cr.right - pageRect.left) / scale,
                bottom: (cr.bottom - pageRect.top) / scale
              });
            }
          }
        }
      } else {
        var er = seg.el.getBoundingClientRect();
        if (er.width > minDim && er.height > minDim) {
          var fracStart = seg.end > seg.start ? (overStart - seg.start) / (seg.end - seg.start) : 0;
          var fracEnd = seg.end > seg.start ? (overEnd - seg.start) / (seg.end - seg.start) : 1;
          var leftPx = er.left + fracStart * er.width;
          var rightPx = er.left + fracEnd * er.width;
          rawRects.push({
            left: (leftPx - pageRect.left) / scale,
            top: (er.top - pageRect.top) / scale,
            right: (rightPx - pageRect.left) / scale,
            bottom: (er.bottom - pageRect.top) / scale
          });
        }
      }
    }
  }

  if (rawRects.length === 0) return;

  rawRects.sort(function(a, b) {
    return Math.abs(a.top - b.top) > EditorConfig.hitTest.lineGroupToleranceY ? a.top - b.top : a.left - b.left;
  });

  var merged = [rawRects[0]];
  for (var m = 1; m < rawRects.length; m++) {
    var prev = merged[merged.length - 1];
    var cur = rawRects[m];
    if (
      Math.abs(cur.top - prev.top) <= EditorConfig.hitTest.selectionMergeTopPx &&
      Math.abs(cur.bottom - prev.bottom) <= EditorConfig.hitTest.selectionMergeBottomPx &&
      cur.left <= prev.right + EditorConfig.hitTest.selectionMergeGapX
    ) {
      prev.left = Math.min(prev.left, cur.left);
      prev.right = Math.max(prev.right, cur.right);
      prev.top = Math.min(prev.top, cur.top);
      prev.bottom = Math.max(prev.bottom, cur.bottom);
    } else {
      merged.push(cur);
    }
  }

  var frag = document.createDocumentFragment();
  for (var k = 0; k < merged.length; k++) {
    var mr = merged[k];
    var div = document.createElement('div');
    div.className = 'sel-rect';
    div.style.left = mr.left.toFixed(1) + 'px';
    div.style.top = mr.top.toFixed(1) + 'px';
    div.style.width = Math.max(EditorConfig.hitTest.selectionMinWidthPx, mr.right - mr.left).toFixed(1) + 'px';
    div.style.height = Math.max(EditorConfig.hitTest.selectionMinHeightPx, mr.bottom - mr.top).toFixed(1) + 'px';
    frag.appendChild(div);
  }
  this.selectionLayerEl.appendChild(frag);
};

TypstBidirectionalCursor.prototype.renderCarets = function(cursors) {
  if (!cursors || cursors.length === 0) {
    this.caretLayerEl.innerHTML = '';
    this._caretEls = [];
    this._prevCaretCoords = [];
    return;
  }

  while (this._caretEls.length > cursors.length) {
    var rem = this._caretEls.pop();
    if (rem && rem.parentNode) rem.parentNode.removeChild(rem);
    this._prevCaretCoords.pop();
  }
  while (this._caretEls.length < cursors.length) {
    var el = document.createElement('div');
    el.className = 'editor-caret' + (this._caretEls.length > 0 ? ' secondary-caret' : '');
    this.caretLayerEl.appendChild(el);
    this._caretEls.push(el);
    this._prevCaretCoords.push(null);
  }

  for (var i = 0; i < cursors.length; i++) {
    var c = cursors[i];
    var pos = this.sourceToVisualPosition(c.head);
    var caret = this._caretEls[i];
    var prev = this._prevCaretCoords[i];
    var newX = +pos.x.toFixed(1);
    var newY = +pos.y.toFixed(1);
    var newH = +pos.height.toFixed(1);

    var moved = !prev || prev.x !== newX || prev.y !== newY || prev.h !== newH;
    var largeJump = !prev || Math.abs(newX - prev.x) > 260 || Math.abs(newY - prev.y) > 260;

    if (largeJump) {
      caret.classList.add('caret-no-anim');
    }
    caret.style.left = newX + 'px';
    caret.style.top = newY + 'px';
    caret.style.height = newH + 'px';

    if (largeJump) {
      void caret.offsetWidth;
      caret.classList.remove('caret-no-anim');
    }

    if (moved) {
      caret.style.animation = 'none';
      void caret.offsetWidth;
      caret.style.animation = '';
    }

    this._prevCaretCoords[i] = { x: newX, y: newY, h: newH };
  }
};

TypstBidirectionalCursor.prototype.getEquationBoundsAt = function(rawSource, offset) {
  var lineStart = rawSource.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
  var lineEnd = rawSource.indexOf('\n', offset);
  if (lineEnd === -1) lineEnd = rawSource.length;

  var i = lineStart;
  while (i < lineEnd) {
    if (rawSource[i] === '$') {
      var closeIdx = rawSource.indexOf('$', i + 1);
      var eqEnd = (closeIdx !== -1 && closeIdx < lineEnd) ? closeIdx + 1 : lineEnd;
      var innerStart = i + 1;
      var innerEnd = (closeIdx !== -1 && closeIdx < lineEnd) ? closeIdx : lineEnd;
      if (offset >= i && offset <= eqEnd) {
        return {
          outerStart: i,
          innerStart: innerStart,
          innerEnd: innerEnd,
          outerEnd: eqEnd
        };
      }
      i = eqEnd;
    } else {
      i++;
    }
  }
  return null;
};

TypstBidirectionalCursor.prototype.moveByVisualLine = function(currentOffset, deltaLines, preferredModelX) {
  if (this.visualLines.length === 0) return currentOffset;
  var curPos = this.sourceToVisualPosition(currentOffset);
  var nextIdx = curPos.vlineIndex + deltaLines;
  if (nextIdx < 0) return 0;
  if (nextIdx >= this.visualLines.length) {
    return this.visualLines[this.visualLines.length - 1].end;
  }
  var targetLine = this.visualLines[nextIdx];
  var modelX = preferredModelX !== null && preferredModelX !== undefined ? preferredModelX : curPos.x;
  var liveTarget = this.modelToClient(modelX, targetLine.midY);
  var moved = this.visualToSourcePosition(liveTarget.x, liveTarget.y);
  if (moved === currentOffset && deltaLines !== 0) {
    return deltaLines < 0 ? targetLine.start : targetLine.end;
  }
  return moved;
};

TypstBidirectionalCursor.prototype.moveToVisualLineEdge = function(currentOffset, toEnd) {
  if (this.visualLines.length === 0) return currentOffset;
  var curPos = this.sourceToVisualPosition(currentOffset);
  var vl = this.visualLines[curPos.vlineIndex];
  if (!vl) return currentOffset;
  var targetModelX = toEnd ? (vl.right + 500) : (vl.left - 50);
  var liveTarget = this.modelToClient(targetModelX, vl.midY);
  return this.visualToSourcePosition(liveTarget.x, liveTarget.y);
};

export { TypstBidirectionalCursor };
```

```src/editor-input.js
// *************************************************************************/
// Extracted from new.html lines 5474-6428.

import { EditorConfig, escapeHtml, showToast } from './config.js';
import { renderTypstMarkdownHtml } from './highlight.js';
import { TypstCompletionEngine } from './completion.js';
import { TypstVFS } from './vfs.js';
import { TypstWYSIWYGEditor } from './editor.js';

/*************************************************************************
 * 11. CONTEXT-AWARE AUTOCOMPLETE, LOSSLESS TABLES & INPUT HANDLERS
 *************************************************************************/
TypstWYSIWYGEditor.prototype.updateLspPopup = function(manual, allowAutoOpen) {
  var self = this;
  var popup = document.getElementById('lspPopup');
  if (!popup) return;
  if (this.hasActiveRangeSelection() || this.cursors.length === 0 || this._activeInlineCm || this.viewMode !== 'wysiwyg') {
    popup.classList.remove('open');
    this.lspItems = [];
    return;
  }
  var wasOpen = popup.classList.contains('open');
  if (!manual && !allowAutoOpen && !wasOpen) {
    popup.classList.remove('open');
    this.lspItems = [];
    return;
  }
  var head = this.cursors[0].head;
  var items = TypstCompletionEngine.getCompletions(
    this.rawSource,
    head,
    this.lastCompile ? this.lastCompile.scope : null,
    TypstVFS.activeFile,
    Boolean(manual),
    Boolean(allowAutoOpen)
  );
  if (!items || items.length === 0) {
    popup.classList.remove('open');
    this.lspItems = [];
    return;
  }

  this.lspItems = items;
  if (this.lspActiveIndex >= items.length) this.lspActiveIndex = 0;

  var activeItem = items[this.lspActiveIndex];
  var scope = this.lastCompile ? this.lastCompile.scope : null;

  var renderPopupContents = function() {
    var pos = self.cursorEngine.sourceToVisualPosition(head);
    popup.style.left = Math.min(window.innerWidth - EditorConfig.overlays.lspPopupMarginX, Math.max(12, pos.clientX)) + 'px';
    popup.style.top = Math.min(window.innerHeight - EditorConfig.overlays.lspPopupMarginY, pos.clientY + EditorConfig.overlays.lspPopupOffsetY) + 'px';

    var sigHint = TypstCompletionEngine.getActiveSignatureHint();
    var headerTitle = sigHint && sigHint.label ? sigHint.label : (items[0].modeLabel || 'Tinymist LSP');
    var html = '<div class="lsp-header"><span>' + escapeHtml(headerTitle) + '</span><span>Tab / ↵</span></div>';
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      html +=
        '<div class="lsp-item' + (i === self.lspActiveIndex ? ' active' : '') + '" data-lsp-idx="' + i + '">' +
          '<div class="lsp-left">' +
            '<span class="lsp-kind">' + escapeHtml(it.kind) + '</span>' +
            '<span>' + escapeHtml(it.label) + '</span>' +
          '</div>' +
          '<span class="lsp-detail">' + escapeHtml(it.detail || '') + '</span>' +
        '</div>';
    }
    var curActive = items[self.lspActiveIndex];
    if (curActive && curActive.documentation) {
      html += '<div class="lsp-doc-pane">' + renderTypstMarkdownHtml(curActive.documentation, scope) + '</div>';
    }
    popup.innerHTML = html;
    popup.classList.add('open');
  };

  renderPopupContents();

  if (activeItem && !activeItem._resolvedRequested) {
    activeItem._resolvedRequested = true;
    TypstCompletionEngine.resolveCompletionItem(activeItem).then(function() {
      if (self.lspItems && self.lspItems[self.lspActiveIndex] === activeItem && popup.classList.contains('open')) {
        renderPopupContents();
      }
    }).catch(function(err) {
      console.warn('LSP resolve update failed:', err);
    });
  }
};

TypstWYSIWYGEditor.prototype.acceptLspCompletion = function(idx) {
  var item = this.lspItems[idx !== undefined ? idx : this.lspActiveIndex];
  if (!item) return false;
  this.pushUndo();
  var before = this.rawSource.slice(0, item.tokenStart);
  var after = this.rawSource.slice(item.tokenEnd);
  this.rawSource = before + item.insert + after;
  var newHead = item.tokenStart + item.insert.length - (item.cursorBack || 0);
  this.cursors = [{ anchor: newHead, head: newHead, preferredX: null }];
  this.lspItems = [];
  var popup = document.getElementById('lspPopup');
  if (popup) popup.classList.remove('open');
  this.render();
  return true;
};

// Lossless Table Editing (preserves stroke, fill, inset, align, gutter, etc.)
TypstWYSIWYGEditor.prototype.findTableContextAt = function(offset) {
  for (var t = 0; t < this.tableRegistry.length; t++) {
    var tbl = this.tableRegistry[t];
    if (offset >= tbl.callStart && offset <= tbl.end) {
      var cols = Math.max(1, tbl.columns || 1);
      for (var c = 0; c < tbl.cells.length; c++) {
        var cell = tbl.cells[c];
        if (offset >= cell.openBracket && offset <= cell.closeBracket + 1) {
          return {
            tableIdx: t,
            table: tbl,
            cellIdx: c,
            rowIdx: Math.floor(c / cols),
            colIdx: c % cols,
            cell: cell,
            cols: cols,
            rows: Math.ceil(tbl.cells.length / cols)
          };
        }
      }
    }
  }
  return null;
};

// Vertical arrow navigation inside tables: moves between the cells above/below
// in the same column, preserving the caret's horizontal position. Returns false
// to fall back to generic visual-line movement when not applicable.
TypstWYSIWYGEditor.prototype.navigateTableCellVertical = function(ctx, lineDelta, cur) {
  if (cur.preferredX === null) {
    cur.preferredX = this.cursorEngine.sourceToVisualPosition(cur.head).x;
  }

  // Caret on the opening bracket of the first cell: Down enters row 0, Up falls back to generic movement
  var inHeaderZone = cur.head < ctx.cell.bodyStart;
  if (inHeaderZone && lineDelta < 0) return false;

  // Multi-line cells: walk the cell's own visual lines before switching rows.
  // Only a visual line that strictly belongs to this cell counts: neighboring
  // cells in the same table row share the caret's line height, so a plain
  // moveByVisualLine can hit-test right back into the current cell.
  if (!inHeaderZone) {
    var vls = this.cursorEngine.visualLines;
    var curTop = null;
    for (var li = 0; li < vls.length; li++) {
      if (cur.head >= vls[li].start && cur.head <= vls[li].end) { curTop = vls[li].top; break; }
    }
    if (curTop !== null) {
      var bestLine = null;
      for (var lj = 0; lj < vls.length; lj++) {
        var vl2 = vls[lj];
        if (vl2.start < ctx.cell.bodyStart || vl2.end > ctx.cell.bodyEnd) continue;
        if (lineDelta > 0 ? vl2.top <= curTop : vl2.top >= curTop) continue;
        if (!bestLine || (lineDelta > 0 ? vl2.top < bestLine.top : vl2.top > bestLine.top)) bestLine = vl2;
      }
      if (bestLine) {
        var inCellPt = this.cursorEngine.modelToClient(cur.preferredX, bestLine.midY);
        var inCellOff = this.cursorEngine.visualToSourcePosition(inCellPt.x, inCellPt.y);
        if (inCellOff < bestLine.start) inCellOff = bestLine.start;
        if (inCellOff > bestLine.end) inCellOff = bestLine.end;
        cur.head = cur.anchor = inCellOff;
        return true;
      }
    }
  }

  var targetRow = inHeaderZone ? 0 : ctx.rowIdx + lineDelta;
  var targetCol = ctx.colIdx;
  var targetCell = null;
  if (targetRow >= 0 && targetRow < ctx.rows) {
    targetCell = ctx.table.cells[targetRow * ctx.cols + ctx.colIdx];
    if (!targetCell) {
      // Ragged last row: fall back to the closest existing column
      for (var cc = ctx.cols - 1; cc >= 0; cc--) {
        var altCell = ctx.table.cells[targetRow * ctx.cols + cc];
        if (altCell) { targetCell = altCell; targetCol = cc; break; }
      }
    }
  }

  // First/last row: leave the table entirely
  if (!targetCell) {
    var wrapEl = this.contentEl.querySelector('.typ-table-wrap[data-table-idx="' + ctx.tableIdx + '"]');
    if (!wrapEl) return false;
    var wrapRect = wrapEl.getBoundingClientRect();
    var exitY = lineDelta < 0 ? wrapRect.top - 8 : wrapRect.bottom + 8;
    var exitPt = this.cursorEngine.modelToClient(cur.preferredX, 0);
    var exitOff = this.cursorEngine.visualToSourcePosition(exitPt.x, exitY);
    if (exitOff >= ctx.table.callStart && exitOff <= ctx.table.end) {
      exitOff = lineDelta < 0 ? ctx.table.headerEnd : ctx.table.end;
    }
    cur.head = cur.anchor = exitOff;
    cur.preferredX = null;
    return true;
  }

  var tdEl = this.contentEl.querySelector(
    '.typ-table[data-table-idx="' + ctx.tableIdx + '"] td[data-row-idx="' + targetRow + '"][data-col-idx="' + targetCol + '"]'
  );
  if (!tdEl) return false;
  var lineEls = tdEl.querySelectorAll('.vline');
  if (lineEls.length === 0) return false;
  var targetLineEl = lineDelta > 0 ? lineEls[0] : lineEls[lineEls.length - 1];
  var lineRect = targetLineEl.getBoundingClientRect();
  var hitPt = this.cursorEngine.modelToClient(cur.preferredX, 0);
  var moved = this.cursorEngine.visualToSourcePosition(hitPt.x, (lineRect.top + lineRect.bottom) / 2);
  if (moved < targetCell.bodyStart) moved = targetCell.bodyStart;
  if (moved > targetCell.bodyEnd) moved = targetCell.bodyEnd;
  cur.head = moved;
  cur.anchor = moved;
  return true;
};

TypstWYSIWYGEditor.prototype.applySelectedTableCellsHighlight = function() {
  var tds = this.contentEl.querySelectorAll('.typ-table td.td-selected');
  for (var i = 0; i < tds.length; i++) tds[i].classList.remove('td-selected');
  if (!this.selectedTableCells) return;
  var sel = this.selectedTableCells;
  var rMin = Math.min(sel.r1, sel.r2), rMax = Math.max(sel.r1, sel.r2);
  var cMin = Math.min(sel.c1, sel.c2), cMax = Math.max(sel.c1, sel.c2);
  var allTds = this.contentEl.querySelectorAll('.typ-table[data-table-idx="' + sel.tableIdx + '"] td');
  for (var j = 0; j < allTds.length; j++) {
    var td = allTds[j];
    var r = parseInt(td.getAttribute('data-row-idx'), 10);
    var c = parseInt(td.getAttribute('data-col-idx'), 10);
    if (r >= rMin && r <= rMax && c >= cMin && c <= cMax) {
      td.classList.add('td-selected');
    }
  }
};

// Preserves all non-cell named and positional arguments when rewriting #table(...)
TypstWYSIWYGEditor.prototype.rebuildTableSource = function(tbl, newCols, grid2D, targetRow, targetCol) {
  var preservedArgs = [];
  var foundColumnsArg = false;

  if (tbl.parsedArgs && tbl.parsedArgs._namedList) {
    for (var nIdx = 0; nIdx < tbl.parsedArgs._namedList.length; nIdx++) {
      var named = tbl.parsedArgs._namedList[nIdx];
      if (named.key === 'columns') {
        preservedArgs.push('columns: ' + newCols);
        foundColumnsArg = true;
      } else {
        preservedArgs.push(named.raw);
      }
    }
  }
  if (!foundColumnsArg) {
    preservedArgs.unshift('columns: ' + newCols);
  }
  if (tbl.parsedArgs && tbl.parsedArgs._pos) {
    for (var pIdx = 0; pIdx < tbl.parsedArgs._pos.length; pIdx++) {
      preservedArgs.push(tbl.parsedArgs._pos[pIdx].raw);
    }
  }

  var cellStrings = [];
  for (var r = 0; r < grid2D.length; r++) {
    for (var c = 0; c < newCols; c++) {
      var val = (grid2D[r] && grid2D[r][c] !== undefined) ? grid2D[r][c] : '';
      cellStrings.push('[' + val + ']');
    }
  }

  var newTableCall = '#table(' + preservedArgs.concat(cellStrings).join(', ') + ')';
  this.pushUndo();
  this.rawSource = this.rawSource.slice(0, tbl.callStart) + newTableCall + this.rawSource.slice(tbl.end);
  this.selectedTableCells = null;
  this.render();

  var updatedTbl = this.tableRegistry[0];
  for (var t = 0; t < this.tableRegistry.length; t++) {
    if (this.tableRegistry[t].callStart === tbl.callStart) {
      updatedTbl = this.tableRegistry[t];
      break;
    }
  }
  if (updatedTbl && updatedTbl.cells.length > 0) {
    var clampedR = Math.max(0, Math.min(grid2D.length - 1, targetRow || 0));
    var clampedC = Math.max(0, Math.min(newCols - 1, targetCol || 0));
    var idx = Math.min(updatedTbl.cells.length - 1, clampedR * newCols + clampedC);
    var dest = updatedTbl.cells[idx].bodyStart;
    this.cursors = [{ anchor: dest, head: dest, preferredX: null }];
    this.render();
  }
};

TypstWYSIWYGEditor.prototype.extractTableGrid = function(tbl) {
  var cols = Math.max(1, tbl.columns || 1);
  var rows = Math.max(1, Math.ceil(tbl.cells.length / cols));
  var grid = [];
  for (var r = 0; r < rows; r++) {
    var rowArr = [];
    for (var c = 0; c < cols; c++) {
      var cell = tbl.cells[r * cols + c];
      rowArr.push(cell ? this.rawSource.slice(cell.bodyStart, cell.bodyEnd) : '');
    }
    grid.push(rowArr);
  }
  return { cols: cols, rows: rows, grid: grid };
};

TypstWYSIWYGEditor.prototype.performTableOperation = function(op) {
  var ctx = this.findTableContextAt(this.cursors[0].head);
  var tableIdx = ctx ? ctx.tableIdx : this.contextTableTarget.tableIdx;
  var rowIdx = ctx ? ctx.rowIdx : this.contextTableTarget.rowIdx;
  var colIdx = ctx ? ctx.colIdx : this.contextTableTarget.colIdx;
  var tbl = this.tableRegistry[tableIdx];
  if (!tbl) return;

  var info = this.extractTableGrid(tbl);
  var grid = info.grid;
  var cols = info.cols;
  var rows = info.rows;

  if (op === 'add-row-above' || op === 'add-row-below') {
    var insRow = op === 'add-row-above' ? rowIdx : rowIdx + 1;
    var emptyRow = [];
    for (var c = 0; c < cols; c++) emptyRow.push('');
    grid.splice(insRow, 0, emptyRow);
    this.rebuildTableSource(tbl, cols, grid, insRow, colIdx);
  } else if (op === 'add-col-before' || op === 'add-col-after') {
    var insCol = op === 'add-col-before' ? colIdx : colIdx + 1;
    for (var r = 0; r < rows; r++) {
      grid[r].splice(insCol, 0, '');
    }
    this.rebuildTableSource(tbl, cols + 1, grid, rowIdx, insCol);
  } else if (op === 'remove-row') {
    if (rows <= 1) {
      grid[0] = grid[0].map(function() { return ''; });
      this.rebuildTableSource(tbl, cols, grid, 0, colIdx);
    } else {
      grid.splice(rowIdx, 1);
      this.rebuildTableSource(tbl, cols, grid, Math.max(0, rowIdx - 1), colIdx);
    }
  } else if (op === 'remove-col') {
    if (cols <= 1) {
      for (var r2 = 0; r2 < rows; r2++) grid[r2][0] = '';
      this.rebuildTableSource(tbl, 1, grid, rowIdx, 0);
    } else {
      for (var r3 = 0; r3 < rows; r3++) grid[r3].splice(colIdx, 1);
      this.rebuildTableSource(tbl, cols - 1, grid, rowIdx, Math.max(0, colIdx - 1));
    }
  }
};

TypstWYSIWYGEditor.prototype.handleSelectedTableCellsDelete = function() {
  if (!this.selectedTableCells) return false;
  var sel = this.selectedTableCells;
  var tbl = this.tableRegistry[sel.tableIdx];
  if (!tbl) {
    this.selectedTableCells = null;
    return false;
  }
  var info = this.extractTableGrid(tbl);
  var grid = info.grid;
  var cols = info.cols;
  var rows = info.rows;

  var rMin = Math.min(sel.r1, sel.r2), rMax = Math.max(sel.r1, sel.r2);
  var cMin = Math.min(sel.c1, sel.c2), cMax = Math.max(sel.c1, sel.c2);

  var isFullRows = (cMin === 0 && cMax === cols - 1);
  var isFullCols = (rMin === 0 && rMax === rows - 1);

  if (isFullRows && (rMax - rMin + 1) < rows) {
    grid.splice(rMin, rMax - rMin + 1);
    this.rebuildTableSource(tbl, cols, grid, Math.min(rMin, grid.length - 1), 0);
    showToast('Deleted selected table row(s)');
    return true;
  }

  if (isFullCols && (cMax - cMin + 1) < cols) {
    var removeCount = cMax - cMin + 1;
    for (var r = 0; r < rows; r++) {
      grid[r].splice(cMin, removeCount);
    }
    this.rebuildTableSource(tbl, cols - removeCount, grid, 0, Math.min(cMin, cols - removeCount - 1));
    showToast('Deleted selected table column(s)');
    return true;
  }

  for (var rr = rMin; rr <= rMax; rr++) {
    for (var cc = cMin; cc <= cMax; cc++) {
      if (grid[rr] && grid[rr][cc] !== undefined) grid[rr][cc] = '';
    }
  }
  this.rebuildTableSource(tbl, cols, grid, rMin, cMin);
  showToast('Cleared selected table cells');
  return true;
};

// Word & Paragraph Selection Helpers for Double-Click and Triple-Click
TypstWYSIWYGEditor.prototype.getWordBoundsAt = function(offset) {
  var src = this.rawSource;
  var len = src.length;
  var isWordChar = function(ch) {
    return /[a-zA-Z0-9_#\-]/.test(ch);
  };
  var start = Math.max(0, Math.min(len, offset));
  var end = start;
  if (start > 0 && (start === len || !isWordChar(src[start])) && isWordChar(src[start - 1])) {
    start--;
    end--;
  }
  while (start > 0 && isWordChar(src[start - 1])) start--;
  while (end < len && isWordChar(src[end])) end++;
  return { start: start, end: end };
};

TypstWYSIWYGEditor.prototype.moveByWordOffset = function(offset, dir) {
  var src = this.rawSource;
  var len = src.length;
  var isWord = function(ch) { return /[a-zA-Z0-9_#\-]/.test(ch); };
  var isSpace = function(ch) { return /\s/.test(ch); };
  var pos = Math.max(0, Math.min(len, offset));

  if (dir < 0) {
    while (pos > 0 && isSpace(src[pos - 1])) pos--;
    if (pos > 0 && isWord(src[pos - 1])) {
      while (pos > 0 && isWord(src[pos - 1])) pos--;
    } else if (pos > 0) {
      while (pos > 0 && !isWord(src[pos - 1]) && !isSpace(src[pos - 1])) pos--;
    }
    return pos;
  } else {
    while (pos < len && isSpace(src[pos])) pos++;
    if (pos < len && isWord(src[pos])) {
      while (pos < len && isWord(src[pos])) pos++;
    } else if (pos < len) {
      while (pos < len && !isWord(src[pos]) && !isSpace(src[pos])) pos++;
    }
    return pos;
  }
};

TypstWYSIWYGEditor.prototype.getParagraphBoundsAt = function(offset) {
  var src = this.rawSource;
  if (this.lastCompile && this.lastCompile.astNodes) {
    var findInNodes = function(nodes) {
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        if (offset >= n.start && offset <= n.end) {
          if (n.type === 'container-block' && n.children) {
            var childMatch = findInNodes(n.children);
            if (childMatch) return childMatch;
          }
          return { start: n.start, end: n.end };
        }
      }
      return null;
    };
    var blockBounds = findInNodes(this.lastCompile.astNodes);
    if (blockBounds) return blockBounds;
  }
  var lineStart = src.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
  var lineEnd = src.indexOf('\n', offset);
  if (lineEnd === -1) lineEnd = src.length;
  return { start: lineStart, end: lineEnd };
};

TypstWYSIWYGEditor.prototype.insertTextAtCursors = function(text) {
  if (this.selectedTableCells) {
    this.selectedTableCells = null;
  }
  this.pushUndo();
  var pairs = { '(': ')', '[': ']', '{': '}', '"': '"', '*': '*', '_': '_', '`': '`', '$': '$' };
  var sorted = this.cursors.slice().sort(function(a, b) {
    return Math.min(b.anchor, b.head) - Math.min(a.anchor, a.head);
  });

  for (var i = 0; i < sorted.length; i++) {
    var c = sorted[i];
    var from = Math.min(c.anchor, c.head);
    var to = Math.max(c.anchor, c.head);
    var selectedText = this.rawSource.slice(from, to);

    if (from === to && (text === ')' || text === ']' || text === '}' || text === '"' || text === '$') && this.rawSource[from] === text) {
      c.anchor = c.head = from + 1;
      continue;
    }

    if (from !== to && pairs[text]) {
      var wrapped = text + selectedText + pairs[text];
      this.rawSource = this.rawSource.slice(0, from) + wrapped + this.rawSource.slice(to);
      c.anchor = from + 1;
      c.head = from + 1 + selectedText.length;
    } else if (from === to && (text === '(' || text === '[' || text === '{' || text === '"' || text === '$')) {
      var pairInsert = text + pairs[text];
      this.rawSource = this.rawSource.slice(0, from) + pairInsert + this.rawSource.slice(to);
      c.anchor = c.head = from + 1;
    } else {
      this.rawSource = this.rawSource.slice(0, from) + text + this.rawSource.slice(to);
      c.anchor = c.head = from + text.length;
    }
    c.preferredX = null;
  }

  this.cursors = sorted.reverse();
  this._justTyped = true;
  this.render();
};

TypstWYSIWYGEditor.prototype.deleteAtCursors = function(direction, e) {
  var self = this;
  if (this.selectedTableCells && this.handleSelectedTableCellsDelete()) {
    return;
  }
  var isRepeat = Boolean(e && e.repeat);
  var isAlt = Boolean(e && e.altKey);
  var isMeta = Boolean(e && e.metaKey);

  if (!isRepeat) {
    this.pushUndo();
  }
  var pairs = { '(': ')', '[': ']', '{': '}', '"': '"', '$': '$' };
  var sorted = this.cursors.slice().sort(function(a, b) {
    return Math.min(b.anchor, b.head) - Math.min(a.anchor, a.head);
  });
  var changed = false;

  for (var i = 0; i < sorted.length; i++) {
    var c = sorted[i];
    var from = Math.min(c.anchor, c.head);
    var to = Math.max(c.anchor, c.head);
    if (from === to) {
      if (direction < 0 && from > 0) {
        if (isMeta) {
          var lStart = this.rawSource.lastIndexOf('\n', Math.max(0, from - 1)) + 1;
          from = lStart < from ? lStart : Math.max(0, from - 1);
        } else if (isAlt) {
          from = this.moveByWordOffset(from, -1);
        } else {
          var prevCh = this.rawSource[from - 1];
          var nextCh = this.rawSource[from];
          if (pairs[prevCh] && pairs[prevCh] === nextCh) {
            to++;
          }
          from--;
        }
      } else if (direction > 0 && to < this.rawSource.length) {
        if (isAlt) {
          to = this.moveByWordOffset(to, 1);
        } else {
          to++;
        }
      }
    }
    if (from !== to) {
      this.rawSource = this.rawSource.slice(0, from) + this.rawSource.slice(to);
      changed = true;
    }
    c.anchor = c.head = from;
    c.preferredX = null;
  }
  this.cursors = sorted.reverse();
  if (!changed) return;

  if (isRepeat) {
    this.render(true);
    clearTimeout(this._repeatCompileTimer);
    this._repeatCompileTimer = setTimeout(function() {
      self.render(false);
    }, EditorConfig.timing.repeatCompileDebounceMs);
  } else {
    this.render(false);
  }
};
TypstWYSIWYGEditor.prototype.handleEnterKey = function(e) {
  var head = this.cursors[0].head;
  var tblCtx = this.findTableContextAt(head);
  if (tblCtx) {
    if (e.metaKey || e.ctrlKey) {
      this.contextTableTarget = {
        tableIdx: tblCtx.tableIdx,
        rowIdx: tblCtx.rowIdx,
        colIdx: tblCtx.colIdx
      };
      this.performTableOperation('add-row-below');
      showToast('Added table row below');
      return;
    }
    if (e.shiftKey) {
      this.insertTextAtCursors('\n');
      return;
    }
    var nextRowIdx = tblCtx.rowIdx + 1;
    if (nextRowIdx < tblCtx.rows) {
      var belowCell = tblCtx.table.cells[nextRowIdx * tblCtx.cols + tblCtx.colIdx];
      if (belowCell) {
        this.cursors = [{ anchor: belowCell.bodyStart, head: belowCell.bodyStart, preferredX: null }];
        this.render(true);
        return;
      }
    }
    this.insertTextAtCursors('\n');
    return;
  }

  var lineStart = this.rawSource.lastIndexOf('\n', Math.max(0, head - 1)) + 1;
  var lineEnd = this.rawSource.indexOf('\n', head);
  if (lineEnd === -1) lineEnd = this.rawSource.length;
  var lineStr = this.rawSource.slice(lineStart, lineEnd);

  // Fenced code block indentation preservation
  var indentMatch = lineStr.match(/^(\s+)/);
  var listMatch = lineStr.match(/^(\s*[-+]\s+)(.*)$/);
  if (listMatch) {
    var prefix = listMatch[1];
    var body = listMatch[2];
    if (body.trim() === '') {
      this.pushUndo();
      this.rawSource = this.rawSource.slice(0, lineStart) + this.rawSource.slice(lineEnd);
      this.cursors = [{ anchor: lineStart, head: lineStart, preferredX: null }];
      this.render();
      return;
    }
    this.insertTextAtCursors('\n' + prefix);
    return;
  }

  // When pressing Enter on a directive/code line (#let, #set, #import, etc.), groupConsecutiveCodeNodes
  // automatically keeps the new blank line in the code-group until the user types non-code text!
  if (indentMatch && this.isCursorInsideCodeblockFence(head)) {
    this.insertTextAtCursors('\n' + indentMatch[1]);
    return;
  }

  this.insertTextAtCursors('\n');
};

TypstWYSIWYGEditor.prototype.isCursorInsideCodeblockFence = function(offset) {
  if (!this.lastCompile || !this.lastCompile.astNodes) return false;
  var nodes = this.lastCompile.astNodes;
  for (var i = 0; i < nodes.length; i++) {
    if (nodes[i].type === 'codeblock' && offset >= nodes[i].start && offset <= nodes[i].end) {
      return true;
    }
  }
  return false;
};

TypstWYSIWYGEditor.prototype.bindEditorEvents = function() {
  var self = this;
  var tableMenuEl = document.getElementById('tableContextMenu');

  this.setupHoverDelegation();

  var lspPopupEl = document.getElementById('lspPopup');
  if (lspPopupEl) {
    lspPopupEl.addEventListener('mousedown', function(e) {
      e.preventDefault();
      e.stopPropagation();
      var itemEl = e.target.closest ? e.target.closest('[data-lsp-idx]') : null;
      if (itemEl) {
        self.acceptLspCompletion(parseInt(itemEl.getAttribute('data-lsp-idx'), 10));
        self.hiddenInput.focus();
      }
    });
  }

  if (tableMenuEl) {
    tableMenuEl.addEventListener('mousedown', function(e) {
      e.stopPropagation();
    });
    tableMenuEl.addEventListener('click', function(e) {
      var opEl = e.target.closest ? e.target.closest('[data-tbl-op]') : null;
      if (opEl) {
        var op = opEl.getAttribute('data-tbl-op');
        tableMenuEl.classList.remove('open');
        self.performTableOperation(op);
        self.hiddenInput.focus();
      }
    });
  }
  this.workspaceEl.addEventListener('mousedown', function(e) {
    if (e.button !== 0) return;
    if (self.viewMode === 'source') return;
    if (tableMenuEl && !tableMenuEl.contains(e.target)) {
      tableMenuEl.classList.remove('open');
    }
    var errBadge = e.target.closest ? e.target.closest('.typ-render-err-badge') : null;
    if (errBadge) {
      e.preventDefault();
      e.stopPropagation();
      var errTip = document.getElementById('errHoverTooltip');
      if (errTip) errTip.classList.remove('open');
      var errOffset = parseInt(errBadge.getAttribute('data-err-offset') || '0', 10);
      self.jumpToSourceLocation(errOffset, TypstVFS.activeFile);
      return;
    }
    if (e.target.closest && e.target.closest('.cm-editor')) return;


    // 1. Table Corner Button click
    var cornerBtn = e.target.closest ? e.target.closest('[data-table-corner]') : null;
    if (cornerBtn) {
      e.preventDefault();
      e.stopPropagation();
      var tIdx = parseInt(cornerBtn.getAttribute('data-table-corner'), 10);
      var activeCtx = self.findTableContextAt(self.cursors[0].head);
      self.contextTableTarget = {
        tableIdx: tIdx,
        rowIdx: (activeCtx && activeCtx.tableIdx === tIdx) ? activeCtx.rowIdx : 0,
        colIdx: (activeCtx && activeCtx.tableIdx === tIdx) ? activeCtx.colIdx : 0
      };
      var btnRect = cornerBtn.getBoundingClientRect();
      tableMenuEl.style.left = Math.min(window.innerWidth - EditorConfig.overlays.tableMenuMarginX, btnRect.left) + 'px';
      tableMenuEl.style.top = Math.min(window.innerHeight - EditorConfig.overlays.tableMenuMarginY, btnRect.bottom + EditorConfig.overlays.tableMenuOffsetY) + 'px';
      tableMenuEl.classList.toggle('open');
      return;
    }

    // 2. Color Swatch Picker click (supports hex literals, rgb()/luma()/named expressions, and #let color variables)
    var swatchEl = e.target.closest ? e.target.closest('.color-swatch') : null;
    if (swatchEl) {
      e.preventDefault();
      e.stopPropagation();
      var cStart = parseInt(swatchEl.getAttribute('data-color-start'), 10);
      var cEnd = parseInt(swatchEl.getAttribute('data-color-end'), 10);
      var cMode = swatchEl.getAttribute('data-color-mode') || 'hex';
      var cVarName = swatchEl.getAttribute('data-color-varname') || '';
      var curHex = swatchEl.getAttribute('data-color-hex') || '#2563eb';
      var alphaSuffix = curHex.length === 9 ? curHex.slice(7, 9) : '';
      var picker = document.getElementById('colorPickerInput');
      picker.value = curHex.slice(0, 7);
      picker.onchange = function() {
        self.pushUndo();
        var chosenHex = picker.value + alphaSuffix;
        if (cMode === 'var' && cVarName) {
          var varDefRe = new RegExp('(#let\\s+' + cVarName.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&') + '\\s*=\\s*)([^\\n]+)');
          if (varDefRe.test(self.rawSource)) {
            self.rawSource = self.rawSource.replace(varDefRe, '$1rgb("' + chosenHex + '")');
            self.render();
            return;
          }
        }
        var existingToken = self.rawSource.slice(cStart, cEnd);
        var hasLeadingHash = existingToken.startsWith('#') && cMode === 'expr';
        var newColorStr = cMode === 'expr'
          ? ((hasLeadingHash ? '#' : '') + 'rgb("' + chosenHex + '")')
          : chosenHex;
        self.rawSource = self.rawSource.slice(0, cStart) + newColorStr + self.rawSource.slice(cEnd);
        self.render();
      };
      picker.click();
      return;
    }

    // 3. Typst-Aware Unit Scrubber (refuses to corrupt compound expressions like `2pt + col`!)
    var scrubEl = e.target.closest ? e.target.closest('[data-unit-start]') : null;
    if (scrubEl) {
      var isCompound = scrubEl.getAttribute('data-unit-compound') === 'true';
      var uStart = parseInt(scrubEl.getAttribute('data-unit-start'), 10);
      var uEnd = parseInt(scrubEl.getAttribute('data-unit-end'), 10);
      var uVal = parseFloat(scrubEl.getAttribute('data-unit-val'));
      var uSuffix = scrubEl.getAttribute('data-unit-suffix') || 'pt';
      if (!isNaN(uStart) && !isNaN(uEnd) && !isNaN(uVal)) {
        e.preventDefault();
        self.pushUndo();
        self.activeScrub = {
          startPos: uStart,
          currentEndPos: uEnd,
          startVal: uVal,
          unitSuffix: uSuffix,
          isCompound: isCompound,
          startY: e.clientY,
          moved: false
        };
        return;
      }
    }

    // 4a. Direct click on a rendered Typst SVG page in Preview Mode
    var svgPageEl = e.target.closest ? e.target.closest('.svg-page-card[data-svg-page-idx]') : null;
    if (svgPageEl) {
      e.preventDefault();
      var pageIdx = parseInt(svgPageEl.getAttribute('data-svg-page-idx'), 10) || 0;
      var spStart = parseInt(svgPageEl.getAttribute('data-seg-start'), 10) || 0;
      var spEnd = parseInt(svgPageEl.getAttribute('data-seg-end'), 10) || self.rawSource.length;
      var svgHitOffset = self.cursorEngine.mapClickInsidePillToSource(svgPageEl, spStart, spEnd, e.clientX, e.clientY, self.rawSource, pageIdx);
      self.cursors = [{ anchor: svgHitOffset, head: svgHitOffset, preferredX: null }];
      self.setViewMode('wysiwyg');
      var jumpPos = self.cursorEngine.sourceToVisualPosition(svgHitOffset);
      self.workspaceEl.scrollTo({
        top: Math.max(0, jumpPos.y * (self.cursorEngine.scale || 1) - EditorConfig.overlays.scrollTopOffsetOutlinePx),
        behavior: 'smooth'
      });
      if (!self._activeInlineCm) self.hiddenInput.focus({ preventScroll: true });
      return;
    }

    // 4b. Direct click inside an expanded WASM block's live preview or pill SVG
    var livePreviewEl = e.target.closest ? e.target.closest('.typ-wasm-live-preview[data-preview-start]') : null;
    var clickedOffset;
    if (livePreviewEl) {
      e.preventDefault();
      var pStart = parseInt(livePreviewEl.getAttribute('data-preview-start'), 10);
      var pEnd = parseInt(livePreviewEl.getAttribute('data-preview-end'), 10);
      clickedOffset = self.cursorEngine.mapClickInsidePillToSource(livePreviewEl, pStart, pEnd, e.clientX, e.clientY, self.rawSource);
      self.cursors = [{ anchor: clickedOffset, head: clickedOffset, preferredX: null }];
      if (self._activeInlineCm) {
        var localOff = Math.max(0, clickedOffset - self._activeInlineCm.start);
        self._activeInlineCm.instance.setSelection(localOff, localOff);
        self._activeInlineCm.instance.focus();
      } else {
        self.render(true);
      }
      return;
    }
    var directPillEl = e.target.closest ? e.target.closest('[data-seg-kind="pill"]') : null;
    if (directPillEl) {
      var dpStart = parseInt(directPillEl.getAttribute('data-seg-start'), 10);
      var dpEnd = parseInt(directPillEl.getAttribute('data-seg-end'), 10);
      clickedOffset = self.cursorEngine.mapClickInsidePillToSource(directPillEl, dpStart, dpEnd, e.clientX, e.clientY, self.rawSource);
      self._lastExpandedPillClick = { time: performance.now(), offset: clickedOffset, x: e.clientX, y: e.clientY };
    } else {
      clickedOffset = self.cursorEngine.visualToSourcePosition(e.clientX, e.clientY);
    }
    if (
      e.detail === 2 &&
      self._lastExpandedPillClick &&
      (performance.now() - self._lastExpandedPillClick.time < EditorConfig.hitTest.pillClickMergeWindowMs)
    ) {
      if (Math.hypot(e.clientX - self._lastExpandedPillClick.x, e.clientY - self._lastExpandedPillClick.y) < EditorConfig.hitTest.pillClickMergeRadiusPx) {
        clickedOffset = self._lastExpandedPillClick.offset;
      }
    }
    var tdEl = e.target.closest ? e.target.closest('.typ-table td[data-cell-start]') : null;
    var modelX = self.cursorEngine.clientToModel(e.clientX, e.clientY).x;

    // 5. Double-Click (Select Word + Enable Word-by-Word Drag Selection)
    if (e.detail === 2) {
      e.preventDefault();
      var wordBounds = self.getWordBoundsAt(clickedOffset);
      self.selectedTableCells = null;
      self.cursors = [{ anchor: wordBounds.start, head: wordBounds.end, preferredX: null }];
      self.isMouseSelecting = true;
      self.dragSelectionGranularity = 'word';
      self.dragInitialRange = { start: wordBounds.start, end: wordBounds.end };
      self.mouseDownClientX = e.clientX;
      self.mouseDownClientY = e.clientY;
      self.hasExceededDragThreshold = false;
      self.render(true);
      if (!self._activeInlineCm) self.hiddenInput.focus({ preventScroll: true });
      return;
    }

    // 6. Triple-Click (Select Paragraph or Table Cell + Enable Paragraph Drag Selection)
    if (e.detail >= 3) {
      e.preventDefault();
      self.selectedTableCells = null;
      var triStart, triEnd;
      if (tdEl) {
        triStart = parseInt(tdEl.getAttribute('data-cell-start'), 10);
        triEnd = parseInt(tdEl.getAttribute('data-cell-end'), 10);
      } else {
        var parBounds = self.getParagraphBoundsAt(clickedOffset);
        triStart = parBounds.start;
        triEnd = parBounds.end;
      }
      self.cursors = [{ anchor: triStart, head: triEnd, preferredX: null }];
      self.isMouseSelecting = true;
      self.dragSelectionGranularity = 'line';
      self.dragInitialRange = { start: triStart, end: triEnd };
      self.mouseDownClientX = e.clientX;
      self.mouseDownClientY = e.clientY;
      self.hasExceededDragThreshold = false;
      self.render(true);
      if (!self._activeInlineCm) self.hiddenInput.focus({ preventScroll: true });
      return;
    }

    // 7. Single Click / Drag Start
    e.preventDefault();
    self.selectedTableCells = null;
    self.dragSelectionGranularity = 'char';
    self.dragInitialRange = null;

    if (tdEl) {
      var tdStart = parseInt(tdEl.getAttribute('data-cell-start'), 10);
      var tdEnd = parseInt(tdEl.getAttribute('data-cell-end'), 10);
      if (clickedOffset < tdStart) {
        clickedOffset = tdStart;
      } else if (clickedOffset > tdEnd) {
        clickedOffset = tdEnd;
      }
      self.isTableCellDragging = {
        tableIdx: parseInt(tdEl.getAttribute('data-table-idx'), 10),
        startRow: parseInt(tdEl.getAttribute('data-row-idx'), 10),
        startCol: parseInt(tdEl.getAttribute('data-col-idx'), 10)
      };
    } else {
      self.isTableCellDragging = null;
    }

    if (e.metaKey || e.ctrlKey) {
      self.cursors.push({ anchor: clickedOffset, head: clickedOffset, preferredX: modelX });
    } else if (e.shiftKey && self.cursors.length > 0) {
      self.cursors[0].head = clickedOffset;
      self.cursors[0].preferredX = modelX;
    } else {
      self.cursors = [{ anchor: clickedOffset, head: clickedOffset, preferredX: modelX }];
    }

    self.mouseDownClientX = e.clientX;
    self.mouseDownClientY = e.clientY;
    self.hasExceededDragThreshold = false;
    self._pointerEditClick = true;
    self.render(true);
    self._pointerEditClick = false;
    self.isMouseSelecting = !self._activeInlineCm;
    if (!self._activeInlineCm) self.hiddenInput.focus({ preventScroll: true });
  });

  window.addEventListener('mousemove', function(e) {
    // Handle active Unit / #v(...) scrubbing
    if (self.activeScrub) {
      var dy = self.activeScrub.startY - e.clientY;
      if (Math.abs(dy) < EditorConfig.scrub.moveThresholdPx && !self.activeScrub.moved) return;
      self.activeScrub.moved = true;

      if (self.activeScrub.isCompound) {
        showToast('Edit compound expression directly');
        self.activeScrub = null;
        return;
      }

      var newVal;
      if (e.shiftKey) {
        var fineDelta = Math.round(dy / EditorConfig.scrub.fineDivisor) * EditorConfig.scrub.fineStep;
        newVal = +(self.activeScrub.startVal + fineDelta).toFixed(1);
      } else {
        var coarseDelta = Math.round(dy / EditorConfig.scrub.coarseDivisor);
        newVal = Math.round(self.activeScrub.startVal + coarseDelta);
      }

      var replacement = String(newVal) + self.activeScrub.unitSuffix;
      self.rawSource =
        self.rawSource.slice(0, self.activeScrub.startPos) +
        replacement +
        self.rawSource.slice(self.activeScrub.currentEndPos);

      self.activeScrub.currentEndPos = self.activeScrub.startPos + replacement.length;
      self.cursors = [{
        anchor: self.activeScrub.currentEndPos,
        head: self.activeScrub.currentEndPos,
        preferredX: null
      }];
      self.render();
      return;
    }

    if (!self.isMouseSelecting) return;

    // Enforce drag threshold so simple clicks never accidentally create a range selection
    if (!self.hasExceededDragThreshold) {
      var distMoved = Math.hypot(e.clientX - self.mouseDownClientX, e.clientY - self.mouseDownClientY);
      if (distMoved < EditorConfig.hitTest.dragSelectThresholdPx) {
        return;
      }
      self.hasExceededDragThreshold = true;
    }

    if (self.isTableCellDragging) {
      var hoverTd = e.target && e.target.closest ? e.target.closest('.typ-table td[data-cell-start]') : null;
      if (hoverTd) {
        var hTblIdx = parseInt(hoverTd.getAttribute('data-table-idx'), 10);
        var hRow = parseInt(hoverTd.getAttribute('data-row-idx'), 10);
        var hCol = parseInt(hoverTd.getAttribute('data-col-idx'), 10);
        if (hTblIdx === self.isTableCellDragging.tableIdx &&
            (hRow !== self.isTableCellDragging.startRow || hCol !== self.isTableCellDragging.startCol)) {
          self.selectedTableCells = {
            tableIdx: hTblIdx,
            r1: self.isTableCellDragging.startRow,
            c1: self.isTableCellDragging.startCol,
            r2: hRow,
            c2: hCol
          };
          self.applySelectedTableCellsHighlight();
          return;
        } else {
          self.selectedTableCells = null;
          self.applySelectedTableCellsHighlight();
        }
      }
    }

    var dragOffset = self.cursorEngine.visualToSourcePosition(e.clientX, e.clientY);
    var primary = self.cursors[self.cursors.length - 1];
    var dragModelX = self.cursorEngine.clientToModel(e.clientX, e.clientY).x;

    // Word-by-word selection when dragging after double-click
    if (self.dragSelectionGranularity === 'word' && self.dragInitialRange) {
      var dragWord = self.getWordBoundsAt(dragOffset);
      var newAnchor = dragOffset < self.dragInitialRange.start ? self.dragInitialRange.end : self.dragInitialRange.start;
      var newHead = dragOffset < self.dragInitialRange.start ? dragWord.start : Math.max(self.dragInitialRange.end, dragWord.end);
      if (primary.anchor !== newAnchor || primary.head !== newHead) {
        primary.anchor = newAnchor;
        primary.head = newHead;
        primary.preferredX = dragModelX;
        self.cursorEngine.renderSelections(self.cursors);
        self.cursorEngine.renderCarets(self.cursors);
        self.updateFooterStats();
        self.updateDebugInspector();
      }
      return;
    }

    // Paragraph/line selection when dragging after triple-click
    if (self.dragSelectionGranularity === 'line' && self.dragInitialRange) {
      var dragPar = self.getParagraphBoundsAt(dragOffset);
      var lAnchor = dragOffset < self.dragInitialRange.start ? self.dragInitialRange.end : self.dragInitialRange.start;
      var lHead = dragOffset < self.dragInitialRange.start ? dragPar.start : Math.max(self.dragInitialRange.end, dragPar.end);
      if (primary.anchor !== lAnchor || primary.head !== lHead) {
        primary.anchor = lAnchor;
        primary.head = lHead;
        primary.preferredX = dragModelX;
        self.cursorEngine.renderSelections(self.cursors);
        self.cursorEngine.renderCarets(self.cursors);
        self.updateFooterStats();
        self.updateDebugInspector();
      }
      return;
    }

    if (primary.head !== dragOffset) {
      var wasCollapsed = primary.anchor === primary.head;
      primary.head = dragOffset;
      primary.preferredX = dragModelX;
      if (wasCollapsed) {
        self.render(true);
      } else {
        self.cursorEngine.renderSelections(self.cursors);
        self.cursorEngine.renderCarets(self.cursors);
        self.updateFooterStats();
        self.updateDebugInspector();
      }
    }
  });

  window.addEventListener('mouseup', function(e) {
    if (self.activeScrub) {
      if (!self.activeScrub.moved) {
        var clickOff = self.cursorEngine.visualToSourcePosition(e.clientX, e.clientY);
        self.cursors = [{ anchor: clickOff, head: clickOff, preferredX: self.cursorEngine.clientToModel(e.clientX, e.clientY).x }];
        self.render(true);
      }
      self.activeScrub = null;
      if (!self._activeInlineCm) self.hiddenInput.focus();
    }
    if (self.isMouseSelecting) {
      self.isMouseSelecting = false;
      self.isTableCellDragging = null;
      self.dragSelectionGranularity = 'char';
      self.dragInitialRange = null;
    }
  });

  this.hiddenInput.addEventListener('keydown', function(e) {
    var isMod = e.metaKey || e.ctrlKey;

    // 1. Autocomplete Popup keyboard navigation
    if (self.lspItems && self.lspItems.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        self.lspActiveIndex = (self.lspActiveIndex + 1) % self.lspItems.length;
        self.updateLspPopup(true);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        self.lspActiveIndex = (self.lspActiveIndex - 1 + self.lspItems.length) % self.lspItems.length;
        self.updateLspPopup(true);
        return;
      }
      if (e.key === 'Tab' || e.key === 'Enter') {
        e.preventDefault();
        self.acceptLspCompletion(self.lspActiveIndex);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        self.lspItems = [];
        document.getElementById('lspPopup').classList.remove('open');
        return;
      }
    }

    if (e.ctrlKey && e.code === 'Space') {
      e.preventDefault();
      var curHead = self.cursors[0] ? self.cursors[0].head : 0;
      TypstCompletionEngine.triggerManualCompletion(self.rawSource, curHead, TypstVFS.activeFile);
      self.updateLspPopup(true);
      return;
    }

    // 2. Table Cmd+Enter / Ctrl+Enter: Add New Row Below (must run before generic Mod shortcuts)
    if (e.key === 'Enter') {
      e.preventDefault();
      self.handleEnterKey(e);
      return;
    }

    // 3. Global Document & Formatting Shortcuts
    if (isMod) {
      if (e.altKey && /^Digit[0-6]$/.test(e.code)) {
        e.preventDefault();
        var hLevel = parseInt(e.code.slice(5), 10);
        self.applyHeadingLevel(hLevel);
        return;
      }
      var k = e.key.toLowerCase();
      if (k === 's') {
        e.preventDefault();
        if (e.shiftKey) self.executeAction('save-pdf-tab');
        else self.executeAction('save-typ');
        return;
      }
      if (k === 'p') {
        e.preventDefault();
        self.executeAction('print');
        return;
      }
      if (k === 'o') {
        e.preventDefault();
        self.executeAction('open-folder');
        return;
      }
      if (k === '\\') {
        e.preventDefault();
        self.toggleSidebar();
        return;
      }
      if (k === 'f') {
        e.preventDefault();
        self.executeAction('find-replace');
        return;
      }
      if (k === 'k') {
        e.preventDefault();
        self.executeAction('link');
        return;
      }
      if (k === 'd' && e.altKey) {
        e.preventDefault();
        self.executeAction('debug');
        return;
      }
      if (k === 'a') {
        e.preventDefault();
        self.executeAction('select-all');
        return;
      }
      if (k === 'z') {
        e.preventDefault();
        if (e.shiftKey) self.executeAction('redo');
        else self.executeAction('undo');
        return;
      }
      if (k === 'y') {
        e.preventDefault();
        self.executeAction('redo');
        return;
      }
      if (k === 'b') {
        e.preventDefault();
        self.executeAction('bold');
        return;
      }
      if (k === 'i') {
        e.preventDefault();
        self.executeAction('italic');
        return;
      }
      if (k === 'u') {
        e.preventDefault();
        self.executeAction('underline');
        return;
      }
      if (k === 'e') {
        e.preventDefault();
        if (e.shiftKey) self.executeAction('block-math');
        else self.executeAction('math');
        return;
      }
    }

    // 4. Table Tab / Shift+Tab Cell Navigation (jumps to adjacent cell and selects all its content)
    if (e.key === 'Tab') {
      var tblCtx = self.findTableContextAt(self.cursors[0].head);
      if (tblCtx) {
        e.preventDefault();
        var nextIdx = e.shiftKey ? tblCtx.cellIdx - 1 : tblCtx.cellIdx + 1;
        if (nextIdx >= 0 && nextIdx < tblCtx.table.cells.length) {
          var targetCell = tblCtx.table.cells[nextIdx];
          self.selectedTableCells = null;
          self.cursors = [{ anchor: targetCell.bodyStart, head: targetCell.bodyEnd, preferredX: null }];
          self.render(true);
        }
        return;
      }
      e.preventDefault();
      self.insertTextAtCursors('  ');
      return;
    }

    // 5. Arrow Key Navigation
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      var dir = e.key === 'ArrowLeft' ? -1 : 1;
      var primary = self.cursors[0];
      var tCtx = self.findTableContextAt(primary.head);

      if (!e.shiftKey && !e.metaKey && !e.altKey && tCtx && primary.anchor === primary.head) {
        if (dir === 1 && primary.head === tCtx.cell.bodyEnd && tCtx.cellIdx + 1 < tCtx.table.cells.length) {
          var nextC = tCtx.table.cells[tCtx.cellIdx + 1];
          self.cursors = [{ anchor: nextC.bodyStart, head: nextC.bodyStart, preferredX: null }];
          self.render(true);
          return;
        }
        if (dir === -1 && primary.head === tCtx.cell.bodyStart && tCtx.cellIdx - 1 >= 0) {
          var prevC = tCtx.table.cells[tCtx.cellIdx - 1];
          self.cursors = [{ anchor: prevC.bodyEnd, head: prevC.bodyEnd, preferredX: null }];
          self.render(true);
          return;
        }
      }

      for (var cIdx = 0; cIdx < self.cursors.length; cIdx++) {
        var cur = self.cursors[cIdx];
        if (e.metaKey) {
          var edgeOff = self.cursorEngine.moveToVisualLineEdge(cur.head, dir > 0);
          cur.head = edgeOff;
          if (!e.shiftKey) cur.anchor = edgeOff;
        } else if (e.altKey) {
          var wordOff = self.moveByWordOffset(cur.head, dir);
          cur.head = wordOff;
          if (!e.shiftKey) cur.anchor = wordOff;
        } else if (!e.shiftKey && cur.anchor !== cur.head) {
          cur.head = dir < 0 ? Math.min(cur.anchor, cur.head) : Math.max(cur.anchor, cur.head);
          cur.anchor = cur.head;
        } else {
          var nextOff = Math.max(0, Math.min(self.rawSource.length, cur.head + dir));
          cur.head = nextOff;
          if (!e.shiftKey) cur.anchor = nextOff;
        }
        cur.preferredX = null;
      }
      self.render(true);
      return;
    }

    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      var lineDelta = e.key === 'ArrowUp' ? -1 : 1;

      // Table rows: move to the cell above/below before generic line movement
      if (!e.shiftKey && !e.metaKey && !e.altKey && self.cursors.length === 1 &&
          self.cursors[0].anchor === self.cursors[0].head) {
        var vTblCtx = self.findTableContextAt(self.cursors[0].head);
        if (vTblCtx && self.navigateTableCellVertical(vTblCtx, lineDelta, self.cursors[0])) {
          self.render(true);
          return;
        }
      }
      for (var uIdx = 0; uIdx < self.cursors.length; uIdx++) {
        var cObj = self.cursors[uIdx];
        if (e.metaKey) {
          var docEdge = lineDelta < 0 ? 0 : self.rawSource.length;
          cObj.head = docEdge;
          if (!e.shiftKey) cObj.anchor = docEdge;
          cObj.preferredX = null;
          continue;
        }
        if (!e.shiftKey && cObj.anchor !== cObj.head) {
          var collapsedOff = lineDelta < 0 ? Math.min(cObj.anchor, cObj.head) : Math.max(cObj.anchor, cObj.head);
          cObj.anchor = cObj.head = collapsedOff;
          cObj.preferredX = null;
          continue;
        }
        if (cObj.preferredX === null) {
          cObj.preferredX = self.cursorEngine.sourceToVisualPosition(cObj.head).x;
        }
        var newOff = self.cursorEngine.moveByVisualLine(cObj.head, lineDelta, cObj.preferredX);
        cObj.head = newOff;
        if (!e.shiftKey) cObj.anchor = newOff;
      }
      self.render(true);
      return;
    }

    if (e.key === 'Backspace') {
      e.preventDefault();
      self.deleteAtCursors(-1, e);
      return;
    }

    if (e.key === 'Delete') {
      e.preventDefault();
      self.deleteAtCursors(1, e);
      return;
    }
  });

  this.hiddenInput.addEventListener('input', function() {
    var val = self.hiddenInput.value;
    if (val) {
      self.hiddenInput.value = '';
      self.insertTextAtCursors(val);
    }
  });

  window.addEventListener('copy', function(e) {
    if (document.activeElement !== self.hiddenInput) return;
    var c = self.cursors[0];
    if (c && c.anchor !== c.head) {
      e.preventDefault();
      var sub = self.rawSource.slice(Math.min(c.anchor, c.head), Math.max(c.anchor, c.head));
      e.clipboardData.setData('text/plain', sub);
    }
  });

  window.addEventListener('cut', function(e) {
    if (document.activeElement !== self.hiddenInput) return;
    var c = self.cursors[0];
    if (c && c.anchor !== c.head) {
      e.preventDefault();
      var sub = self.rawSource.slice(Math.min(c.anchor, c.head), Math.max(c.anchor, c.head));
      e.clipboardData.setData('text/plain', sub);
      self.deleteAtCursors(-1);
    }
  });

  window.addEventListener('paste', function(e) {
    var modal = document.getElementById('imagePasteModal');
    if (modal && modal.classList.contains('open')) return;
    var nfModal = document.getElementById('newFileModal');
    if (nfModal && nfModal.classList.contains('open')) return;

    var items = (e.clipboardData && e.clipboardData.items) || [];
    for (var i = 0; i < items.length; i++) {
      if (items[i].type && items[i].type.indexOf('image/') === 0) {
        e.preventDefault();
        var blob = items[i].getAsFile();
        if (blob) self.promptImagePasteUpload(blob);
        return;
      }
    }

    if (document.activeElement !== self.hiddenInput) return;
    var txt = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
    if (txt) {
      e.preventDefault();
      self.insertTextAtCursors(txt);
    }
  });
};
```

```src/editor-sidebar.js
import { EditorConfig, EditorDefaults, escapeHtml, showToast } from './config.js';
import { TypstCompletionEngine } from './completion.js';
import { TypstUniverseRegistry } from './universe.js';
import { TypstVFS } from './vfs.js';
import { TypstWYSIWYGEditor } from './editor.js';
import { TypstWasmBridge } from './wasm-bridge.js';

TypstWYSIWYGEditor.prototype.promptImagePasteUpload = function(fileOrBlob) {
  var self = this;
  var reader = new FileReader();
  reader.onload = function() {
    self.pendingImageDataUrl = reader.result;
    var modal = document.getElementById('imagePasteModal');
    var nameInput = document.getElementById('imagePasteNameInput');
    var defaultName = (fileOrBlob.name && fileOrBlob.name !== 'image.png')
      ? fileOrBlob.name
      : (EditorConfig.files.defaultPastedImagePrefix + Object.keys(TypstVFS.files).length + EditorConfig.files.defaultPastedImageExt);
    nameInput.value = defaultName;
    modal.classList.add('open');
    setTimeout(function() {
      nameInput.focus();
      nameInput.select();
    }, EditorConfig.overlays.modalFocusDelayMs);
  };
  reader.readAsDataURL(fileOrBlob);
};

TypstWYSIWYGEditor.prototype.confirmImagePasteUpload = function() {
  var modal = document.getElementById('imagePasteModal');
  var nameInput = document.getElementById('imagePasteNameInput');
  var imgName = (nameInput.value || (EditorConfig.files.defaultPastedImagePrefix + '1' + EditorConfig.files.defaultPastedImageExt)).trim();
  if (imgName.indexOf('.') === -1) {
    imgName += EditorConfig.files.defaultPastedImageExt;
  }
  if (this.pendingImageDataUrl) {
    TypstVFS.putFile(imgName, this.pendingImageDataUrl, 'image');
    this.pendingImageDataUrl = null;
    modal.classList.remove('open');
    this.insertTextAtCursors('#image("' + imgName + '", width: ' + EditorConfig.files.defaultImageWidth + ')');
    showToast('Added ' + imgName + ' to workspace');
    this.hiddenInput.focus();
  }
};

TypstWYSIWYGEditor.prototype.promptNewFileModal = function() {
  var modal = document.getElementById('newFileModal');
  var input = document.getElementById('newFileNameInput');
  if (!modal || !input) return;
  input.value = EditorConfig.files.defaultNewSectionPrefix + Object.keys(TypstVFS.files).length + EditorConfig.files.defaultNewSectionExt;
  modal.classList.add('open');
  setTimeout(function() {
    input.focus();
    input.select();
  }, EditorConfig.overlays.modalFocusDelayMs);
};

TypstWYSIWYGEditor.prototype.createNewWorkspaceFile = function(rawName) {
  var clean = TypstVFS.normalizePath(rawName);
  if (!clean) return;
  if (clean.indexOf('.') === -1) {
    clean += EditorConfig.files.defaultNewSectionExt;
  }
  if (!TypstVFS.files[clean]) {
    var content = /\.typ$/i.test(clean) ? EditorDefaults.snippets.newSectionContent : '';
    TypstVFS.putFile(clean, content, 'text');
  }
  this.switchToFile(clean);
  TypstCompletionEngine.syncAllWorkspaceFiles().catch(function() {});
  showToast('Created ' + clean);
};

TypstWYSIWYGEditor.prototype.switchToFile = function(fileName) {
  var fObj = TypstVFS.getFile(fileName);
  if (!fObj || fObj.kind !== 'text') return;
  this.syncToVFS();
  this.destroyActiveInlineCm();
  TypstVFS.activeFile = fObj.name;
  var labelEl = document.getElementById('activeFileNameLabel');
  if (labelEl) labelEl.textContent = '/ ' + fObj.name;
  this.rawSource = fObj.content;
  this.cursors = [{ anchor: 0, head: 0, preferredX: null }];
  this.undoStack = [];
  this.redoStack = [];
  this._renderedBlocks = [];
  this._lastSvgPageSvgs = [];
  this._lastThumbsSig = null;
  TypstWasmBridge.resetForFileSwitch();
  if (this.viewMode === 'source' && this._sourceCm) {
    this._sourceCm.setFileUri(fObj.name);
    this._sourceCm.setValue(this.rawSource, 0, 0);
  }
  this.render(false);
  this.updateSidebarPanes();
};

TypstWYSIWYGEditor.prototype.openSidebarTab = function(tabName) {
  this.toggleSidebar(true);
  var tabs = document.querySelectorAll('.sidebar-tab');
  var panes = document.querySelectorAll('.sidebar-pane');
  for (var i = 0; i < tabs.length; i++) {
    tabs[i].classList.toggle('active', tabs[i].getAttribute('data-side-tab') === tabName);
  }
  for (var j = 0; j < panes.length; j++) {
    panes[j].classList.toggle('active', panes[j].id === 'sidePane-' + tabName);
  }
  this.updateSidebarPanes();
};

TypstWYSIWYGEditor.prototype.toggleSidebar = function(forceOpen) {
  var sb = document.getElementById('leftSidebar');
  if (!sb) return;
  var isOpen = forceOpen !== undefined ? forceOpen : !sb.classList.contains('open');
  sb.classList.toggle('open', isOpen);
  sb.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
  if (this.workspaceEl) {
    this.workspaceEl.classList.toggle('sidebar-open', isOpen);
  }
  this.updateResponsiveScale();
  this.updateSidebarPanes();
};
TypstWYSIWYGEditor.prototype.jumpToSourceLocation = function(offset, fileName) {
  if (fileName && fileName !== TypstVFS.activeFile && TypstVFS.getFile(fileName)) {
    this.switchToFile(fileName);
  }
  var len = this.rawSource.length;
  var off = Math.max(0, Math.min(len, parseInt(offset, 10) || 0));
  this.cursors = [{ anchor: off, head: off, preferredX: null }];
  this.destroyActiveInlineCm();
  if (this.viewMode === 'source') {
    if (this._sourceCm) {
      this._sourceCm.setSelection(off, off);
      this._sourceCm.focus();
    }
    return;
  }
  if (this.viewMode === 'svg') {
    this.setViewMode('wysiwyg');
  }
  this.render(true);
  try {
    var pos = this.cursorEngine.sourceToVisualPosition(off);
    if (pos && isFinite(pos.y)) {
      this.workspaceEl.scrollTo({
        top: Math.max(0, pos.y * (this.cursorEngine.scale || 1) - EditorConfig.overlays.scrollTopOffsetOutlinePx),
        behavior: 'smooth'
      });
    }
  } catch (err) {
    console.warn('jumpToSourceLocation scroll failed:', err);
  }
  if (this.hiddenInput) this.hiddenInput.focus();
};


TypstWYSIWYGEditor.prototype.getActivePageIndex = function() {
  var head = this.cursors[0] ? this.cursors[0].head : 0;
  var starts = this.getPageStartOffsets();
  var activeIdx = 0;
  for (var i = 0; i < starts.length; i++) {
    if (head >= starts[i]) {
      activeIdx = i;
    } else {
      break;
    }
  }
  return activeIdx;
};

TypstWYSIWYGEditor.prototype.updateThumbSelectionUi = function() {
  var thumbsPane = document.getElementById('sidePane-thumbs');
  if (!thumbsPane) return;

  var activePageIdx = this.getActivePageIndex();
  var cards = thumbsPane.querySelectorAll('.thumb-card[data-thumb-page]');
  for (var i = 0; i < cards.length; i++) {
    var p = parseInt(cards[i].getAttribute('data-thumb-page'), 10);
    cards[i].classList.toggle('active', p === activePageIdx);
    cards[i].classList.toggle('selected', this.selectedThumbPages.has(p));
  }

  var existingBar = document.getElementById('thumbsExportBar');
  var selCount = this.selectedThumbPages.size;
  if (selCount > 1) {
    var barHtml =
      '<span>' + selCount + ' pages selected</span>' +
      '<div class="thumbs-export-actions">' +
        '<button type="button" class="side-btn thumbs-export-btn" data-export-selected="pdf" title="Export selected pages as PDF">PDF</button>' +
        '<button type="button" class="side-btn thumbs-export-btn" data-export-selected="svg" title="Export selected pages as SVG">SVG</button>' +
        '<button type="button" class="side-btn thumbs-export-btn" data-export-selected="clear" title="Clear page selection">✕</button>' +
      '</div>';
    if (!existingBar) {
      var bar = document.createElement('div');
      bar.id = 'thumbsExportBar';
      bar.className = 'thumbs-sticky-export';
      bar.innerHTML = barHtml;
      thumbsPane.insertBefore(bar, thumbsPane.firstChild);
    } else {
      existingBar.innerHTML = barHtml;
    }
  } else if (existingBar && existingBar.parentNode) {
    existingBar.parentNode.removeChild(existingBar);
  }
};

TypstWYSIWYGEditor.prototype.exportSelectedPages = async function(format) {
  var indices = Array.from(this.selectedThumbPages);
  if (indices.length < 2) {
    showToast('Select 2 or more pages with ⌘+Click or ⇧+Click first');
    return;
  }
  var prefix = EditorConfig.files.selectedPagesExportPrefix;
  if (format === 'svg') {
    try {
      var combinedSvg = TypstWasmBridge.exportSelectedPagesSvg(indices);
      this.downloadBlob(
        new Blob([combinedSvg], { type: 'image/svg+xml;charset=utf-8' }),
        prefix + '.svg'
      );
      showToast('Exported ' + indices.length + ' selected pages as SVG');
    } catch (err) {
      console.error('Selected pages SVG export failed:', err);
      showToast('Selected SVG export error: ' + (err.message || err));
    }
    return;
  }

  try {
    showToast('Exporting ' + indices.length + ' selected pages to PDF…');
    var pdfBytes = await TypstWasmBridge.exportSelectedPagesPdf(indices);
    this.downloadBlob(new Blob([pdfBytes], { type: 'application/pdf' }), prefix + '.pdf');
    showToast('Exported ' + indices.length + ' selected pages as PDF');
  } catch (err) {
    console.error('Selected pages PDF export failed:', err);
    showToast('Selected PDF export error: ' + (err.message || err));
  }
};

TypstWYSIWYGEditor.prototype.updateSidebarPanes = function() {
  var sb = document.getElementById('leftSidebar');
  if (!sb || !sb.classList.contains('open')) return;

  // 1. Real Per-Page Typst WASM SVG Thumbnails (cached so cursor movement only toggles classes)
  var thumbsPane = document.getElementById('sidePane-thumbs');
  if (thumbsPane) {
    var pageSvgs = TypstWasmBridge.getPageSvgs();
    var svgSig = pageSvgs.length + ':' + pageSvgs.map(function(s) { return s.length; }).join(',');
    if (this._lastThumbsSig !== svgSig) {
      this._lastThumbsSig = svgSig;
      var tHtml = '';
      if (pageSvgs.length > 0) {
        for (var p = 0; p < pageSvgs.length; p++) {
          tHtml +=
            '<div class="thumb-card" data-thumb-page="' + p + '" title="Click to jump · ⌘+Click / ⇧+Click to select multiple">' +
              '<div class="thumb-preview">' + pageSvgs[p] + '</div>' +
              '<div class="thumb-label">Page ' + (p + 1) + '</div>' +
            '</div>';
        }
      } else {
        tHtml = '<div style="font-size:11px;color:var(--text-faint);padding:6px;">Compiling Typst SVG preview…</div>';
      }
      thumbsPane.innerHTML = tHtml;
    }
    this.updateThumbSelectionUi();
  }

  // 2. Document Outline + Quick File Switch / New .typ File
  var outlinePane = document.getElementById('sidePane-outline');
  if (outlinePane && this.lastCompile) {
    var fKeys = Object.keys(TypstVFS.files).filter(function(k) { return TypstVFS.files[k].kind === 'text'; });
    var filesHeaderHtml =
      '<div class="side-section-header">' +
        '<span>Documents</span>' +
        '<button type="button" class="side-btn" id="btnOutlineNewFile" title="New Typst File">+ New .typ</button>' +
      '</div>' +
      '<div class="outline-files-strip">';
    for (var fk = 0; fk < fKeys.length; fk++) {
      var fnKey = fKeys[fk];
      filesHeaderHtml +=
        '<button type="button" class="outline-file-pill' + (fnKey === TypstVFS.activeFile ? ' active' : '') + '" data-vfs-switch="' + escapeHtml(fnKey) + '">' +
          escapeHtml(fnKey) +
        '</button>';
    }
    filesHeaderHtml += '</div><div class="side-section-header" style="margin-top:6px;"><span>Structure</span></div>';
    var items = this.lastCompile.outline || [];
    var oHtml = filesHeaderHtml;
    if (items.length === 0) {
      oHtml += '<div class="side-empty">No headings or blocks</div>';
    } else {
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var cls = it.kind === 'heading'
          ? ('outline-lvl-' + Math.min(3, it.level || 1))
          : ('outline-kind-' + it.kind);
        var badge = it.kind === 'heading' ? ('H' + it.level) : it.kind.slice(0, 3).toUpperCase();
        oHtml +=
          '<div class="outline-item ' + cls + '" data-outline-offset="' + it.offset + '">' +
            '<span class="outline-badge">' + badge + '</span>' +
            '<span class="outline-title">' + escapeHtml(it.title) + '</span>' +
          '</div>';
      }
    }
    outlinePane.innerHTML = oHtml;
  }

  // 3. Errors & Warnings Panel
  var errHost = document.getElementById('errorsListHost');
  if (errHost) {
    var allDiags = TypstWasmBridge.getAllDiagnostics();
    if (allDiags.length === 0) {
      errHost.innerHTML = '<div class="side-empty-ok">✓ No errors or warnings</div>';
    } else {
      errHost.innerHTML = allDiags.map(function(d) {
        var sev = d.severity === 'warning' ? 'warning' : 'error';
        var locStr = (d.file || TypstVFS.activeFile) + ' · Ln ' + ((d.line || 0) + 1) + ', Col ' + ((d.character || 0) + 1);
        return (
          '<div class="err-panel-card ' + sev + '" data-err-jump-offset="' + (d.offset || 0) + '" data-err-jump-file="' + escapeHtml(d.file || TypstVFS.activeFile) + '">' +
            '<div class="err-panel-meta">' +
              '<span class="err-sev-pill ' + sev + '">' + sev.toUpperCase() + '</span>' +
              '<span class="err-loc">' + escapeHtml(locStr) + '</span>' +
            '</div>' +
            '<div class="err-panel-msg">' + escapeHtml(d.message) + '</div>' +
            (d.hint ? '<div class="err-panel-hint">' + escapeHtml(d.hint) + '</div>' : '') +
          '</div>'
        );
      }).join('');
    }
  }

  // 4. Workspace File Tree Tab
  var fileListEl = document.getElementById('fileTreeList');
  if (fileListEl) {
    var fNames = Object.keys(TypstVFS.files);
    var fHtml = '';
    var svgDocIcon = '<svg class="file-icon-svg" viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="1.8" fill="none"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';
    var svgImgIcon = '<svg class="file-icon-svg" viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="1.8" fill="none"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>';
    var svgDlIcon = '<svg viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" stroke-width="2" fill="none"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
    for (var f = 0; f < fNames.length; f++) {
      var fn = fNames[f];
      var fObj = TypstVFS.files[fn];
      var isAct = fn === TypstVFS.activeFile;
      fHtml +=
        '<div class="file-row' + (isAct ? ' active' : '') + '" data-vfs-file="' + escapeHtml(fn) + '">' +
          '<span class="file-row-name">' + (fObj.kind === 'image' ? svgImgIcon : svgDocIcon) + '<span>' + escapeHtml(fn) + '</span></span>' +
          '<button type="button" class="side-btn icon-only-btn" data-vfs-download="' + escapeHtml(fn) + '" title="Download file">' + svgDlIcon + '</button>' +
        '</div>';
    }
    fileListEl.innerHTML = fHtml;
  }

  // 5. Universe Packages
  this.renderUniversePackageList();
};

TypstWYSIWYGEditor.prototype.renderUniversePackageList = function() {
  var pkgListEl = document.getElementById('pkgInstalledList');
  if (!pkgListEl) return;
  var searchInput = document.getElementById('pkgSearchInput');
  var query = searchInput ? searchInput.value.trim() : '';
  if (!query) {
    pkgListEl.innerHTML = '<div class="side-empty">Search @preview/ packages</div>';
    return;
  }
  var results = TypstUniverseRegistry.search(query);
  if (results.length === 0) {
    pkgListEl.innerHTML = '<div class="side-empty">No matches</div>';
    return;
  }
  var pHtml = '';
  for (var k = 0; k < results.length; k++) {
    var pkg = results[k];
    pHtml +=
      '<div class="pkg-row" data-pkg-insert="' + escapeHtml(pkg.spec) + '" title="Click to insert #import &quot;' + escapeHtml(pkg.spec) + '&quot;">' +
        '<div style="min-width:0;flex:1;">' +
          '<div style="font-family:var(--font-mono);font-size:11px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + escapeHtml(pkg.spec) + '</div>' +
          '<div style="font-size:10.5px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + escapeHtml(pkg.description) + '</div>' +
        '</div>' +
        '<span class="outline-badge">+ import</span>' +
      '</div>';
  }
  pkgListEl.innerHTML = pHtml;
};

TypstWYSIWYGEditor.prototype.updateResponsiveScale = function() {
  if (!this.workspaceEl || !this.pageEl || !this.scaleStageEl) return;
  var availW = Math.max(200, this.workspaceEl.clientWidth - EditorConfig.page.workspaceGutter);
  var pageBaseW = EditorConfig.page.widthPx;
  this.pageEl.style.width = pageBaseW + 'px';

  var fitScale = availW < pageBaseW
    ? Math.max(EditorConfig.page.minScale, +(availW / pageBaseW).toFixed(3))
    : 1;
  var scale = this.zoomFactor !== null ? this.zoomFactor : fitScale;
  this.cursorEngine.scale = scale;

  this.scaleStageEl.style.width = Math.round(pageBaseW * scale) + 'px';
  this.pageEl.style.transform = scale !== 1 ? ('scale(' + scale + ')') : 'none';
  this.syncScaleStageHeight();

  var zoomBadge = document.getElementById('zoomBadge');
  if (zoomBadge) zoomBadge.textContent = Math.round(scale * 100) + '%';

  if (this.viewMode === 'wysiwyg') {
    this.cursorEngine.buildVisualLines();
    this.cursorEngine.renderSelections(this._activeInlineCm ? [] : this.cursors);
    this.cursorEngine.renderCarets(this._activeInlineCm ? [] : this.cursors);
  }
};

TypstWYSIWYGEditor.prototype.updateFooterStats = function() {
  var pageEl = document.getElementById('footerPageInfo');
  if (pageEl) {
    var total = Math.max(1, TypstWasmBridge.pageCount || 1);
    var cur = Math.min(total, this.getActivePageIndex() + 1);
    pageEl.textContent = 'Page ' + cur + ' of ' + total;
  }
  var wordEl = document.getElementById('footerWordCount');
  if (wordEl) {
    var src = this.rawSource || '';
    var countWords = function(text) {
      var trimmed = (text || '').trim();
      return trimmed ? trimmed.split(/\s+/).length : 0;
    };
    var totalWords = countWords(src);
    var selectedWords = 0;
    var hasSelection = false;
    var cursors = this.cursors || [];
    for (var i = 0; i < cursors.length; i++) {
      var anchor = Math.max(0, Math.min(src.length, cursors[i].anchor | 0));
      var head = Math.max(0, Math.min(src.length, cursors[i].head | 0));
      if (anchor !== head) {
        hasSelection = true;
        selectedWords += countWords(src.slice(Math.min(anchor, head), Math.max(anchor, head)));
      }
    }
    if (hasSelection) {
      wordEl.textContent = selectedWords + ' of ' + totalWords + (totalWords === 1 ? ' word' : ' words');
    } else {
      wordEl.textContent = totalWords + (totalWords === 1 ? ' word' : ' words');
    }
  }
};

TypstWYSIWYGEditor.prototype.insertTable = function(rows, cols) {
  var rCount = Math.max(1, parseInt(rows, 10) || 2);
  var cCount = Math.max(1, parseInt(cols, 10) || 2);
  var cells = [];
  for (var c = 1; c <= cCount; c++) {
    cells.push('[Header ' + c + ']');
  }
  for (var r = 2; r <= rCount; r++) {
    for (var cc = 1; cc <= cCount; cc++) {
      cells.push('[Cell ' + r + ',' + cc + ']');
    }
  }
  var snippet = '\n#table(columns: ' + cCount + ', ' + cells.join(', ') + ')\n';
  var cur = this.cursors[0] || { anchor: 0, head: 0 };
  var from = Math.min(cur.anchor, cur.head);
  var to = Math.max(cur.anchor, cur.head);
  var firstCellOffset = from + snippet.indexOf('[Header 1]') + 1;
  this.pushUndo();
  this.rawSource = this.rawSource.slice(0, from) + snippet + this.rawSource.slice(to);
  this.cursors = [{ anchor: firstCellOffset, head: firstCellOffset + 'Header 1'.length, preferredX: null }];
  this.render();
  showToast('Inserted ' + rCount + ' × ' + cCount + ' table');
};

TypstWYSIWYGEditor.prototype.downloadBlob = function(blob, filename) {
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function() { URL.revokeObjectURL(url); }, EditorConfig.overlays.urlRevokeDelayMs);
};

TypstWYSIWYGEditor.prototype.updateToolbarActiveStates = function() {
  var c = this.cursors[0] || { anchor: 0, head: 0 };
  var head = c.head;
  var lStart = this.rawSource.lastIndexOf('\n', Math.max(0, head - 1)) + 1;
  var lEnd = this.rawSource.indexOf('\n', head);
  if (lEnd === -1) lEnd = this.rawSource.length;
  var lineStr = this.rawSource.slice(lStart, lEnd);

  var scope = (this.lastCompile && this.lastCompile.scope) || null;
  var parRules = (scope && scope.setRules && scope.setRules.par) || {};
  var isJustify = Boolean(parRules.justify && (parRules.justify.value === true || parRules.justify.value === 'true'));
  var isDoubleSpace = Boolean(scope && scope.vars && scope.vars['double-space'] && scope.vars['double-space'].value === true);

  var isH1 = /^\s*=\s+/.test(lineStr);
  var isH2 = /^\s*==\s+/.test(lineStr);
  var isH3 = /^\s*===\s+/.test(lineStr);
  var isH4 = /^\s*====\s+/.test(lineStr);
  var isH5 = /^\s*=====\s+/.test(lineStr);
  var isH6 = /^\s*======\s+/.test(lineStr);
  var isAnyHeading = isH1 || isH2 || isH3 || isH4 || isH5 || isH6;

  var blockSel = document.getElementById('blockStyleSelect');
  if (blockSel) {
    blockSel.value = isH1 ? 'heading1' : (isH2 ? 'heading' : (isH3 ? 'heading3' : 'normal-text'));
  }

  var isCenter = Boolean(this.isCursorInsideAlign('center', head));
  var isRight = Boolean(this.isCursorInsideAlign('right', head));

  var activeMap = {
    'bullet-list': /^\s*-\s+/.test(lineStr),
    'enum-list': /^\s*\+\s+/.test(lineStr),
    'normal-text': !isAnyHeading,
    'heading1': isH1,
    'heading': isH2,
    'heading3': isH3,
    'justify': isJustify,
    'double-space': isDoubleSpace,
    'bold': this.isCursorInsideDelim('*', head),
    'italic': this.isCursorInsideDelim('_', head),
    'code': this.isCursorInsideDelim('`', head),
    'underline': this.isCursorInsideFuncCall('underline', head),
    'strike': this.isCursorInsideFuncCall('strike', head),
    'highlight': this.isCursorInsideFuncCall('highlight', head),
    'highlight-color': this.isCursorInsideFuncCall('highlight', head),
    'superscript': this.isCursorInsideFuncCall('super', head),
    'subscript': this.isCursorInsideFuncCall('sub', head),
    'smallcaps': this.isCursorInsideFuncCall('smallcaps', head),
    'align-left': !isCenter && !isRight && !isJustify,
    'center': isCenter,
    'align-right': isRight,
    'mode-wysiwyg': this.viewMode === 'wysiwyg',
    'mode-source': this.viewMode === 'source',
    'mode-svg': this.viewMode === 'svg',
  };

  var actionBtns = document.querySelectorAll('[data-action]');
  for (var i = 0; i < actionBtns.length; i++) {
    var btn = actionBtns[i];
    var act = btn.getAttribute('data-action');
    if (Object.prototype.hasOwnProperty.call(activeMap, act)) {
      btn.classList.toggle('active', Boolean(activeMap[act]));
    }
  }
};

TypstWYSIWYGEditor.prototype.isCursorInsideDelim = function(delim, offset) {
  var lStart = this.rawSource.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
  var lEnd = this.rawSource.indexOf('\n', offset);
  if (lEnd === -1) lEnd = this.rawSource.length;
  var i = lStart;
  while (i < lEnd) {
    if (this.rawSource[i] === delim) {
      var close = this.rawSource.indexOf(delim, i + 1);
      if (close !== -1 && close < lEnd) {
        if (offset > i && offset <= close) return { open: i, close: close };
        i = close + 1;
        continue;
      }
    }
    i++;
  }
  return null;
};

TypstWYSIWYGEditor.prototype.isCursorInsideFuncCall = function(fnName, offset) {
  var prefix = '#' + fnName + '[';
  var searchFrom = Math.max(0, offset - 300);
  var idx = this.rawSource.lastIndexOf(prefix, offset);
  if (idx !== -1 && idx >= searchFrom) {
    var openBrk = idx + prefix.length - 1;
    var closeBrk = this.rawSource.indexOf(']', openBrk + 1);
    if (closeBrk !== -1 && offset >= idx && offset <= closeBrk + 1) {
      return { start: idx, bodyStart: openBrk + 1, bodyEnd: closeBrk, end: closeBrk + 1 };
    }
  }
  return null;
};

TypstWYSIWYGEditor.prototype.isCursorInsideAlign = function(alignVal, offset) {
  var re = new RegExp('#align\\(\\s*' + alignVal + '\\s*\\)\\[', 'g');
  var m;
  while ((m = re.exec(this.rawSource)) !== null) {
    var openBrk = m.index + m[0].length - 1;
    var closeBrk = this.rawSource.indexOf(']', openBrk + 1);
    if (closeBrk !== -1 && offset >= m.index && offset <= closeBrk + 1) {
      return { start: m.index, bodyStart: openBrk + 1, bodyEnd: closeBrk, end: closeBrk + 1 };
    }
  }
  return null;
};

TypstWYSIWYGEditor.prototype.toggleLinePrefix = function(targetPrefix, alternatePrefixes) {
  var c = this.cursors[0];
  var from = Math.min(c.anchor, c.head);
  var to = Math.max(c.anchor, c.head);
  var startLine = this.rawSource.lastIndexOf('\n', Math.max(0, from - 1)) + 1;
  var endLine = this.rawSource.indexOf('\n', to);
  if (endLine === -1) endLine = this.rawSource.length;

  var blockSlice = this.rawSource.slice(startLine, endLine);
  var lines = blockSlice.split('\n');
  var allHaveTarget = true;
  for (var i = 0; i < lines.length; i++) {
    var trimmed = lines[i].replace(/^\s*/, '');
    if (trimmed.length > 0 && trimmed.indexOf(targetPrefix) !== 0) {
      allHaveTarget = false;
      break;
    }
  }

  var newLines = [];
  for (var j = 0; j < lines.length; j++) {
    var ln = lines[j];
    var indentMatch = ln.match(/^(\s*)/);
    var indent = indentMatch ? indentMatch[1] : '';
    var rest = ln.slice(indent.length);
    if (allHaveTarget) {
      if (rest.indexOf(targetPrefix) === 0) {
        rest = rest.slice(targetPrefix.length);
      }
      newLines.push(indent + rest);
    } else {
      for (var a = 0; a < alternatePrefixes.length; a++) {
        if (rest.indexOf(alternatePrefixes[a]) === 0) {
          rest = rest.slice(alternatePrefixes[a].length);
          break;
        }
      }
      newLines.push(indent + targetPrefix + rest);
    }
  }

  var replacement = newLines.join('\n');
  var delta = replacement.length - blockSlice.length;
  this.pushUndo();
  this.rawSource = this.rawSource.slice(0, startLine) + replacement + this.rawSource.slice(endLine);
  var newHead = Math.max(startLine, to + delta);
  var newAnchor = from === to ? newHead : Math.max(startLine, from + (lines.length === 1 ? delta : 0));
  this.cursors = [{ anchor: newAnchor, head: newHead, preferredX: null }];
  this.render();
};
TypstWYSIWYGEditor.prototype.applyHeadingLevel = function(level) {
  var lvl = Math.max(0, Math.min(6, parseInt(level, 10) || 0));
  if (lvl === 0) {
    this.toggleLinePrefix('', EditorConfig.formatting.headingPrefixes.concat(EditorConfig.formatting.listPrefixes));
  } else {
    this.toggleLinePrefix('='.repeat(lvl) + ' ', EditorConfig.formatting.headingPrefixes);
  }
  if (this.viewMode === 'source' && this._sourceCm) {
    var cur = this.cursors[0] || { anchor: 0, head: 0 };
    this._sourceCm.setValue(this.rawSource, cur.anchor, cur.head);
  } else if (this._activeInlineCm) {
    var blkStart = this._activeInlineCm.start;
    var blkEnd = this._activeInlineCm.end;
    var curIn = this.cursors[0] || { anchor: blkStart, head: blkStart };
    this._activeInlineCm.instance.setValue(
      this.rawSource.slice(blkStart, blkEnd),
      Math.max(0, curIn.anchor - blkStart),
      Math.max(0, curIn.head - blkStart)
    );
  }
};

TypstWYSIWYGEditor.prototype._applyLeadingSpacing = function(emVal) {
  this.pushUndo();
  if (/#set\s+par\([^)]*leading\s*:/.test(this.rawSource)) {
    this.rawSource = this.rawSource.replace(/(#set\s+par\([^)]*leading\s*:\s*)[^,)]+/, '$1' + emVal);
  } else if (/#set\s+par\(/.test(this.rawSource)) {
    this.rawSource = this.rawSource.replace(/#set\s+par\(/, '#set par(leading: ' + emVal + ', ');
  } else {
    this.rawSource = '#set par(leading: ' + emVal + ')\n' + this.rawSource;
  }
  this.render();
};

TypstWYSIWYGEditor.prototype._toggleSimpleInlineFunc = function(fnName, defaultText) {
  var c = this.cursors[0];
  var from = Math.min(c.anchor, c.head);
  var to = Math.max(c.anchor, c.head);
  var selText = this.rawSource.slice(from, to);
  var existing = this.isCursorInsideFuncCall(fnName, from);
  this.pushUndo();
  if (existing) {
    var body = this.rawSource.slice(existing.bodyStart, existing.bodyEnd);
    this.rawSource = this.rawSource.slice(0, existing.start) + body + this.rawSource.slice(existing.end);
    this.cursors = [{ anchor: existing.start, head: existing.start + body.length, preferredX: null }];
  } else {
    var text = selText || defaultText;
    var prefix = '#' + fnName + '[';
    this.rawSource = this.rawSource.slice(0, from) + prefix + text + ']' + this.rawSource.slice(to);
    this.cursors = [{ anchor: from + prefix.length, head: from + prefix.length + text.length, preferredX: null }];
  }
  this.render();
};

TypstWYSIWYGEditor.prototype.executeAction = async function(action, extraVal) {
  var self = this;
  var c = this.cursors[0];
  var from = Math.min(c.anchor, c.head);
  var to = Math.max(c.anchor, c.head);
  var selText = this.rawSource.slice(from, to);
  var exportBase = EditorConfig.files.defaultExportBasename;

  if (action === 'undo') {
    if (this.undoStack.length === 0) return;
    this.redoStack.push({
      source: this.rawSource,
      cursors: JSON.parse(JSON.stringify(this.cursors))
    });
    var prev = this.undoStack.pop();
    this.rawSource = prev.source;
    this.cursors = prev.cursors;
    this.render();
    return;
  }

  if (action === 'redo') {
    if (this.redoStack.length === 0) return;
    this.undoStack.push({
      source: this.rawSource,
      cursors: JSON.parse(JSON.stringify(this.cursors))
    });
    var next = this.redoStack.pop();
    this.rawSource = next.source;
    this.cursors = next.cursors;
    this.render();
    return;
  }

  if (action === 'select-all') {
    var eqBounds = this.cursorEngine.getEquationBoundsAt(this.rawSource, c.head);
    if (eqBounds && !(from === eqBounds.innerStart && to === eqBounds.innerEnd)) {
      this.cursors = [{ anchor: eqBounds.innerStart, head: eqBounds.innerEnd, preferredX: null }];
      this.render(true);
      showToast('Selected equation contents');
      return;
    }
    this.cursors = [{ anchor: 0, head: this.rawSource.length, preferredX: null }];
    this.render(true);
    return;
  }

  if (action === 'trigger-lsp') {
    if (this.viewMode === 'source' && this._sourceCm) {
      this._sourceCm.triggerCompletion();
      return;
    }
    if (this._activeInlineCm) {
      this._activeInlineCm.instance.triggerCompletion();
      return;
    }
    TypstCompletionEngine.triggerManualCompletion(this.rawSource, c.head, TypstVFS.activeFile);
    this.updateLspPopup(true);
    return;
  }

  if (action === 'toggle-sidebar') {
    this.toggleSidebar();
    return;
  }

  if (action === 'show-errors') {
    this.openSidebarTab('errors');
    return;
  }

  if (action === 'mode-wysiwyg') {
    this.setViewMode('wysiwyg');
    return;
  }
  if (action === 'mode-source') {
    this.setViewMode('source');
    return;
  }
  if (action === 'mode-svg' || action === 'toggle-svg-view') {
    this.setViewMode(action === 'toggle-svg-view' && this.viewMode === 'svg' ? 'wysiwyg' : 'svg');
    return;
  }

  if (action === 'zoom-in' || action === 'zoom-out' || action === 'zoom-fit' || action === 'zoom-100') {
    if (action === 'zoom-fit') {
      this.zoomFactor = null;
    } else if (action === 'zoom-100') {
      this.zoomFactor = 1.0;
    } else {
      var curScale = this.cursorEngine.scale || 1;
      var delta = action === 'zoom-in' ? EditorConfig.page.zoomStep : -EditorConfig.page.zoomStep;
      this.zoomFactor = Math.max(
        EditorConfig.page.zoomMin,
        Math.min(EditorConfig.page.zoomMax, +(curScale + delta).toFixed(2))
      );
    }
    this.updateResponsiveScale();
    return;
  }

  if (action === 'find-replace') {
    if (this.viewMode !== 'source') {
      this.setViewMode('source');
    }
    if (this._sourceCm) {
      this._sourceCm.openFind();
    }
    return;
  }

  if (action === 'page-a4' || action === 'page-letter' || action === 'page-a5') {
    var paperName = action === 'page-a4' ? '"a4"' : (action === 'page-letter' ? '"us-letter"' : '"a5"');
    this.pushUndo();
    if (/#set\s+page\([^)]*paper\s*:\s*"[^"]+"/.test(this.rawSource)) {
      this.rawSource = this.rawSource.replace(/(#set\s+page\([^)]*paper\s*:\s*)"[^"]+"/, '$1' + paperName);
    } else if (/#set\s+page\(/.test(this.rawSource)) {
      this.rawSource = this.rawSource.replace(/#set\s+page\(/, '#set page(paper: ' + paperName + ', ');
    } else {
      this.rawSource = '#set page(paper: ' + paperName + ')\n' + this.rawSource;
    }
    this.render();
    showToast('Paper: ' + paperName.replace(/"/g, '').toUpperCase());
    return;
  }

  if (action === 'page-margins-normal' || action === 'page-margins-narrow' || action === 'page-margins-wide') {
    var marginVal = action === 'page-margins-narrow' ? '0.5in' : (action === 'page-margins-wide' ? '1.25in' : '1in');
    this.pushUndo();
    if (/#set\s+page\([^)]*margin\s*:/.test(this.rawSource)) {
      this.rawSource = this.rawSource.replace(/(#set\s+page\([^)]*margin\s*:\s*)[^,)]+/, '$1' + marginVal);
    } else if (/#set\s+page\(/.test(this.rawSource)) {
      this.rawSource = this.rawSource.replace(/#set\s+page\(/, '#set page(margin: ' + marginVal + ', ');
    } else {
      this.rawSource = '#set page(margin: ' + marginVal + ')\n' + this.rawSource;
    }
    this.render();
    showToast('Margins: ' + marginVal);
    return;
  }

  if (action === 'set-font-size' && extraVal) {
    this.pushUndo();
    var textWrap = '#text(size: ' + extraVal + ')[' + (selText || 'text') + ']';
    this.rawSource = this.rawSource.slice(0, from) + textWrap + this.rawSource.slice(to);
    var fsStart = from + ('#text(size: ' + extraVal + ')[').length;
    this.cursors = [{ anchor: fsStart, head: fsStart + (selText || 'text').length, preferredX: null }];
    this.render();
    return;
  }

  if (action === 'text-color' || action === 'highlight-color') {
    var colorPicker = document.getElementById('colorPickerInput');
    if (colorPicker) {
      colorPicker.value = action === 'text-color' ? '#1d4ed8' : '#fef08a';
      colorPicker.onchange = function() {
        var hex = colorPicker.value;
        var fn = action === 'text-color' ? 'text' : 'highlight';
        var inner = selText || 'text';
        var snippet = '#' + fn + '(fill: rgb("' + hex + '"))[' + inner + ']';
        self.pushUndo();
        self.rawSource = self.rawSource.slice(0, from) + snippet + self.rawSource.slice(to);
        var sOff = from + snippet.indexOf('[') + 1;
        self.cursors = [{ anchor: sOff, head: sOff + inner.length, preferredX: null }];
        self.render();
      };
      colorPicker.click();
    }
    return;
  }

  if (action === 'bold' || action === 'italic' || action === 'code') {
    var delim = action === 'bold' ? '*' : (action === 'italic' ? '_' : '`');
    var existingDelim = this.isCursorInsideDelim(delim, from);
    if (existingDelim) {
      this.pushUndo();
      var innerTxt = this.rawSource.slice(existingDelim.open + 1, existingDelim.close);
      this.rawSource = this.rawSource.slice(0, existingDelim.open) + innerTxt + this.rawSource.slice(existingDelim.close + 1);
      var newPos = Math.max(existingDelim.open, from - 1);
      this.cursors = [{ anchor: newPos, head: newPos, preferredX: null }];
      this.render();
      return;
    }
    if (from === to) {
      this.pushUndo();
      var wBounds = this.getWordBoundsAt(from);
      if (wBounds.end > wBounds.start) {
        var wText = this.rawSource.slice(wBounds.start, wBounds.end);
        this.rawSource = this.rawSource.slice(0, wBounds.start) + delim + wText + delim + this.rawSource.slice(wBounds.end);
        this.cursors = [{ anchor: from + 1, head: from + 1, preferredX: null }];
      } else {
        this.rawSource = this.rawSource.slice(0, from) + delim + delim + this.rawSource.slice(from);
        this.cursors = [{ anchor: from + 1, head: from + 1, preferredX: null }];
      }
      this.render();
      return;
    }
    this.insertTextAtCursors(delim);
    return;
  }

  if (action === 'underline') {
    this._toggleSimpleInlineFunc('underline', EditorDefaults.snippets.underline);
    return;
  }
  if (action === 'strike') {
    this._toggleSimpleInlineFunc('strike', EditorDefaults.snippets.strike);
    return;
  }
  if (action === 'highlight') {
    this._toggleSimpleInlineFunc('highlight', EditorDefaults.snippets.highlight);
    return;
  }
  if (action === 'superscript') {
    this._toggleSimpleInlineFunc('super', EditorDefaults.snippets.superscript);
    return;
  }
  if (action === 'subscript') {
    this._toggleSimpleInlineFunc('sub', EditorDefaults.snippets.subscript);
    return;
  }
  if (action === 'smallcaps') {
    this._toggleSimpleInlineFunc('smallcaps', EditorDefaults.snippets.smallcaps);
    return;
  }
  if (action === 'footnote') {
    this._toggleSimpleInlineFunc('footnote', EditorDefaults.snippets.footnote);
    return;
  }
  if (action === 'link') {
    this.pushUndo();
    var linkCode = '#link("https://")[' + (selText || 'link text') + ']';
    this.rawSource = this.rawSource.slice(0, from) + linkCode + this.rawSource.slice(to);
    this.cursors = [{ anchor: from + 15, head: from + 15, preferredX: null }];
    this.render();
    return;
  }
  if (action === 'clear-formatting') {
    var curEq = this.cursorEngine.getEquationBoundsAt(this.rawSource, from);
    if (curEq && from >= curEq.outerStart && to <= curEq.outerEnd) {
      showToast('Equations are preserved by Clear Formatting');
      return;
    }
    if (from === to) {
      this.toggleLinePrefix('', EditorConfig.formatting.headingPrefixes.concat(EditorConfig.formatting.listPrefixes));
      return;
    }
    this.pushUndo();
    var stripPlainFormatting = function(txt) {
      return txt
        .replace(/^(\s*)(?:={1,6}\s+|[-+]\s+)/gm, '$1')
        .replace(/#(?:underline|strike|highlight|super|sub|smallcaps|text)(?:\([^)]*\))?\[([^\]]*)\]/g, '$1')
        .replace(/[*_`]/g, '');
    };
    var preserved = [];
    var segRe = /(```[\s\S]*?```|\$[^$]*\$)/g;
    var lastSeg = 0;
    var sm;
    while ((sm = segRe.exec(selText)) !== null) {
      if (sm.index > lastSeg) {
        preserved.push(stripPlainFormatting(selText.slice(lastSeg, sm.index)));
      }
      preserved.push(sm[0]);
      lastSeg = sm.index + sm[0].length;
    }
    if (lastSeg < selText.length) {
      preserved.push(stripPlainFormatting(selText.slice(lastSeg)));
    }
    var stripped = preserved.join('');
    this.rawSource = this.rawSource.slice(0, from) + stripped + this.rawSource.slice(to);
    this.cursors = [{ anchor: from, head: from + stripped.length, preferredX: null }];
    this.render();
    return;
  }

  if (action === 'math') {
    this.pushUndo();
    var mDefault = EditorDefaults.snippets.inlineMath;
    var mWrap = '$' + (selText || mDefault) + '$';
    this.rawSource = this.rawSource.slice(0, from) + mWrap + this.rawSource.slice(to);
    this.cursors = [{ anchor: from + 1, head: from + 1 + (selText || mDefault).length, preferredX: null }];
    this.render();
    return;
  }
  if (action === 'block-math') {
    this.pushUndo();
    var bmDefault = EditorDefaults.snippets.blockMath;
    var bmWrap = '\n$ ' + (selText || bmDefault) + ' $\n';
    this.rawSource = this.rawSource.slice(0, from) + bmWrap + this.rawSource.slice(to);
    this.cursors = [{ anchor: from + 3, head: from + 3 + (selText || bmDefault).length, preferredX: null }];
    this.render();
    return;
  }
  if (action === 'normal-text') {
    this.applyHeadingLevel(0);
    return;
  }
  if (action === 'heading1' || action === 'heading' || action === 'heading3' || action === 'heading4' || action === 'heading5' || action === 'heading6') {
    var lvlMap = { heading1: 1, heading: 2, heading3: 3, heading4: 4, heading5: 5, heading6: 6 };
    this.applyHeadingLevel(lvlMap[action]);
    return;
  }
  if (action === 'bullet-list') {
    this.toggleLinePrefix('- ', EditorConfig.formatting.listPrefixes);
    return;
  }
  if (action === 'enum-list') {
    this.toggleLinePrefix('+ ', EditorConfig.formatting.listPrefixes);
    return;
  }
  if (action === 'indent' || action === 'outdent') {
    var ls = this.rawSource.lastIndexOf('\n', Math.max(0, from - 1)) + 1;
    var le = this.rawSource.indexOf('\n', to);
    if (le === -1) le = this.rawSource.length;
    var seg = this.rawSource.slice(ls, le);
    var updated = action === 'indent'
      ? seg.replace(/^/gm, '  ')
      : seg.replace(/^  /gm, '');
    this.pushUndo();
    this.rawSource = this.rawSource.slice(0, ls) + updated + this.rawSource.slice(le);
    this.cursors = [{ anchor: ls, head: ls + updated.length, preferredX: null }];
    this.render();
    return;
  }
  if (action === 'justify') {
    this.pushUndo();
    if (/#set\s+par\([^)]*justify\s*:\s*true/.test(this.rawSource)) {
      this.rawSource = this.rawSource.replace(/(#set\s+par\([^)]*justify\s*:\s*)true/, '$1false');
    } else if (/#set\s+par\([^)]*justify\s*:\s*false/.test(this.rawSource)) {
      this.rawSource = this.rawSource.replace(/(#set\s+par\([^)]*justify\s*:\s*)false/, '$1true');
    } else if (/#set\s+par\(/.test(this.rawSource)) {
      this.rawSource = this.rawSource.replace(/#set\s+par\(/, '#set par(justify: true, ');
    } else {
      this.rawSource = '#set par(justify: true)\n' + this.rawSource;
    }
    this.render();
    return;
  }
  if (action === 'spacing-single') {
    this._applyLeadingSpacing('0.65em');
    return;
  }
  if (action === 'spacing-115') {
    this._applyLeadingSpacing('0.8em');
    return;
  }
  if (action === 'spacing-15') {
    this._applyLeadingSpacing('1.05em');
    return;
  }
  if (action === 'double-space') {
    this.pushUndo();
    if (/#let\s+double-space\s*=\s*false/.test(this.rawSource)) {
      this.rawSource = this.rawSource.replace(/(#let\s+double-space\s*=\s*)false/, '$1true');
    } else if (/#let\s+double-space\s*=\s*true/.test(this.rawSource)) {
      this.rawSource = this.rawSource.replace(/(#let\s+double-space\s*=\s*)true/, '$1false');
    } else {
      this._applyLeadingSpacing('1.35em');
      return;
    }
    this.render();
    return;
  }
  if (action === 'center' || action === 'align-right' || action === 'align-left') {
    var alignMode = action === 'center' ? 'center' : (action === 'align-right' ? 'right' : 'left');
    var curAlign = this.isCursorInsideAlign(alignMode, from);
    this.pushUndo();
    if (curAlign || action === 'align-left') {
      var anyAlign = curAlign || this.isCursorInsideAlign('center', from) || this.isCursorInsideAlign('right', from);
      if (anyAlign) {
        var innerAlign = this.rawSource.slice(anyAlign.bodyStart, anyAlign.bodyEnd).trim();
        this.rawSource = this.rawSource.slice(0, anyAlign.start) + innerAlign + this.rawSource.slice(anyAlign.end);
        this.cursors = [{ anchor: anyAlign.start, head: anyAlign.start + innerAlign.length, preferredX: null }];
      }
      this.render();
      return;
    }
    var cDef = EditorDefaults.snippets.centerBlock;
    var cBlock = '#align(' + alignMode + ')[\n  ' + (selText || cDef) + '\n]';
    var bodyOffset = from + 11 + alignMode.length;
    this.rawSource = this.rawSource.slice(0, from) + cBlock + this.rawSource.slice(to);
    this.cursors = [{ anchor: bodyOffset, head: bodyOffset + (selText || cDef).length, preferredX: null }];
    this.render();
    return;
  }
  if (action === 'rect') {
    var rExisting = this.isCursorInsideFuncCall('rect', from);
    this.pushUndo();
    if (rExisting) {
      var rInner = this.rawSource.slice(rExisting.bodyStart, rExisting.bodyEnd).trim();
      this.rawSource = this.rawSource.slice(0, rExisting.start) + rInner + this.rawSource.slice(rExisting.end);
      this.cursors = [{ anchor: rExisting.start, head: rExisting.start + rInner.length, preferredX: null }];
    } else {
      var rDef = EditorDefaults.snippets.rectBlock;
      var rBlock = '#rect(inset: 10pt, radius: 4pt)[\n  ' + (selText || rDef) + '\n]';
      this.rawSource = this.rawSource.slice(0, from) + rBlock + this.rawSource.slice(to);
      this.cursors = [{ anchor: from + 35, head: from + 35 + (selText || rDef).length, preferredX: null }];
    }
    this.render();
    return;
  }
  if (action === 'quote') {
    this.pushUndo();
    var qDef = selText || EditorDefaults.snippets.quoteBlock;
    var qBlock = '#quote(block: true)[\n  ' + qDef + '\n]';
    this.rawSource = this.rawSource.slice(0, from) + qBlock + this.rawSource.slice(to);
    this.cursors = [{ anchor: from + 23, head: from + 23 + qDef.length, preferredX: null }];
    this.render();
    return;
  }
  if (action === 'columns') {
    this.pushUndo();
    var colDef = selText || EditorDefaults.snippets.columnsBlock;
    var colBlock = '#columns(2)[\n  ' + colDef + '\n]';
    this.rawSource = this.rawSource.slice(0, from) + colBlock + this.rawSource.slice(to);
    this.cursors = [{ anchor: from + 15, head: from + 15 + colDef.length, preferredX: null }];
    this.render();
    return;
  }
  if (action === 'figure') {
    this.insertTextAtCursors(EditorDefaults.snippets.figureBlock);
    return;
  }
  if (action === 'outline') {
    this.insertTextAtCursors(EditorDefaults.snippets.outline);
    return;
  }
  if (action === 'label-ref') {
    this.pushUndo();
    var lblName = selText ? selText.replace(/\s+/g, '-').toLowerCase() : 'sec-label';
    this.rawSource = this.rawSource.slice(0, from) + '<' + lblName + '>' + this.rawSource.slice(to);
    this.cursors = [{ anchor: from + 1, head: from + 1 + lblName.length, preferredX: null }];
    this.render();
    return;
  }
  if (action === 'codeblock') {
    this.pushUndo();
    var cbSnippet = selText ? ('\n```typ\n' + selText + '\n```\n') : EditorDefaults.snippets.codeblock;
    this.rawSource = this.rawSource.slice(0, from) + cbSnippet + this.rawSource.slice(to);
    this.cursors = [{ anchor: from + 8, head: from + 8 + (selText || '// code').length, preferredX: null }];
    this.render();
    return;
  }
  if (action === 'line') {
    this.insertTextAtCursors(EditorDefaults.snippets.line);
    return;
  }
  if (action === 'table') {
    this.insertTable(2, 3);
    return;
  }
  if (action === 'pagebreak') {
    this.insertTextAtCursors(EditorDefaults.snippets.pagebreak);
    return;
  }
  if (action === 'new-file') {
    this.promptNewFileModal();
    return;
  }
  if (action === 'open-file') {
    document.getElementById('btnSideUploadFile').click();
    this.openSidebarTab('files');
    return;
  }
  if (action === 'upload-image') {
    var fInput = document.getElementById('fileUploadInput');
    fInput.onchange = function() {
      if (fInput.files && fInput.files[0]) {
        self.promptImagePasteUpload(fInput.files[0]);
      }
    };
    fInput.click();
    return;
  }
  if (action === 'open-folder') {
    TypstVFS.openNativeDirectory(function(loadedFile) {
      self.switchToFile(loadedFile);
      self.openSidebarTab('files');
      TypstCompletionEngine.syncAllWorkspaceFiles().catch(function(syncErr) {
        console.warn('Tinymist workspace sync failed:', syncErr);
      });
    });
    return;
  }
  if (action === 'save-typ') {
    this.syncToVFS();
    var wroteNative = await TypstVFS.saveToNativeHandle(TypstVFS.activeFile, this.rawSource);
    if (wroteNative) {
      showToast('Saved ' + TypstVFS.activeFile);
    } else {
      var typBlob = new Blob([this.rawSource], { type: 'text/plain;charset=utf-8' });
      this.downloadBlob(typBlob, TypstVFS.activeFile || EditorConfig.files.defaultMain);
      showToast('Downloaded ' + (TypstVFS.activeFile || EditorConfig.files.defaultMain));
    }
    return;
  }
  if (action === 'save-pdf-tab') {
    try {
      showToast('Compiling PDF…');
      var pdfBytes = await TypstWasmBridge.compilePdf(this.rawSource);
      var pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });
      var pdfUrl = URL.createObjectURL(pdfBlob);
      window.open(pdfUrl, '_blank');
    } catch (err) {
      showToast('PDF compile error: ' + (err.message || err));
    }
    return;
  }

  if (action === 'export-svg') {
    if (!TypstWasmBridge.fullSvg) {
      showToast('Preparing SVG…');
      return;
    }
    this.downloadBlob(new Blob([TypstWasmBridge.fullSvg], { type: 'image/svg+xml;charset=utf-8' }), exportBase + '.svg');
    return;
  }

  if (action === 'export-png') {
    if (!TypstWasmBridge.fullSvg) {
      showToast('Preparing PNG…');
      return;
    }
    var svgData = TypstWasmBridge.fullSvg;
    var img = new Image();
    var svgBlob = new Blob([svgData], { type: 'image/svg+xml;charset=utf-8' });
    var svgUrl = URL.createObjectURL(svgBlob);
    img.onerror = function() {
      URL.revokeObjectURL(svgUrl);
      showToast('PNG export failed');
    };
    img.onload = function() {
      var scaleFactor = EditorConfig.page.pngExportScale;
      var w = img.naturalWidth || EditorConfig.page.widthPx;
      var h = img.naturalHeight || EditorConfig.page.heightPx;
      var canvas = document.createElement('canvas');
      canvas.width = Math.round(w * scaleFactor);
      canvas.height = Math.round(h * scaleFactor);
      var ctx = canvas.getContext('2d');
      ctx.scale(scaleFactor, scaleFactor);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(svgUrl);
      canvas.toBlob(function(pngBlob) {
        if (pngBlob) self.downloadBlob(pngBlob, exportBase + '.png');
      }, 'image/png');
    };
    img.src = svgUrl;
    return;
  }

  if (action === 'export-html') {
    var pages = TypstWasmBridge.getPageSvgs();
    if (pages.length === 0) {
      showToast('Preparing HTML…');
      return;
    }
    var pagesMarkup = pages
      .map(function(svg) { return '<div class="typst-svg-page">' + svg + '</div>'; })
      .join('\n');
    var compiledHtml =
      '<!doctype html><html><head><meta charset="utf-8"><title>' + escapeHtml(TypstVFS.activeFile) + '</title>' +
      '<style>body{margin:0;padding:24px;background:#f7f7f5;display:flex;flex-direction:column;align-items:center;gap:20px;}.typst-svg-page{background:#fff;box-shadow:0 2px 12px rgba(0,0,0,0.08);max-width:100%;}.typst-svg-page svg{display:block;max-width:100%;height:auto;}</style>' +
      '</head><body>' + pagesMarkup + '</body></html>';
    this.downloadBlob(new Blob([compiledHtml], { type: 'text/html;charset=utf-8' }), exportBase + '.html');
    return;
  }

  // Print the real compiled PDF (no SVG DOM printing)
  if (action === 'print') {
    try {
      showToast('Preparing PDF for print…');
      var printPdfBytes = await TypstWasmBridge.compilePdf(this.rawSource);
      var printBlob = new Blob([printPdfBytes], { type: 'application/pdf' });
      var printUrl = URL.createObjectURL(printBlob);

      var iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '1px';
      iframe.style.height = '1px';
      iframe.style.opacity = '0';
      iframe.style.border = '0';
      iframe.src = printUrl;
      iframe.onload = function() {
        setTimeout(function() {
          try {
            iframe.contentWindow.focus();
            iframe.contentWindow.print();
          } catch (_) {
            window.open(printUrl, '_blank');
          }
          setTimeout(function() {
            if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
            URL.revokeObjectURL(printUrl);
          }, EditorConfig.overlays.urlRevokeDelayMs * 10);
        }, 120);
      };
      document.body.appendChild(iframe);
    } catch (printErr) {
      console.error('PDF print error:', printErr);
      showToast('Print error: ' + (printErr.message || printErr));
    }
    return;
  }

  if (action === 'debug') {
    var dbg = document.getElementById('debugDrawer');
    dbg.classList.toggle('open');
    this.updateResponsiveScale();
    this.updateDebugInspector();
  }
};

TypstWYSIWYGEditor.prototype.updateDebugInspector = function() {
  if (!this.lastCompile) return;

  var dbgDrawer = document.getElementById('debugDrawer');
  if (!dbgDrawer || !dbgDrawer.classList.contains('open')) return;

  var c = this.cursors[0] || { anchor: 0, head: 0 };
  var vPos = this.cursorEngine.sourceToVisualPosition(c.head);
  document.getElementById('dbgCaret').textContent =
    c.anchor === c.head ? String(c.head) : (c.anchor + '→' + c.head);
  document.getElementById('dbgVLine').textContent =
    (vPos.vlineIndex + 1) + ' / ' + this.cursorEngine.visualLines.length;
  document.getElementById('dbgTime').textContent =
    this.lastCompile.elapsedMs + ' / ' + TypstWasmBridge.lastCompileMs + 'ms';

  document.getElementById('dbgPane-inter').textContent = this.lastCompile.intermediateTypst;

  var diagPane = document.getElementById('dbgPane-diagnostics');
  if (diagPane) {
    var diags = TypstWasmBridge.getAllDiagnostics();
    var lspErr = TypstCompletionEngine.getLastError();
    var lspStatusLine = TypstCompletionEngine.isReady()
      ? '<div style="color:#38bdf8;margin-top:4px;">Tinymist LSP: connected</div>'
      : (lspErr
        ? '<div class="diag-card"><div style="font-weight:600;color:#fca5a5;">TINYMIST LSP ERROR</div><div>' + escapeHtml(lspErr) + '</div></div>'
        : '<div style="color:#94a3b8;margin-top:4px;">Tinymist LSP: loading worker…</div>');

    if (diags.length === 0) {
      diagPane.innerHTML =
        '<div style="color:#10b981;font-weight:600;">✓ 0 Diagnostics</div>' +
        '<div style="color:#94a3b8;margin-top:6px;">Compiled ' + TypstWasmBridge.pageCount + ' page(s) in ' + TypstWasmBridge.lastCompileMs + ' ms.</div>' +
        lspStatusLine;
    } else {
      diagPane.innerHTML =
        diags.map(function(d) {
          return (
            '<div class="diag-card ' + escapeHtml(d.severity) + '">' +
              '<div style="font-weight:600;color:#fca5a5;margin-bottom:4px;">' + escapeHtml((d.source ? d.source + ' · ' : '') + d.severity.toUpperCase()) + '</div>' +
              '<div>' + escapeHtml(d.message) + '</div>' +
            '</div>'
          );
        }).join('') + lspStatusLine;
    }
  }

  document.getElementById('dbgPane-heals').textContent = JSON.stringify({
    heals: this.lastCompile.heals,
    vars: Object.keys(this.lastCompile.scope.vars),
    fns: this.lastCompile.scope.fns
  }, null, 2);

  document.getElementById('dbgPane-segments').textContent =
    'AST Top Nodes: ' + this.lastCompile.astNodes.length +
    '\nSegments Indexed: ' + this.cursorEngine.segments.length +
    '\nVisual Lines: ' + this.cursorEngine.visualLines.length +
    '\nWASM Snippet Cache: ' + Object.keys(TypstWasmBridge.snippetSvgCache).length + ' items';
};
```

```src/editor.js
import { EditorConfig, escapeHtml } from './config.js';
import { TypstBidirectionalCursor } from './cursor.js';
import { TypstBidirectionalTranspiler } from './transpiler.js';
import { TypstSyntaxHighlighter } from './highlight.js';
import { TypstCompletionEngine } from './completion.js';
import { TypstVFS } from './vfs.js';
import { TypstWasmBridge } from './wasm-bridge.js';
import { createTypstCodeEditor } from './code-editor.js';

function TypstWYSIWYGEditor(opts) {
  this.workspaceEl = opts.workspaceEl;
  this.scaleStageEl = opts.scaleStageEl;
  this.pageEl = opts.pageEl;
  this.contentEl = opts.contentEl;
  this.selectionLayerEl = opts.selectionLayerEl;
  this.caretLayerEl = opts.caretLayerEl;
  this.hiddenInput = opts.hiddenInput;
  this.sourceModeContainer = opts.sourceModeContainer;

  this.rawSource = TypstVFS.getFile(TypstVFS.activeFile).content;
  this.cursors = [{ anchor: 0, head: 0, preferredX: null }];
  this.undoStack = [];
  this.redoStack = [];

  this.cursorEngine = new TypstBidirectionalCursor(
    this.pageEl,
    this.contentEl,
    this.selectionLayerEl,
    this.caretLayerEl
  );

  this.lastCompile = null;
  this._renderedBlocks = [];
  this._lastSvgPageSvgs = [];
  this._activeInlineCm = null;
  this._sourceCm = null;
  this._justTyped = false;

  this.hoveredOwnerId = null;
  this.ownerSeq = 0;

  this.viewMode = 'wysiwyg';
  this.svgViewMode = false;
  this.zoomFactor = null;
  this.selectedThumbPages = new Set();
  this.lastSelectedThumbPage = null;

  this.isMouseSelecting = false;
  this.mouseDownClientX = 0;
  this.mouseDownClientY = 0;
  this.hasExceededDragThreshold = false;
  this.activeScrub = null;
  this.lspItems = [];
  this.lspActiveIndex = 0;

  this.tableRegistry = [];
  this.selectedTableCells = null;
  this.isTableCellDragging = null;
  this.contextTableTarget = { tableIdx: 0, rowIdx: 0, colIdx: 0 };
  this.pageStartOffsets = [0];

  this.pendingImageDataUrl = null;
}

TypstWYSIWYGEditor.prototype.hasActiveRangeSelection = function() {
  for (var i = 0; i < this.cursors.length; i++) {
    if (this.cursors[i].anchor !== this.cursors[i].head) return true;
  }
  return false;
};

TypstWYSIWYGEditor.prototype.isRangeFocused = function(start, end, inclusiveEnd) {
  if (this.hasActiveRangeSelection()) return false;
  for (var i = 0; i < this.cursors.length; i++) {
    var h = this.cursors[i].head;
    if (inclusiveEnd ? (h >= start && h <= end) : (h >= start && h < end)) {
      return true;
    }
  }
  return false;
};

TypstWYSIWYGEditor.prototype.isCodeBlockFocused = function(start, end) {
  for (var i = 0; i < this.cursors.length; i++) {
    var c = this.cursors[i];
    var minC = Math.min(c.anchor, c.head);
    var maxC = Math.max(c.anchor, c.head);
    if (c.anchor === c.head) {
      if (c.head > start && c.head <= end) return true;
    } else {
      if (minC >= start && maxC <= end) return true;
    }
  }
  return false;
};

TypstWYSIWYGEditor.prototype.isInlinePillFocused = function(start, end) {
  for (var i = 0; i < this.cursors.length; i++) {
    var c = this.cursors[i];
    var minC = Math.min(c.anchor, c.head);
    var maxC = Math.max(c.anchor, c.head);
    if (c.anchor === c.head) {
      if (c.head > start && c.head <= end) return true;
    } else {
      if (minC >= start && maxC <= end) return true;
    }
  }
  return false;
};

TypstWYSIWYGEditor.prototype.isHeaderFocused = function(callStart, headerEnd) {
  if (this.hasActiveRangeSelection()) return false;
  for (var i = 0; i < this.cursors.length; i++) {
    var c = this.cursors[i];
    if (c.anchor === c.head && c.head > callStart && c.head < headerEnd) return true;
  }
  return false;
};

TypstWYSIWYGEditor.prototype.pushUndo = function() {
  var snap = {
    source: this.rawSource,
    cursors: JSON.parse(JSON.stringify(this.cursors))
  };
  if (this.undoStack.length > 0 && this.undoStack[this.undoStack.length - 1].source === snap.source) {
    return;
  }
  this.undoStack.push(snap);
  if (this.undoStack.length > EditorConfig.files.maxUndoHistory) this.undoStack.shift();
  this.redoStack = [];
};

TypstWYSIWYGEditor.prototype.syncToVFS = function() {
  var entry = TypstVFS.getFile(TypstVFS.activeFile);
  if (entry) {
    entry.content = this.rawSource;
  }
};

TypstWYSIWYGEditor.prototype.getPageStartOffsets = function() {
  if (TypstWasmBridge.pageStartOffsets && TypstWasmBridge.pageStartOffsets.length > 1) {
    return TypstWasmBridge.pageStartOffsets;
  }
  return this.pageStartOffsets;
};

TypstWYSIWYGEditor.prototype.applyPageDimensionsFromConfig = function() {
  if (!this.pageEl) return;
  this.pageEl.style.setProperty('--page-width', EditorConfig.page.widthPx + 'px');
  this.pageEl.style.setProperty('--page-min-height', EditorConfig.page.heightPx + 'px');
  this.pageEl.style.setProperty('--page-margin-top', EditorConfig.page.paddingV + 'px');
  this.pageEl.style.setProperty('--page-margin-bottom', EditorConfig.page.paddingV + 'px');
  this.pageEl.style.setProperty('--page-margin-left', EditorConfig.page.paddingH + 'px');
  this.pageEl.style.setProperty('--page-margin-right', EditorConfig.page.paddingH + 'px');
};

TypstWYSIWYGEditor.prototype.destroyActiveInlineCm = function() {
  if (this._activeInlineCm) {
    try {
      this._activeInlineCm.instance.destroy();
    } catch (_) {}
    this._activeInlineCm = null;
  }
};

TypstWYSIWYGEditor.prototype.setViewMode = function(mode) {
  var nextMode = (mode === 'source' || mode === 'svg') ? mode : 'wysiwyg';
  if (this.viewMode === nextMode) return;

  if (this.viewMode === 'wysiwyg' && nextMode !== 'wysiwyg') {
    this.destroyActiveInlineCm();
  }

  this.viewMode = nextMode;
  this.svgViewMode = (nextMode === 'svg');

  var btnW = document.getElementById('btnModeWysiwyg');
  var btnS = document.getElementById('btnModeSource');
  var btnP = document.getElementById('btnModeSvg');
  if (btnW) btnW.classList.toggle('active', nextMode === 'wysiwyg');
  if (btnS) btnS.classList.toggle('active', nextMode === 'source');
  if (btnP) btnP.classList.toggle('active', nextMode === 'svg');

  if (this.workspaceEl) {
    this.workspaceEl.classList.toggle('source-mode', nextMode === 'source');
  }
  if (this.scaleStageEl) {
    this.scaleStageEl.style.display = nextMode === 'source' ? 'none' : '';
  }
  if (this.sourceModeContainer) {
    this.sourceModeContainer.classList.toggle('active', nextMode === 'source');
  }
  this.pageEl.classList.toggle('svg-view-mode', nextMode === 'svg');

  this._renderedBlocks = [];
  this._lastSvgPageSvgs = [];

  if (nextMode === 'source') {
    this.mountOrUpdateSourceModeEditor();
    if (this._sourceCm) {
      var cur = this.cursors[0] || { anchor: 0, head: 0 };
      this._sourceCm.setFileUri(TypstVFS.activeFile);
      this._sourceCm.setValue(this.rawSource, cur.anchor, cur.head);
      this._sourceCm.focus();
    }
  }

  this.render(true);
  this.updateResponsiveScale();
};

TypstWYSIWYGEditor.prototype.toggleSvgViewMode = function(forceVal) {
  var wantSvg = forceVal !== undefined ? Boolean(forceVal) : (this.viewMode !== 'svg');
  this.setViewMode(wantSvg ? 'svg' : 'wysiwyg');
};

TypstWYSIWYGEditor.prototype.mountOrUpdateSourceModeEditor = function() {
  var self = this;
  if (!this.sourceModeContainer) return;
  if (!this._sourceCm) {
    this._sourceCm = createTypstCodeEditor({
      parentEl: this.sourceModeContainer,
      initialText: this.rawSource,
      isFullSource: true,
      getBlockStart: function() { return 0; },
      getRawSource: function() { return self.rawSource; },
      getScope: function() { return self.lastCompile ? self.lastCompile.scope : null; },
      onDocChange: function(newText, anchor, head) {
        self.rawSource = newText;
        self.cursors = [{ anchor: anchor, head: head, preferredX: null }];
        self.render(false, { fromSourceEditor: true });
      },
      onSelectionChange: function(anchor, head) {
        self.cursors = [{ anchor: anchor, head: head, preferredX: null }];
        self.updateToolbarActiveStates();
        self.updateFooterStats();
        self.updateDebugInspector();
      },
      onSetHeadingLevel: function(lvl) {
        self.applyHeadingLevel(lvl);
      },
      onSave: function() {
        self.executeAction('save-typ');
      },
    });
  }
};

TypstWYSIWYGEditor.prototype.renderSvgDocumentView = function() {
  var pages = TypstWasmBridge.getPageSvgs();
  if (pages.length === 0) {
    this.contentEl.innerHTML = '<div class="typ-wasm-placeholder">Compiling Typst pages…</div>';
    this._lastSvgPageSvgs = [];
    this.selectionLayerEl.innerHTML = '';
    this.caretLayerEl.innerHTML = '';
    return;
  }

  var starts = this.getPageStartOffsets();
  var stage = this.contentEl.querySelector('.svg-view-stage');
  if (!stage) {
    this.contentEl.innerHTML = '<div class="svg-view-stage"></div>';
    stage = this.contentEl.querySelector('.svg-view-stage');
    this._lastSvgPageSvgs = [];
  }

  while (stage.children.length > pages.length) {
    stage.removeChild(stage.lastChild);
  }

  for (var i = 0; i < pages.length; i++) {
    var pStart = starts[i] !== undefined ? starts[i] : 0;
    var pEnd = starts[i + 1] !== undefined ? starts[i + 1] : this.rawSource.length;
    var card = stage.children[i];
    if (!card) {
      card = document.createElement('div');
      card.className = 'svg-page-card';
      card.setAttribute('data-svg-page-idx', String(i));
      stage.appendChild(card);
    }
    card.setAttribute('data-seg-start', String(pStart));
    card.setAttribute('data-seg-end', String(pEnd));
    if (this._lastSvgPageSvgs[i] !== pages[i]) {
      card.innerHTML = pages[i];
    }
  }
  this._lastSvgPageSvgs = pages.slice();
  this.selectionLayerEl.innerHTML = '';
  this.caretLayerEl.innerHTML = '';
};

TypstWYSIWYGEditor.prototype.mountOrUpdateInlineCm = function(blockEl, cmCfg) {
  var self = this;
  var host = blockEl.querySelector('.cm-inline-host');
  if (!host) return;

  var blockText = this.rawSource.slice(cmCfg.start, cmCfg.end);
  var head = this.cursors[0] ? this.cursors[0].head : cmCfg.start;
  var anchor = this.cursors[0] ? this.cursors[0].anchor : head;
  var localAnchor = Math.max(0, Math.min(blockText.length, anchor - cmCfg.start));
  var localHead = Math.max(0, Math.min(blockText.length, head - cmCfg.start));

  if (this._activeInlineCm && this._activeInlineCm.hostEl === host) {
    this._activeInlineCm.start = cmCfg.start;
    this._activeInlineCm.end = cmCfg.end;
    this._activeInlineCm.instance.setValue(blockText, localAnchor, localHead);
    return;
  }

  this.destroyActiveInlineCm();

  var cmStateRef = {
    key: cmCfg.key,
    start: cmCfg.start,
    end: cmCfg.end,
    hostEl: host,
    instance: null,
  };

  var exitBlock = function(targetOffset) {
    var clamped = Math.max(0, Math.min(self.rawSource.length, targetOffset));
    self.destroyActiveInlineCm();
    self.cursors = [{ anchor: clamped, head: clamped, preferredX: null }];
    self.render(true);
    self.hiddenInput.focus();
  };

  cmStateRef.instance = createTypstCodeEditor({
    parentEl: host,
    initialText: blockText,
    isFullSource: false,
    getBlockStart: function() { return cmStateRef.start; },
    getRawSource: function() { return self.rawSource; },
    getScope: function() { return self.lastCompile ? self.lastCompile.scope : null; },
    onDocChange: function(newBlockText, lAnchor, lHead) {
      var prevStart = cmStateRef.start;
      var prevEnd = cmStateRef.end;
      self.pushUndo();
      self.rawSource = self.rawSource.slice(0, prevStart) + newBlockText + self.rawSource.slice(prevEnd);
      var newEnd = prevStart + newBlockText.length;
      cmStateRef.end = newEnd;
      self.cursors = [{ anchor: prevStart + lAnchor, head: prevStart + lHead, preferredX: null }];
      self.render(false, { fromInlineCm: true });
    },
    onSelectionChange: function(lAnchor, lHead) {
      self.cursors = [{
        anchor: cmStateRef.start + lAnchor,
        head: cmStateRef.start + lHead,
        preferredX: null,
      }];
      self.updateToolbarActiveStates();
      self.updateFooterStats();
      self.updateDebugInspector();
    },
    onExitUp: function() {
      if (cmStateRef.start > 0) {
        exitBlock(cmStateRef.start - 1);
      }
    },
    onExitDown: function() {
      if (cmStateRef.end < self.rawSource.length) {
        exitBlock(cmStateRef.end + 1);
      }
    },
    onEscape: function() {
      // Escape means "done editing": place the cursor just past the block so the
      // statement renders instead of staying in an editing state at its boundary.
      exitBlock(cmStateRef.end + 1);
    },
    onSetHeadingLevel: function(lvl) {
      self.applyHeadingLevel(lvl);
    },
    onSave: function() {
      self.executeAction('save-typ');
    },
  });

  cmStateRef.instance.setSelection(localAnchor, localHead);
  cmStateRef.instance.focus();
  this._activeInlineCm = cmStateRef;
};

TypstWYSIWYGEditor.prototype.reconcileWysiwygBlocks = function(blocks, fromInlineCm) {
  var container = this.contentEl;
  var prevBlocks = this._renderedBlocks || [];
  // Focus state must be captured before any innerHTML replacement silently blurs
  // a mounted inline CM.
  var activeCmHadFocus = Boolean(
    this._activeInlineCm && this._activeInlineCm.hostEl &&
    document.activeElement && this._activeInlineCm.hostEl.contains(document.activeElement)
  );
  if (fromInlineCm && this._activeInlineCm) {
    var activeHost = this._activeInlineCm.hostEl;
    var activeBlockEl = activeHost.closest ? activeHost.closest('.wysiwyg-block') : null;
    if (activeBlockEl && activeBlockEl.parentNode === container) {
      var activeIdx = Array.prototype.indexOf.call(container.children, activeBlockEl);
      if (activeIdx !== -1 && container.children.length === blocks.length) {
        for (var k = 0; k < blocks.length; k++) {
          var blk = blocks[k];
          var domEl = container.children[k];
          if (k === activeIdx) {
            if (blk.cmConfig) {
              this._activeInlineCm.start = blk.cmConfig.start;
              this._activeInlineCm.end = blk.cmConfig.end;
              if (blk.cmConfig.previewHtml !== undefined) {
                var prevNode = domEl.querySelector('.typ-wasm-live-preview, .math-live-tooltip');
                if (prevNode && prevNode.innerHTML !== blk.cmConfig.previewHtml) {
                  prevNode.innerHTML = blk.cmConfig.previewHtml;
                }
              }
            }
          } else if (!prevBlocks[k] || prevBlocks[k].html !== blk.html || domEl._pbDirty) {
            domEl.innerHTML = blk.html;
            domEl._pbDirty = false;
          }
        }
        this._renderedBlocks = blocks;
        return;
      }
    }
  }

  var existingCount = container.children.length;
  var commonLen = Math.min(existingCount, blocks.length);

  while (container.children.length > blocks.length) {
    container.removeChild(container.lastChild);
  }

  var focusedCmBlockEl = null;
  var focusedCmConfig = null;

  for (var i = 0; i < blocks.length; i++) {
    var block = blocks[i];
    var childEl = i < commonLen ? container.children[i] : null;
    var prev = prevBlocks[i];
    var needReplace = !childEl || !prev || prev.html !== block.html || childEl._pbDirty;

    if (
      childEl &&
      block.cmConfig &&
      this._activeInlineCm &&
      childEl.contains(this._activeInlineCm.hostEl)
    ) {
      needReplace = false;
      this._activeInlineCm.start = block.cmConfig.start;
      this._activeInlineCm.end = block.cmConfig.end;
      if (block.cmConfig.previewHtml !== undefined) {
        var pv = childEl.querySelector('.typ-wasm-live-preview, .math-live-tooltip');
        if (pv && pv.innerHTML !== block.cmConfig.previewHtml) {
          pv.innerHTML = block.cmConfig.previewHtml;
        }
      }
    }

    if (!childEl) {
      childEl = document.createElement('div');
      childEl.className = 'wysiwyg-block';
      childEl.innerHTML = block.html;
      childEl._pbDirty = false;
      container.appendChild(childEl);
    } else if (needReplace) {
      childEl.innerHTML = block.html;
      childEl._pbDirty = false;
    }

    if (block.cmConfig) {
      focusedCmBlockEl = childEl;
      focusedCmConfig = block.cmConfig;
    }
  }

  this._renderedBlocks = blocks;

  if (focusedCmBlockEl && focusedCmConfig) {
    this.mountOrUpdateInlineCm(focusedCmBlockEl, focusedCmConfig);
  } else if (this._activeInlineCm) {
    // The active inline CM's block is gone (e.g. a mid-typing `#if` line flipped from a
    // wasm-block to a paragraph). Destroying it would strand keystrokes with no focused
    // input, so hand focus back to the hidden input at the current cursor.
    this.destroyActiveInlineCm();
    if (activeCmHadFocus && this.viewMode === 'wysiwyg') {
      this.hiddenInput.focus({ preventScroll: true });
    }
  }
};

TypstWYSIWYGEditor.prototype.render = function(skipFullWasmCompile, opts) {
  var self = this;
  this.syncToVFS();
  this.applyPageDimensionsFromConfig();

  var activeHeads = this.cursors.map(function(c) { return c.head; });
  var compiled = TypstBidirectionalTranspiler.compile(this.rawSource, activeHeads);
  this.lastCompile = compiled;
  this.ownerSeq = 0;
  this.tableRegistry = [];

  var pbStarts = [0];
  var pbRe = /#pagebreak\(\s*\)/g;
  var pbM;
  while ((pbM = pbRe.exec(this.rawSource)) !== null) {
    pbStarts.push(pbM.index + pbM[0].length);
  }
  this.pageStartOffsets = pbStarts;

  if (this.viewMode === 'source') {
    this.mountOrUpdateSourceModeEditor();
    if (!opts?.fromSourceEditor && this._sourceCm) {
      var c0 = this.cursors[0] || { anchor: 0, head: 0 };
      this._sourceCm.setValue(this.rawSource, c0.anchor, c0.head);
    }
  } else if (this.viewMode === 'svg') {
    this.renderSvgDocumentView();
  } else {
    this.applyScopeSetRulesToPage(compiled.scope);
    var blocks = this.renderTopLevelBlocks(compiled.astNodes, compiled.scope);
    this.reconcileWysiwygBlocks(blocks, Boolean(opts?.fromInlineCm));
    this.injectRealTypstPageBreakMarkers();
    this.cursorEngine.rebuildIndex();

    if (this.hoveredOwnerId) {
      this.applyOwnerHoverClass(this.hoveredOwnerId, true);
    }

    this.applySelectedTableCellsHighlight();
    this.cursorEngine.renderSelections(this._activeInlineCm ? [] : this.cursors);
    this.cursorEngine.renderCarets(this._activeInlineCm ? [] : this.cursors);
    this.syncScaleStageHeight();
  }

  this.updateToolbarActiveStates();
  this.updateFooterStats();
  if (!this._activeInlineCm && this.viewMode === 'wysiwyg') {
    this.updateLspPopup(false, this._justTyped);
  } else {
    var popup = document.getElementById('lspPopup');
    if (popup) popup.classList.remove('open');
  }
  this._justTyped = false;
  this.updateDebugInspector();

  if (!skipFullWasmCompile) {
    TypstCompletionEngine.syncDocument(this.rawSource, TypstVFS.activeFile).catch(function(err) {
      console.warn('Tinymist syncDocument failed:', err);
    });
    TypstWasmBridge.compileDocumentFull(this.rawSource, compiled.astNodes, function() {
      self.applyPageDimensionsFromConfig();
      if (self.viewMode === 'svg') {
        self.renderSvgDocumentView();
      } else if (self.viewMode === 'wysiwyg') {
        self.injectRealTypstPageBreakMarkers();
        self.syncScaleStageHeight();
      }
      self.updateResponsiveScale();
      self.updateFooterStats();
      self.updateDebugInspector();
      self.updateSidebarPanes();
    });
  } else {
    this.updateSidebarPanes();
  }
};

TypstWYSIWYGEditor.prototype.syncScaleStageHeight = function() {
  if (!this.scaleStageEl || !this.pageEl) return;
  var scale = this.cursorEngine.scale || 1;
  this.scaleStageEl.style.height = Math.round(this.pageEl.offsetHeight * scale) + 'px';
};

TypstWYSIWYGEditor.prototype.applyScopeSetRulesToPage = function(scope) {
  if (!this.pageEl) return;
  var parRules = (scope && scope.setRules && scope.setRules.par) || {};
  var textRules = (scope && scope.setRules && scope.setRules.text) || {};
  var alignRules = (scope && scope.setRules && scope.setRules.align) || {};

  var isJustify = parRules.justify && (parRules.justify.value === true || parRules.justify.value === 'true');
  this.pageEl.style.textAlign = isJustify ? 'justify' : (alignRules.alignment ? alignRules.alignment.css : '');

  if (parRules.leading && parRules.leading.css) {
    var leadVal = parseFloat(parRules.leading.css);
    if (!isNaN(leadVal)) {
      this.pageEl.style.lineHeight = (1 + leadVal * 0.72).toFixed(2);
    }
  } else {
    this.pageEl.style.lineHeight = '';
  }

  if (parRules.spacing && parRules.spacing.css) {
    this.pageEl.style.setProperty('--par-spacing', parRules.spacing.css);
  } else {
    this.pageEl.style.removeProperty('--par-spacing');
  }

  if (textRules.size && textRules.size.css) {
    this.pageEl.style.fontSize = textRules.size.css;
  } else {
    this.pageEl.style.fontSize = '';
  }
  if (textRules.fill && textRules.fill.css) {
    this.pageEl.style.color = textRules.fill.css;
  } else {
    this.pageEl.style.color = '';
  }
};

TypstWYSIWYGEditor.prototype.injectRealTypstPageBreakMarkers = function() {
  var oldMarkers = this.contentEl.querySelectorAll('.auto-page-break-divider');
  for (var m = 0; m < oldMarkers.length; m++) {
    if (oldMarkers[m].parentNode) oldMarkers[m].parentNode.removeChild(oldMarkers[m]);
  }

  var naturalBreaks = TypstWasmBridge.naturalPageBreakOffsets || [];
  if (TypstWasmBridge.pageCount <= 1 || naturalBreaks.length === 0) {
    return;
  }

  var pageNum = 2;
  for (var b = 0; b < naturalBreaks.length; b++) {
    var breakOffset = naturalBreaks[b];
    var marker = document.createElement('div');
    marker.className = 'auto-page-break-divider';
    marker.setAttribute('data-auto-page', String(pageNum));
    marker.innerHTML = '<span>Page ' + pageNum + '</span>';

    var vlines = this.contentEl.querySelectorAll('.vline[data-line-start]');
    var inserted = false;

    for (var i = 0; i < vlines.length; i++) {
      var vl = vlines[i];
      if (vl.closest && vl.closest('.cm-editor')) continue;
      var lStart = parseInt(vl.getAttribute('data-line-start'), 10);
      var lEnd = parseInt(vl.getAttribute('data-line-end'), 10);
      if (isNaN(lStart) || isNaN(lEnd)) continue;

      if (breakOffset > lStart && breakOffset < lEnd && vl.classList.contains('par-line')) {
        var runs = vl.querySelectorAll('.t-run[data-seg-start]');
        for (var r = 0; r < runs.length; r++) {
          var runEl = runs[r];
          var rS = parseInt(runEl.getAttribute('data-seg-start'), 10);
          var rE = parseInt(runEl.getAttribute('data-seg-end'), 10);
          if (breakOffset > rS && breakOffset < rE && runEl.firstChild && runEl.firstChild.nodeType === 3) {
            var fullText = runEl.firstChild.nodeValue || '';
            var splitIdx = breakOffset - rS;
            var leftEl = document.createElement('span');
            leftEl.className = 't-run';
            leftEl.setAttribute('data-seg-start', String(rS));
            leftEl.setAttribute('data-seg-end', String(breakOffset));
            leftEl.setAttribute('data-seg-kind', 'run');
            leftEl.textContent = fullText.slice(0, splitIdx);

            var rightEl = document.createElement('span');
            rightEl.className = 't-run';
            rightEl.setAttribute('data-seg-start', String(breakOffset));
            rightEl.setAttribute('data-seg-end', String(rE));
            rightEl.setAttribute('data-seg-kind', 'run');
            rightEl.textContent = fullText.slice(splitIdx);

            var parentBlock = vl.closest ? vl.closest('.wysiwyg-block') : null;
            if (parentBlock) parentBlock._pbDirty = true;

            runEl.parentNode.insertBefore(leftEl, runEl);
            runEl.parentNode.insertBefore(marker, runEl);
            runEl.parentNode.insertBefore(rightEl, runEl);
            runEl.parentNode.removeChild(runEl);
            inserted = true;
            break;
          }
        }
        if (inserted) break;
      }
    }

    if (!inserted) {
      var targetEl = null;
      for (var j = 0; j < vlines.length; j++) {
        if (vlines[j].closest && vlines[j].closest('.cm-editor')) continue;
        var vStart = parseInt(vlines[j].getAttribute('data-line-start'), 10);
        if (!isNaN(vStart) && vStart >= breakOffset) {
          targetEl = vlines[j];
          break;
        }
      }
      if (targetEl) {
        var blockHost = targetEl;
        while (blockHost.parentNode && blockHost.parentNode !== this.contentEl) {
          blockHost = blockHost.parentNode;
        }
        if (blockHost.parentNode === this.contentEl) {
          this.contentEl.insertBefore(marker, blockHost);
        }
      }
    }

    pageNum++;
  }
};

TypstWYSIWYGEditor.prototype.renderHeaderChip = function(callStart, headerEnd, badgeLabel, ownerId, scope) {
  var focused = this.isHeaderFocused(callStart, headerEnd);
  var rawHeader = this.rawSource.slice(callStart, headerEnd);
  var fnMatch = rawHeader.match(/^#?([a-zA-Z_][a-zA-Z0-9_-]*)/);
  var shortFuncName = badgeLabel || (fnMatch ? fnMatch[1] : rawHeader.trim());
  var focusTarget = Math.min(Math.max(callStart + 1, headerEnd - 1), callStart + 1 + shortFuncName.length);
  var ownerAttr = ownerId ? ' data-owner-chip="' + ownerId + '"' : '';

  if (focused) {
    return (
      '<span class="src-expanded"' + ownerAttr + '>' +
        TypstSyntaxHighlighter.renderSyntaxSpan(rawHeader, callStart, 'chip-inner', scope) +
      '</span>'
    );
  }
  return (
    '<span class="code-chip" data-seg-start="' + callStart + '" data-seg-end="' + headerEnd + '" data-seg-kind="pill" data-focus-offset="' + focusTarget + '"' + ownerAttr + ' title="Click to edit #' + escapeHtml(shortFuncName) + ' parameters">' +
      '<span class="chip-fn-label">#' + escapeHtml(shortFuncName) + '</span>' +
    '</span>'
  );
};

TypstWYSIWYGEditor.prototype.formatErrorBadgeHtml = function(error) {
  if (!error) return '';
  var msg = typeof error === 'object' ? (error.message || 'Render error') : String(error);
  var hint = typeof error === 'object' && error.hint ? error.hint : '';
  var off = typeof error === 'object' && typeof error.offset === 'number' ? error.offset : 0;
  var line = typeof error === 'object' && typeof error.line === 'number' ? error.line : 0;
  return (
    '<span class="typ-render-err-badge"' +
      ' data-err-msg="' + escapeHtml(msg) + '"' +
      ' data-err-hint="' + escapeHtml(hint) + '"' +
      ' data-err-offset="' + off + '"' +
      ' data-err-line="' + line + '"' +
    '>!</span>'
  );
};

TypstWYSIWYGEditor.prototype.renderTypstSnippetHtml = function(code, kind, slotKey, fnName, fallbackHtml, blockStartOffset) {
  var state = TypstWasmBridge.getSnippetRenderState(code, this.rawSource, kind, slotKey, fnName, blockStartOffset);
  var body = state.svg || fallbackHtml;
  return {
    svg: state.svg,
    error: state.error,
    html: body + this.formatErrorBadgeHtml(state.error)
  };
};

TypstWYSIWYGEditor.prototype.renderMathSnippetState = function(fullDollarCode, mathInner, _scope, isBlockMath, slotKey, blockStartOffset) {
  var kind = isBlockMath ? 'block-math' : 'inline-math';
  var codeToCompile = isBlockMath ? ('$ ' + String(mathInner || '').trim() + ' $') : fullDollarCode;
  var fallback = '<span style="font-family:var(--font-math);font-style:italic;">' + escapeHtml(String(mathInner || '').trim() || '∅') + '</span>';
  return this.renderTypstSnippetHtml(codeToCompile, kind, slotKey, null, fallback, blockStartOffset);
};

TypstWYSIWYGEditor.prototype.renderTypstBlockSvgHtml = function(rawBlockCode, fnName, slotKey, blockStartOffset) {
  var fallback = '<div class="typ-wasm-placeholder">Compiling #' + escapeHtml(fnName || 'block') + '…</div>';
  return this.renderTypstSnippetHtml(rawBlockCode, 'block-typst', slotKey || ('block:' + (fnName || '')), fnName, fallback, blockStartOffset).html;
};
TypstWYSIWYGEditor.prototype.renderTypstInlineSvgHtml = function(code, slotKey, blockStartOffset) {
  var fallback = '<span class="code-chip">' + escapeHtml(code) + '</span>';
  return this.renderTypstSnippetHtml(code, 'inline-typst', slotKey, null, fallback, blockStartOffset);
};


TypstWYSIWYGEditor.prototype.renderCodeEditorBox = function(startOffset, endOffset, badgeIcon, focused, scope) {
  if (focused) {
    return (
      '<div class="code-group-box focused">' +
        '<span class="code-group-icon">' + escapeHtml(badgeIcon || '⟨/⟩') + '</span>' +
        '<div class="cm-inline-host" data-cm-start="' + startOffset + '" data-cm-end="' + endOffset + '"></div>' +
      '</div>'
    );
  }
  var rawSlice = this.rawSource.slice(startOffset, endOffset);
  var lines = rawSlice.split('\n');
  var runOff = startOffset;
  var out = '<div class="code-group-box">';
  out += '<span class="code-group-icon">' + escapeHtml(badgeIcon || '⟨/⟩') + '</span>';
  for (var i = 0; i < lines.length; i++) {
    var lStr = lines[i];
    var lStart = runOff;
    var lEnd = lStart + lStr.length;
    out +=
      '<div class="vline" data-line-start="' + lStart + '" data-line-end="' + lEnd + '">' +
        TypstSyntaxHighlighter.renderSyntaxSpan(lStr, lStart, 'chip-inner', scope) +
      '</div>';
    runOff = lEnd + 1;
  }
  out += '</div>';
  return out;
};

TypstWYSIWYGEditor.prototype.renderTopLevelBlocks = function(nodes, scope) {
  var blocks = [];
  var enumCounter = 1;

  for (var i = 0; i < nodes.length; i++) {
    var n = nodes[i];
    if (n.type !== 'list-item' || n.listKind !== 'enum') {
      enumCounter = 1;
    }

    var cmConfig = null;
    var html = '';

    if (n.type === 'code-group') {
      var groupFocused = this.isCodeBlockFocused(n.callStart, n.end);
      if (groupFocused) {
        html = this.renderCodeEditorBox(n.callStart, n.end, '⟨/⟩', true, scope);
        cmConfig = { key: 'cg:' + n.callStart, start: n.callStart, end: n.end };
      } else {
        var summaryLabels = [];
        for (var sIdx = 0; sIdx < n.items.length; sIdx++) {
          var itRaw = this.rawSource.slice(n.items[sIdx].callStart, n.items[sIdx].end).trim();
          if (itRaw.startsWith('//')) {
            summaryLabels.push('//');
          } else {
            var mHead = itRaw.match(/^#([a-zA-Z0-9_-]+)/);
            summaryLabels.push(mHead ? '#' + mHead[1] : '#code');
          }
        }
        var previewSummary = summaryLabels.slice(0, 4).join(' · ') + (summaryLabels.length > 4 ? ' …' : '');
        var groupSwatches = TypstSyntaxHighlighter.extractColorSwatchesHtml(
          this.rawSource.slice(n.callStart, n.end),
          n.callStart,
          scope
        );
        html =
          '<div class="vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '">' +
            '<span class="code-group-compressed" data-seg-start="' + n.callStart + '" data-seg-end="' + n.end + '" data-seg-kind="pill" data-focus-offset="' + (n.callStart + 1) + '" title="Click to edit directives">' +
              '<span class="chip-badge-icon">⟨/⟩</span>' +
              groupSwatches +
              '<span class="chip-fn-label">' + escapeHtml(previewSummary) + '</span>' +
            '</span>' +
          '</div>';
      }
    } else if (n.type === 'directive' || n.type === 'comment-line') {
      var dStart = n.callStart !== undefined ? n.callStart : n.start;
      var dRaw = this.rawSource.slice(dStart, n.end);
      var dFocused = this.isCodeBlockFocused(dStart, n.end);
      if (dRaw.indexOf('\n') !== -1) {
        if (dFocused) {
          html = this.renderCodeEditorBox(dStart, n.end, '#', true, scope);
          cmConfig = { key: 'dir:' + dStart, start: dStart, end: n.end };
        } else {
          var dHeadMatch = dRaw.match(/^#?([a-zA-Z_][a-zA-Z0-9_-]*)/);
          var dLabel = dHeadMatch ? ('#' + dHeadMatch[1]) : '#code';
          html =
            '<div class="vline" data-line-start="' + dStart + '" data-line-end="' + n.end + '">' +
              '<span class="code-chip" data-seg-start="' + dStart + '" data-seg-end="' + n.end + '" data-seg-kind="pill" data-focus-offset="' + (dStart + 1) + '">' +
                '<span class="chip-fn-label">' + escapeHtml(dLabel) + '</span>' +
              '</span>' +
            '</div>';
        }
      } else {
        var dShortMatch = dRaw.match(/^#([a-zA-Z_][a-zA-Z0-9_-]*)/);
        var dShortLabel = n.type === 'comment-line' ? '//' : (dShortMatch ? '#' + dShortMatch[1] : dRaw.slice(0, 16));
        if (dFocused || /^#(if|for|while)\b/.test(dRaw)) {
          html =
            '<div class="vline" data-line-start="' + dStart + '" data-line-end="' + n.end + '">' +
              '<span class="' + (dFocused ? 'src-expanded' : 'code-chip') + (n.type === 'comment-line' ? ' comment-chip' : '') + '">' +
                TypstSyntaxHighlighter.renderSyntaxSpan(dRaw, dStart, 'chip-inner', scope) +
              '</span>' +
            '</div>';
        } else {
          var dSwatches = TypstSyntaxHighlighter.extractColorSwatchesHtml(dRaw, dStart, scope);
          html =
            '<div class="vline" data-line-start="' + dStart + '" data-line-end="' + n.end + '">' +
              '<span class="code-chip' + (n.type === 'comment-line' ? ' comment-chip' : '') + '" data-seg-start="' + dStart + '" data-seg-end="' + n.end + '" data-seg-kind="pill" data-focus-offset="' + Math.min(n.end, dStart + 1) + '">' +
                dSwatches +
                '<span class="chip-fn-label">' + escapeHtml(dShortLabel) + '</span>' +
              '</span>' +
            '</div>';
        }
      }
    } else if (n.type === 'typst-wasm-block') {
      var wbRaw = this.rawSource.slice(n.callStart, n.end);
      var wbSlotKey = 'block-typst:' + n.callStart;
      var wbSvgHtml = this.renderTypstBlockSvgHtml(wbRaw, n.fnName, wbSlotKey, n.callStart);
      // Deep focus opens the CodeMirror editor: either a pointer-initiated click anywhere
      // within the statement (end-inclusive, matching the pill hit area), or an already
      // mounted CM kept alive while the cursor stays strictly inside. Plain typing through
      // the statement never mounts the CM — it would steal focus and its shifting bounds
      // corrupt trailing text — so typing shows the source box until the user moves on.
      var wbDeepFocused = false;
      var cmOnThisBlock = this._activeInlineCm && this._activeInlineCm.start === n.callStart;
      for (var wbC = 0; wbC < this.cursors.length; wbC++) {
        var wbCur = this.cursors[wbC];
        var wbMin = Math.min(wbCur.anchor, wbCur.head);
        var wbMax = Math.max(wbCur.anchor, wbCur.head);
        var wbStrictlyInside = wbCur.anchor === wbCur.head
          ? (wbCur.head > n.callStart && wbCur.head < n.end)
          : (wbMin > n.callStart && wbMax < n.end);
        var wbInsideIncl = wbCur.anchor === wbCur.head
          ? (wbCur.head > n.callStart && wbCur.head <= n.end)
          : (wbMin > n.callStart && wbMax <= n.end);
        if ((cmOnThisBlock && wbStrictlyInside) || (this._pointerEditClick && wbInsideIncl)) {
          wbDeepFocused = true;
          break;
        }
      }
      var wbTyping = n.incomplete && this.isCodeBlockFocused(n.callStart, n.end);
      if (wbDeepFocused) {
        html =
          '<div class="typ-wasm-block-editor">' +
            '<div class="typ-wasm-live-preview" data-preview-start="' + n.callStart + '" data-preview-end="' + n.end + '">' + wbSvgHtml + '</div>' +
            this.renderCodeEditorBox(n.callStart, n.end, '#', true, scope) +
          '</div>';
        cmConfig = {
          key: 'wb:' + n.callStart,
          start: n.callStart,
          end: n.end,
          previewHtml: wbSvgHtml,
        };
      } else if (wbTyping) {
        html = this.renderCodeEditorBox(n.callStart, n.end, '#', false, scope);
      } else {
        html =
          '<div class="vline typ-wasm-block-vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '">' +
            '<div class="typ-wasm-block-render" data-seg-start="' + n.callStart + '" data-seg-end="' + n.end + '" data-seg-kind="pill" data-focus-offset="' + (n.callStart + 1 + n.fnName.length) + '" title="Click to edit #' + escapeHtml(n.fnName) + '">' +
              wbSvgHtml +
            '</div>' +
          '</div>';
      }
    } else if (n.type === 'codeblock') {
      var cbFocused = this.isCodeBlockFocused(n.start, n.end);
      var cbRaw = this.rawSource.slice(n.start, n.end);
      if (cbFocused) {
        html = this.renderCodeEditorBox(n.start, n.end, '```', true, scope);
        cmConfig = { key: 'cb:' + n.start, start: n.start, end: n.end };
      } else {
        var cbSvg = this.renderTypstBlockSvgHtml(cbRaw, 'raw', 'codeblock:' + n.start, n.start);
        if (cbSvg && cbSvg.indexOf('<svg') !== -1) {
          html =
            '<div class="vline typ-wasm-block-vline" data-line-start="' + n.start + '" data-line-end="' + n.end + '">' +
              '<div class="typ-wasm-block-render" data-seg-start="' + n.start + '" data-seg-end="' + n.end + '" data-seg-kind="pill" data-focus-offset="' + (n.start + 3) + '">' +
                cbSvg +
              '</div>' +
            '</div>';
        } else {
          html = this.renderCodeEditorBox(n.start, n.end, '```', false, scope);
        }
      }
    } else if (n.type === 'block-math') {
      var bmActive = this.isCodeBlockFocused(n.callStart, n.end);
      var fullBlockMathRaw = this.rawSource.slice(n.callStart, n.end);
      var bmSlotKey = 'block-math:' + n.callStart;
      var renderedBlockSvg = this.renderMathSnippetState('$ ' + n.mathSrc.trim() + ' $', n.mathSrc, scope, true, bmSlotKey, n.callStart).html;
      if (bmActive) {
        if (fullBlockMathRaw.indexOf('\n') !== -1) {
          html =
            '<div class="math-wrapper typ-math-block">' +
              '<div class="math-live-tooltip">' + renderedBlockSvg + '</div>' +
              this.renderCodeEditorBox(n.callStart, n.end, '$', true, scope) +
            '</div>';
          cmConfig = {
            key: 'bm:' + n.callStart,
            start: n.callStart,
            end: n.end,
            previewHtml: renderedBlockSvg,
          };
        } else {
          html =
            '<div class="math-wrapper typ-math-block">' +
              '<div class="math-live-tooltip">' + renderedBlockSvg + '</div>' +
              '<div class="vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '"><span class="src-expanded">' +
                TypstSyntaxHighlighter.renderSyntaxSpan(fullBlockMathRaw, n.callStart, 'chip-inner', scope) +
              '</span></div>' +
            '</div>';
        }
      } else {
        html =
          '<div class="vline typ-math-block-vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '">' +
            '<div class="typ-math-rendered typ-math-block" data-seg-start="' + n.callStart + '" data-seg-end="' + n.end + '" data-inner-start="' + n.innerStart + '" data-inner-end="' + n.innerEnd + '" data-seg-kind="pill" data-focus-offset="' + n.innerStart + '">' +
              renderedBlockSvg +
            '</div>' +
          '</div>';
      }
    } else {
      var singleRes = this.renderBlockNodes([n], scope, null, enumCounter);
      html = singleRes.html;
      enumCounter = singleRes.enumCounter;
    }

    blocks.push({
      start: n.callStart !== undefined ? n.callStart : n.start,
      end: n.end,
      html: html,
      cmConfig: cmConfig,
    });
  }

  return blocks;
};

TypstWYSIWYGEditor.prototype.renderBlockNodes = function(nodes, scope, parentContainerFn, startEnumCounter) {
  var out = '';
  var enumCounter = startEnumCounter || 1;

  for (var i = 0; i < nodes.length; i++) {
    var n = nodes[i];
    if (n.type !== 'list-item' || n.listKind !== 'enum') {
      enumCounter = 1;
    }
    if (n.type === 'empty-line') {
      out +=
        '<div class="vline empty-vline" data-line-start="' + n.start + '" data-line-end="' + n.start + '">' +
          '<span class="t-run" data-seg-start="' + n.start + '" data-seg-end="' + n.start + '" data-seg-kind="run"></span>' +
        '</div>';
      continue;
    }

    if (n.type === 'code-group' || n.type === 'directive' || n.type === 'comment-line' || n.type === 'typst-wasm-block' || n.type === 'codeblock' || n.type === 'block-math') {
      var nested = this.renderTopLevelBlocks([n], scope);
      if (nested[0]) out += nested[0].html;
      continue;
    }

    if (n.type === 'func-quoted-block') {
      var fqOwnerId = 'own-' + (++this.ownerSeq);
      var headerChipHtml = this.renderHeaderChip(n.callStart, n.quoteStart, n.fnName, fqOwnerId, scope);
      var closeTailRaw = this.rawSource.slice(n.quoteEnd - 1, n.end);
      out +=
        '<div class="vline owner-scope" data-owner-id="' + fqOwnerId + '" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '" style="margin:0.35em 0;">' +
          headerChipHtml +
          '<span class="subtle-bracket" data-seg-start="' + n.quoteStart + '" data-seg-end="' + n.textStart + '" data-seg-kind="bracket-open">"</span>' +
          '<span class="t-run" style="' + escapeHtml(n.styleCss) + '" data-seg-start="' + n.textStart + '" data-seg-end="' + n.textEnd + '" data-seg-kind="run">' +
            escapeHtml(n.text) +
          '</span>' +
          '<span class="subtle-bracket" data-seg-start="' + n.textEnd + '" data-seg-end="' + n.end + '" data-seg-kind="bracket-close">' +
            escapeHtml(closeTailRaw) +
          '</span>' +
        '</div>';
      continue;
    }

    if (n.type === 'container-block') {
      var cbOwnerId = 'own-' + (++this.ownerSeq);
      var contStyles = [];
      var extraBoxClass = '';

      if (n.fnName === 'align') {
        var alignPos = (n.args._pos[0] && n.args._pos[0].raw) ? n.args._pos[0].raw : 'center';
        if (alignPos.indexOf('center') !== -1) contStyles.push('text-align:center');
        else if (alignPos.indexOf('right') !== -1) contStyles.push('text-align:right');
      } else if (n.fnName === 'pseudocode-list') {
        extraBoxClass = ' typ-pseudocode-box';
      } else if (n.fnName === 'rect' || n.fnName === 'block' || n.fnName === 'showybox') {
        if (n.args.fill) contStyles.push('background:' + n.args.fill.css);
        if (n.args.stroke) {
          var st = n.args.stroke.type === 'stroke' ? n.args.stroke.css : ('1pt solid ' + n.args.stroke.css);
          contStyles.push('border:' + st);
        } else if (n.fnName === 'rect') {
          contStyles.push('border:1pt solid #cbd5e1');
        }
        contStyles.push('padding:' + (n.args.inset ? n.args.inset.css : '10pt'));
        contStyles.push('border-radius:' + (n.args.radius ? n.args.radius.css : '4pt'));
      }

      var headerBeforeBracket = n.bodyStart - 1;
      var barChipHtml = this.renderHeaderChip(n.callStart, headerBeforeBracket, n.fnName, cbOwnerId, scope);
      var openBrk = '<span class="subtle-bracket" data-seg-start="' + headerBeforeBracket + '" data-seg-end="' + n.bodyStart + '" data-seg-kind="bracket-open">[</span>';
      var closeBrkPos = n.end - 1;
      var closeBrk = '<span class="subtle-bracket" data-seg-start="' + closeBrkPos + '" data-seg-end="' + n.end + '" data-seg-kind="bracket-close">]</span>';
      var childRendered = this.renderBlockNodes(n.children, scope, n.fnName, 1);

      out +=
        '<div class="typ-container owner-scope' + extraBoxClass + '" data-owner-id="' + cbOwnerId + '" style="' + escapeHtml(contStyles.join(';')) + '">' +
          '<div class="typ-container-bar vline" data-line-start="' + n.callStart + '" data-line-end="' + n.bodyStart + '">' +
            barChipHtml + openBrk +
          '</div>' +
          childRendered.html +
          '<div class="typ-container-bar vline" data-line-start="' + closeBrkPos + '" data-line-end="' + n.end + '">' +
            closeBrk +
          '</div>' +
        '</div>';
      continue;
    }

    if (n.type === 'vspace') {
      var numMatch = String(n.amount).match(/^(-?\d+(?:\.\d+)?)(pt|mm|cm|in|em|%)?$/);
      var numVal = numMatch ? parseFloat(numMatch[1]) : 8;
      var unitSuf = (numMatch && numMatch[2]) ? numMatch[2] : 'pt';
      var pxHeight = Math.max(12, Math.round(numVal / EditorConfig.page.ptPerPx));
      var marginOffset = numVal < 0 ? Math.round(numVal / EditorConfig.page.ptPerPx) : 0;
      var vRaw = this.rawSource.slice(n.callStart, n.end);
      var vFocused = this.isHeaderFocused(n.callStart, n.end);

      out +=
        '<div class="typ-vspace vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '" style="height:' + pxHeight + 'px;margin-top:' + marginOffset + 'px;">' +
          (vFocused
            ? '<span class="src-expanded">' + TypstSyntaxHighlighter.renderSyntaxSpan(vRaw, n.callStart, 'chip-inner', scope) + '</span>'
            : '<span class="code-chip vspace-drag-handle" ' +
                'data-seg-start="' + n.callStart + '" ' +
                'data-seg-end="' + n.end + '" ' +
                'data-seg-kind="pill" ' +
                'data-focus-offset="' + (n.callStart + 3) + '" ' +
                'data-unit-start="' + n.argsStart + '" ' +
                'data-unit-end="' + n.argsEnd + '" ' +
                'data-unit-val="' + numVal + '" ' +
                'data-unit-suffix="' + escapeHtml(unitSuf) + '" ' +
                'title="Drag to adjust #v(' + escapeHtml(n.amount) + ')">' +
                '<span class="chip-fn-label">#v</span>' +
              '</span>') +
        '</div>';
      continue;
    }

    if (n.type === 'line-el') {
      var lChip = this.renderHeaderChip(n.callStart, n.end, 'line', null, scope);
      out +=
        '<div class="vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '">' +
          lChip +
          '<span class="typ-line-el" style="width:' + escapeHtml(n.lengthCss) + ';border-bottom:' + escapeHtml(n.strokeCss) + ';margin-left:6px;"></span>' +
        '</div>';
      continue;
    }

    if (n.type === 'pagebreak') {
      var pbChip = this.renderHeaderChip(n.callStart, n.end, 'pagebreak', null, scope);
      out +=
        '<div class="vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '">' +
          pbChip +
          '<div class="page-break-divider">Page Break</div>' +
        '</div>';
      continue;
    }

    if (n.type === 'image-block') {
      var imgChip = this.renderHeaderChip(n.callStart, n.end, 'image', null, scope);
      var vfsImg = TypstVFS.getFile(n.path, TypstVFS.activeFile);
      var imgPreviewHtml = '';
      if (vfsImg && vfsImg.content) {
        imgPreviewHtml =
          '<div class="typ-image-container">' +
            '<img class="typ-image-render" src="' + vfsImg.content + '" alt="' + escapeHtml(n.path) + '" style="width:' + escapeHtml(n.widthCss) + ';" />' +
          '</div>';
      } else {
        var wasmImgSvg = TypstWasmBridge.getSnippetSvg(n.raw, this.rawSource, 'block-typst', 'img:' + n.callStart, 'image', n.callStart);
        if (wasmImgSvg && wasmImgSvg.indexOf('<svg') !== -1) {
          imgPreviewHtml = '<div class="typ-image-container">' + wasmImgSvg + '</div>';
        } else {
          imgPreviewHtml =
            '<div class="typ-image-missing">' +
              '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="1.8" fill="none"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>' +
              '<span>' + escapeHtml(n.path || 'image') + ' (' + escapeHtml(n.widthCss) + ')</span>' +
            '</div>';
        }
      }
      out +=
        '<div class="vline" data-line-start="' + n.callStart + '" data-line-end="' + n.end + '">' +
          imgChip + imgPreviewHtml +
        '</div>';
      continue;
    }

    if (n.type === 'table-block') {
      var tblIdx = this.tableRegistry.length;
      this.tableRegistry.push(n);
      var tblOwnerId = 'own-' + (++this.ownerSeq);
      var tblHeaderChip = this.renderHeaderChip(n.callStart, n.headerEnd, 'table', tblOwnerId, scope);

      var cellTdStyle = [];
      if (n.parsedArgs && n.parsedArgs.inset) {
        cellTdStyle.push('padding:' + n.parsedArgs.inset.css);
      }
      if (n.parsedArgs && n.parsedArgs.stroke) {
        if (n.parsedArgs.stroke.raw === 'none') cellTdStyle.push('border:none');
        else if (n.parsedArgs.stroke.css) cellTdStyle.push('border:' + n.parsedArgs.stroke.css);
      }
      if (n.parsedArgs && n.parsedArgs.fill && n.parsedArgs.fill.type === 'color') {
        cellTdStyle.push('background:' + n.parsedArgs.fill.css);
      }
      var tdStyleAttr = cellTdStyle.length ? ' style="' + escapeHtml(cellTdStyle.join(';')) + '"' : '';

      out +=
        '<div class="typ-table-wrap owner-scope" data-owner-id="' + tblOwnerId + '" data-table-idx="' + tblIdx + '">' +
          '<button type="button" class="table-corner-btn" data-table-corner="' + tblIdx + '" title="Table Options">⊞</button>' +
          '<div class="typ-container-bar vline" data-line-start="' + n.callStart + '" data-line-end="' + n.headerEnd + '">' +
            tblHeaderChip +
          '</div>' +
          '<table class="typ-table" data-table-idx="' + tblIdx + '"><tbody>';

      var cols = Math.max(1, n.columns || 1);
      var totalCells = n.cells.length;
      var rowCount = Math.max(1, Math.ceil(totalCells / cols));

      for (var r = 0; r < rowCount; r++) {
        out += '<tr>';
        for (var c = 0; c < cols; c++) {
          var cellIdx = r * cols + c;
          var cell = n.cells[cellIdx];
          if (!cell) {
            out += '<td' + tdStyleAttr + '></td>';
            continue;
          }
          var cellHtml = this.renderTableCellLines(cell, scope);
          out +=
            '<td' + tdStyleAttr + ' data-table-idx="' + tblIdx + '" data-cell-idx="' + cellIdx + '" data-row-idx="' + r + '" data-col-idx="' + c + '" data-cell-start="' + cell.bodyStart + '" data-cell-end="' + cell.bodyEnd + '">' +
              cellHtml +
            '</td>';
        }
        out += '</tr>';
      }

      var tblClosePos = n.end - 1;
      out +=
          '</tbody></table>' +
          '<div class="typ-container-bar vline" data-line-start="' + tblClosePos + '" data-line-end="' + n.end + '">' +
            '<span class="subtle-bracket" data-seg-start="' + tblClosePos + '" data-seg-end="' + n.end + '" data-seg-kind="bracket-close">)</span>' +
          '</div>' +
        '</div>';
      continue;
    }

    if (n.type === 'heading') {
      var hMarkerFocused = this.isHeaderFocused(n.markerStart, n.markerEnd);
      var hMarkerRaw = this.rawSource.slice(n.markerStart, n.markerEnd);
      var hChip =
        '<span class="' + (hMarkerFocused ? 'src-expanded' : 'code-chip') + '" data-seg-start="' + n.markerStart + '" data-seg-end="' + n.markerEnd + '" data-seg-kind="pill" data-focus-offset="' + n.markerStart + '">' +
          TypstSyntaxHighlighter.renderSyntaxSpan(hMarkerRaw.trim(), n.markerStart, 'chip-inner', scope) +
        '</span> ';
      var hInlines = this.renderInlineNodes(n.inlines, scope);
      if (!hInlines) {
        hInlines = '<span class="t-run" data-seg-start="' + n.markerEnd + '" data-seg-end="' + n.end + '" data-seg-kind="run"></span>';
      }
      out +=
        '<div class="vline heading-' + n.level + '" data-line-start="' + n.markerStart + '" data-line-end="' + n.end + '">' +
          hChip + hInlines +
        '</div>';
      continue;
    }

    if (n.type === 'list-item') {
      var listBody = this.renderInlineNodes(n.inlines, scope);
      if (!listBody) {
        listBody = '<span class="t-run" data-seg-start="' + n.markerEnd + '" data-seg-end="' + n.end + '" data-seg-kind="run"></span>';
      }
      var indentEm = n.indentSpaces ? (n.indentSpaces * 0.55).toFixed(2) : 0;

      if (parentContainerFn === 'pseudocode-list' && n.listKind === 'enum') {
        var lineNum = enumCounter++;
        out +=
          '<div class="vline typ-pseudocode-line" data-line-start="' + n.markerStart + '" data-line-end="' + n.end + '">' +
            '<span class="typ-pseudocode-lineno" data-seg-start="' + n.markerStart + '" data-seg-end="' + n.markerEnd + '" data-seg-kind="bracket-open">' + lineNum + '</span>' +
            '<span style="padding-left:' + indentEm + 'em;flex:1;">' + listBody + '</span>' +
          '</div>';
        continue;
      }

      var markerGlyph = n.listKind === 'bullet' ? '•' : (enumCounter++ + '.');
      out +=
        '<div class="vline list-' + n.listKind + '" style="margin-left:' + indentEm + 'em;" data-line-start="' + n.markerStart + '" data-line-end="' + n.end + '">' +
          '<span class="list-marker-gutter" data-seg-start="' + n.markerStart + '" data-seg-end="' + n.markerEnd + '" data-seg-kind="bracket-open">' + markerGlyph + '</span>' +
          listBody +
        '</div>';
      continue;
    }

    if (n.type === 'paragraph') {
      var pInlines = this.renderInlineNodes(n.inlines, scope);
      if (!pInlines) {
        pInlines = '<span class="t-run" data-seg-start="' + n.start + '" data-seg-end="' + n.end + '" data-seg-kind="run"></span>';
      }
      out +=
        '<div class="vline par-line" data-line-start="' + n.start + '" data-line-end="' + n.end + '">' +
          pInlines +
        '</div>';
    }
  }

  return startEnumCounter !== undefined ? { html: out, enumCounter: enumCounter } : out;
};

TypstWYSIWYGEditor.prototype.renderTableCellLines = function(cell, scope) {
  var rawCell = this.rawSource.slice(cell.bodyStart, cell.bodyEnd);
  var subLines = rawCell.split('\n');
  var html = '';
  var offset = cell.bodyStart;

  for (var i = 0; i < subLines.length; i++) {
    var lineStr = subLines[i];
    var lStart = offset;
    var lEnd = lStart + lineStr.length;
    var inlines = TypstBidirectionalTranspiler.parseInlines(this.rawSource, lStart, lEnd, scope, [], this.cursors.map(function(c) { return c.head; }));
    var inner = this.renderInlineNodes(inlines, scope);
    if (!inner) {
      inner = '<span class="t-run" data-seg-start="' + lStart + '" data-seg-end="' + lEnd + '" data-seg-kind="run"></span>';
    }
    var openBrk = i === 0
      ? '<span class="subtle-bracket" data-seg-start="' + cell.openBracket + '" data-seg-end="' + cell.bodyStart + '" data-seg-kind="bracket-open">[</span>'
      : '';
    var closeBrk = i === subLines.length - 1
      ? '<span class="subtle-bracket" data-seg-start="' + cell.bodyEnd + '" data-seg-end="' + cell.closeBracket + '" data-seg-kind="bracket-close">]</span>'
      : '';
    html +=
      '<div class="vline" data-line-start="' + lStart + '" data-line-end="' + lEnd + '">' +
        openBrk + inner + closeBrk +
      '</div>';
    offset = lEnd + 1;
  }
  return html;
};

TypstWYSIWYGEditor.prototype.renderInlineNodes = function(inlines, scope) {
  if (!inlines || inlines.length === 0) return '';
  var out = '';

  for (var i = 0; i < inlines.length; i++) {
    var tok = inlines[i];

    if (tok.type === 'text') {
      out +=
        '<span class="t-run" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="run">' +
          escapeHtml(tok.text) +
        '</span>';
      continue;
    }

    if (tok.type === 'soft-nl') {
      out +=
        '<span class="t-softbreak" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="run"> </span>';
      continue;
    }

    if (tok.type === 'hard-nl') {
      out +=
        '<span class="t-softbreak" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="run"> </span><br/>';
      continue;
    }

    if (tok.type === 'inline-comment') {
      out +=
        '<span class="code-chip comment-chip">' +
          TypstSyntaxHighlighter.renderSyntaxSpan(tok.raw, tok.start, 'chip-inner', scope) +
        '</span>';
      continue;
    }

    if (tok.type === 'inline-code-expr') {
      var exprFocused = this.isRangeFocused(tok.start, tok.end, true);
      out +=
        '<span class="' + (exprFocused ? 'src-expanded' : 'code-chip') + '" data-focus-offset="' + tok.end + '">' +
          '<span class="chip-badge-icon">⟨/⟩</span>' +
          TypstSyntaxHighlighter.renderSyntaxSpan(tok.raw, tok.start, 'chip-inner', scope) +
        '</span>';
      continue;
    }

    if (tok.type === 'var-ref') {
      var vFocused = this.isRangeFocused(tok.start, tok.end, true);
      var vRaw = this.rawSource.slice(tok.start, tok.end);
      if (vFocused) {
        out +=
          '<span class="src-expanded">' +
            '<span class="chip-badge-icon">⟨/⟩</span>' +
            TypstSyntaxHighlighter.renderSyntaxSpan(vRaw, tok.start, 'chip-inner', scope) +
          '</span>';
      } else {
        out +=
          '<span class="var-substituted" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="pill" data-focus-offset="' + (tok.start + 1) + '" title="' + escapeHtml(vRaw) + ' = ' + escapeHtml(tok.displayValue) + '">' +
            escapeHtml(tok.displayValue) +
          '</span>';
      }
      continue;
    }

    if (tok.type === 'inline-script') {
      var isRaw = this.rawSource.slice(tok.start, tok.end);
      if (tok.incomplete) {
        var incFocused = this.isInlinePillFocused(tok.start, tok.end);
        out +=
          '<span class="' + (incFocused ? 'src-expanded' : 'code-chip') + '">' +
            TypstSyntaxHighlighter.renderSyntaxSpan(isRaw, tok.start, 'chip-inner', scope) +
          '</span>';
        continue;
      }
      var isActive = this.isInlinePillFocused(tok.start, tok.end);
      var isSlotKey = 'inline-script:' + tok.start;
      var isSvgState = this.renderTypstInlineSvgHtml(tok.rawCode, isSlotKey, tok.start);
      if (isActive) {
        out +=
          '<span class="math-wrapper">' +
            '<span class="math-live-tooltip">' + isSvgState.html + '</span>' +
            '<span class="src-expanded">' +
              TypstSyntaxHighlighter.renderSyntaxSpan(isRaw, tok.start, 'chip-inner', scope) +
            '</span>' +
          '</span>';
      } else {
        var hasSvg = isSvgState.svg && isSvgState.svg.indexOf('<svg') !== -1;
        var emptyRendered = hasSvg && /width="0(?:\.0+)?px"/.test(isSvgState.svg);
        out +=
          '<span class="typ-math-rendered typ-script-rendered' + (emptyRendered ? ' typ-script-empty' : '') + '" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="pill" data-focus-offset="' + (tok.start + 1) + '" title="Click to edit script">' +
            (emptyRendered ? '<span class="chip-badge-icon">⟨/⟩</span>' + isSvgState.html : isSvgState.html) +
          '</span>';
      }
      continue;
    }

    if (tok.type === 'custom-fn-call') {
      var cfActive = this.isInlinePillFocused(tok.start, tok.end);
      var cfRaw = this.rawSource.slice(tok.start, tok.end);
      var cfSlotKey = 'custom-fn:' + tok.start;
      var cfSvg = this.renderMathSnippetState(cfRaw, cfRaw, scope, false, cfSlotKey, tok.start).html;
      if (cfActive) {
        out +=
          '<span class="math-wrapper">' +
            '<span class="math-live-tooltip">' + cfSvg + '</span>' +
            '<span class="src-expanded">' +
              TypstSyntaxHighlighter.renderSyntaxSpan(cfRaw, tok.start, 'chip-inner', scope) +
            '</span>' +
          '</span>';
      } else {
        out +=
          '<span class="typ-math-rendered" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-seg-kind="pill" data-focus-offset="' + (tok.start + 1) + '">' +
            cfSvg +
          '</span>';
      }
      continue;
    }

    if (tok.type === 'inline-func') {
      var ifOwnerId = 'own-' + (++this.ownerSeq);
      var cssList = [];
      var extraClass = '';

      if (tok.fnName === 'comment') {
        extraClass = ' typ-inline-comment-fn';
      } else if (tok.fnName === 'text') {
        if (tok.args.size) cssList.push('font-size:' + tok.args.size.css);
        if (tok.args.fill) cssList.push('color:' + tok.args.fill.css);
        if (tok.args.weight) cssList.push('font-weight:' + tok.args.weight.value);
        if (tok.args.style && tok.args.style.value === 'italic') cssList.push('font-style:italic');
        for (var p = 0; p < tok.args._pos.length; p++) {
          if (tok.args._pos[p].type === 'length') cssList.push('font-size:' + tok.args._pos[p].css);
          else if (tok.args._pos[p].type === 'color') cssList.push('color:' + tok.args._pos[p].css);
        }
      } else if (tok.fnName === 'underline') {
        cssList.push('text-decoration:underline');
        if (tok.args.stroke) {
          var uColor = tok.args.stroke.color || tok.args.stroke.css;
          var uThick = tok.args.stroke.thickness || '1.5pt';
          cssList.push('text-decoration-color:' + uColor);
          cssList.push('text-decoration-thickness:' + uThick);
        }
        if (tok.args.offset) {
          cssList.push('text-underline-offset:' + tok.args.offset.css);
        }
      } else if (tok.fnName === 'strike') {
        cssList.push('text-decoration:line-through');
      } else if (tok.fnName === 'highlight') {
        cssList.push('background:' + (tok.args.fill ? tok.args.fill.css : '#fef08a'));
        cssList.push('padding:0 2px');
        cssList.push('border-radius:2px');
      } else if (tok.fnName === 'super') {
        cssList.push('vertical-align:super;font-size:0.75em');
      } else if (tok.fnName === 'sub') {
        cssList.push('vertical-align:sub;font-size:0.75em');
      } else if (tok.fnName === 'smallcaps') {
        cssList.push('font-variant:small-caps');
      } else if (tok.fnName === 'link') {
        cssList.push('color:#2563eb;text-decoration:underline');
      } else if (tok.fnName === 'h') {
        var hWidth = (tok.args._pos[0] && tok.args._pos[0].css) ? tok.args._pos[0].css : '8pt';
        out +=
          '<span class="owner-scope" data-owner-id="' + ifOwnerId + '">' +
            this.renderHeaderChip(tok.start, tok.end, 'h', ifOwnerId, scope) +
            '<span style="display:inline-block;width:' + escapeHtml(hWidth) + ';"></span>' +
          '</span>';
        continue;
      }

      var openDelimPos = tok.bodyStart - 1;
      var closeDelimPos = tok.bodyEnd;
      var openDelimChar = this.rawSource[openDelimPos] || '[';
      var closeDelimText = this.rawSource.slice(closeDelimPos, tok.end) || ']';

      var chipHtml = this.renderHeaderChip(tok.start, openDelimPos, tok.fnName, ifOwnerId, scope);
      var bodyHtml = this.renderInlineNodes(tok.children, scope);
      if (!bodyHtml) {
        bodyHtml = '<span class="t-run" data-seg-start="' + tok.bodyStart + '" data-seg-end="' + tok.bodyEnd + '" data-seg-kind="run"></span>';
      }

      out +=
        '<span class="owner-scope' + extraClass + '" data-owner-id="' + ifOwnerId + '">' +
          chipHtml +
          '<span class="subtle-bracket" data-seg-start="' + openDelimPos + '" data-seg-end="' + tok.bodyStart + '" data-seg-kind="bracket-open">' + escapeHtml(openDelimChar) + '</span>' +
          (tok.fnName === 'comment' ? '<span style="user-select:none;opacity:0.65;">// </span>' : '') +
          '<span style="' + escapeHtml(cssList.join(';')) + '">' + bodyHtml + '</span>' +
          '<span class="subtle-bracket" data-seg-start="' + closeDelimPos + '" data-seg-end="' + tok.end + '" data-seg-kind="bracket-close">' + escapeHtml(closeDelimText) + '</span>' +
        '</span>';
      continue;
    }

    if (tok.type === 'math') {
      var mActive = this.isInlinePillFocused(tok.start, tok.end);
      var rawMathFull = this.rawSource.slice(tok.start, tok.end);
      var mSlotKey = 'inline-math:' + tok.start;
      var mathState = this.renderMathSnippetState('$' + tok.mathSrc + '$', tok.mathSrc, scope, false, mSlotKey, tok.start);
      if (mActive) {
        out +=
          '<span class="math-wrapper">' +
            '<span class="math-live-tooltip">' + mathState.html + '</span>' +
            '<span class="src-expanded">' +
              TypstSyntaxHighlighter.renderSyntaxSpan(rawMathFull, tok.start, 'chip-inner', scope) +
            '</span>' +
          '</span>';
      } else {
        out +=
          '<span class="typ-math-rendered" data-seg-start="' + tok.start + '" data-seg-end="' + tok.end + '" data-inner-start="' + tok.innerStart + '" data-inner-end="' + tok.innerEnd + '" data-seg-kind="pill" data-focus-offset="' + tok.innerStart + '">' +
            mathState.html +
          '</span>';
      }
      continue;
    }

    if (tok.type === 'styled-span') {
      var stOwnerId = 'own-' + (++this.ownerSeq);
      var spanCls = tok.styleKind === 'bold' ? 't-bold' : (tok.styleKind === 'italic' ? 't-italic' : 't-code');
      var innerSpanHtml = this.renderInlineNodes(tok.children, scope);
      if (!innerSpanHtml) {
        innerSpanHtml = '<span class="t-run" data-seg-start="' + tok.innerStart + '" data-seg-end="' + tok.innerEnd + '" data-seg-kind="run"></span>';
      }
      var closeSpanHtml = !tok.healed
        ? '<span class="subtle-bracket" data-seg-start="' + tok.innerEnd + '" data-seg-end="' + tok.end + '" data-seg-kind="bracket-close">' + escapeHtml(tok.delim) + '</span>'
        : '';
      out +=
        '<span class="owner-scope ' + spanCls + '" data-owner-id="' + stOwnerId + '">' +
          '<span class="subtle-bracket" data-seg-start="' + tok.start + '" data-seg-end="' + tok.innerStart + '" data-seg-kind="bracket-open">' + escapeHtml(tok.delim) + '</span>' +
          innerSpanHtml +
          closeSpanHtml +
        '</span>';
    }
  }

  return out;
};

TypstWYSIWYGEditor.prototype.applyOwnerHoverClass = function(ownerId, isHovered) {
  if (!ownerId) return;
  var scopes = this.contentEl.querySelectorAll('[data-owner-id="' + ownerId + '"]');
  for (var i = 0; i < scopes.length; i++) {
    scopes[i].classList.toggle('owner-hovered', isHovered);
  }
  var chips = this.contentEl.querySelectorAll('[data-owner-chip="' + ownerId + '"]');
  for (var j = 0; j < chips.length; j++) {
    chips[j].classList.toggle('chip-owner-hover', isHovered);
  }
};

TypstWYSIWYGEditor.prototype.setupHoverDelegation = function() {
  var self = this;
  var errTip = document.getElementById('errHoverTooltip');

  this.contentEl.addEventListener('mouseover', function(e) {
    var errBadge = e.target.closest ? e.target.closest('.typ-render-err-badge') : null;
    if (errBadge && errTip) {
      var msg = errBadge.getAttribute('data-err-msg') || 'Render error';
      var hint = errBadge.getAttribute('data-err-hint') || '';
      var line = parseInt(errBadge.getAttribute('data-err-line') || '0', 10);
      var br = errBadge.getBoundingClientRect();
      errTip.innerHTML =
        '<div class="err-tip-title">Typst Error' + (line >= 0 ? (' · Ln ' + (line + 1)) : '') + '</div>' +
        '<div class="err-tip-msg">' + escapeHtml(msg) + '</div>' +
        (hint ? '<div class="err-tip-hint">' + escapeHtml(hint) + '</div>' : '') +
        '<div class="err-tip-action">Click to jump to location</div>';
      errTip.style.left = Math.min(window.innerWidth - 340, Math.max(12, br.left - 12)) + 'px';
      errTip.style.top = Math.min(window.innerHeight - 130, br.bottom + 6) + 'px';
      errTip.classList.add('open');
    } else if (errTip) {
      errTip.classList.remove('open');
    }

    var scopeEl = e.target.closest ? e.target.closest('.owner-scope') : null;
    var newId = scopeEl ? scopeEl.getAttribute('data-owner-id') : null;
    if (newId !== self.hoveredOwnerId) {
      if (self.hoveredOwnerId) self.applyOwnerHoverClass(self.hoveredOwnerId, false);
      self.hoveredOwnerId = newId;
      if (newId) self.applyOwnerHoverClass(newId, true);
    }
  });

  this.contentEl.addEventListener('mouseleave', function() {
    if (errTip) errTip.classList.remove('open');
    if (self.hoveredOwnerId) {
      self.applyOwnerHoverClass(self.hoveredOwnerId, false);
      self.hoveredOwnerId = null;
    }
  });
};

export { TypstWYSIWYGEditor };
```

```src/highlight.js
// *************************************************************************/
// Extracted from new.html lines 4625-4684.

import { TypstScopeEvaluator } from './scope.js';
import { escapeHtml } from './config.js';

/*************************************************************************
 * 9. TYPST SYNTAX HIGHLIGHTER & EXPRESSION-SAFE UNIT SCRUBBER
 *************************************************************************/
var TypstSyntaxHighlighter = {
  tokenRegex: /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(#?(?:rgb|luma)\(\s*(?:"#[0-9a-fA-F]{3,8}"|'#[0-9a-fA-F]{3,8}'|[^)\n]+)\s*\))|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(#?(?:let|set|show|import|include|context|if|else|for|while|in|return|and|or|not|true|false|none|auto)\b)|(#?[a-zA-Z_][a-zA-Z0-9_-]*(?=\s*[\(\[]))|(-?\d+(?:\.\d+)?)(pt|mm|cm|in|em|%|deg|rad|fr)|(-?\d+(?:\.\d+)?)|(\$[^$\n]*\$?)|([#\(\)\[\]\{\}:,+=\-\*\/<>|"']+)|(\s+)|([^\s#\(\)\[\]\{\}:,+=\-\*\/<>|"']+)/g,

  // Checks whether a unit token in rawCode is part of a binary expression like `2pt + col`
  isCompoundUnitExpression: function(rawCode, matchIndex, matchLen) {
    var before = rawCode.slice(0, matchIndex).trim();
    var after = rawCode.slice(matchIndex + matchLen).trim();
    if (/^[+\-*\/]/.test(after) || /[+\-*\/]$/.test(before)) {
      return true;
    }
    return false;
  },

  // Extracts color swatches from a raw code snippet (used on collapsed code chips/groups so color squares remain visible)
  extractColorSwatchesHtml: function(rawCode, absStart, scope) {
    if (!rawCode) return '';
    var swatches = '';
    var seen = {};
    var re = /(#?(?:rgb|luma)\(\s*(?:"#[0-9a-fA-F]{3,8}"|'#[0-9a-fA-F]{3,8}'|[^)\n]+)\s*\))|(["']#[0-9a-fA-F]{3,8}["'])/g;
    var m;
    while ((m = re.exec(rawCode)) !== null) {
      var tok = m[0];
      var tStart = absStart + m.index;
      var tEnd = tStart + tok.length;
      if (m[1]) {
        var cleanCall = tok.replace(/^#/, '');
        var innerHexMatch = cleanCall.match(/^rgb\(\s*["'](#[0-9a-fA-F]{3,8})["']\s*\)$/);
        var evalCol = TypstScopeEvaluator.evalExpr(cleanCall, scope);
        if (evalCol && evalCol.type === 'color') {
          var cStart = tStart;
          var cEnd = tEnd;
          var cMode = 'expr';
          var cHex = evalCol.hex || '#2563eb';
          if (innerHexMatch) {
            var qIdx = tok.indexOf(innerHexMatch[1]);
            cStart = tStart + qIdx;
            cEnd = cStart + innerHexMatch[1].length;
            cMode = 'hex';
            cHex = innerHexMatch[1];
          }
          var key = cStart + ':' + cEnd;
          if (!seen[key]) {
            seen[key] = true;
            swatches += '<span class="color-swatch" style="background:' + escapeHtml(evalCol.css) + '" data-color-start="' + cStart + '" data-color-end="' + cEnd + '" data-color-mode="' + cMode + '" data-color-hex="' + escapeHtml(cHex) + '" title="Pick color (' + escapeHtml(cHex) + ')"></span>';
          }
        }
      } else if (m[2]) {
        var hexVal = tok.slice(1, -1);
        var parsedCol = TypstScopeEvaluator.parseHexColor(hexVal);
        var hStart = tStart + 1;
        var hEnd = tEnd - 1;
        var hKey = hStart + ':' + hEnd;
        if (!seen[hKey]) {
          seen[hKey] = true;
          swatches += '<span class="color-swatch" style="background:' + escapeHtml(parsedCol.css) + '" data-color-start="' + hStart + '" data-color-end="' + hEnd + '" data-color-mode="hex" data-color-hex="' + escapeHtml(hexVal) + '" title="Pick color (' + escapeHtml(hexVal) + ')"></span>';
        }
      }
    }
    return swatches;
  },

  renderSyntaxSpan: function(rawCode, absStart, segKind, scope) {
    var kind = segKind || 'chip-inner';
    if (!rawCode) {
      return '<span class="t-run" data-seg-start="' + absStart + '" data-seg-end="' + absStart + '" data-seg-kind="' + kind + '"></span>';
    }
    var out = '';
    var re = new RegExp(this.tokenRegex.source, 'g');
    var m;
    while ((m = re.exec(rawCode)) !== null) {
      var tok = m[0];
      var tStart = absStart + m.index;
      var tEnd = tStart + tok.length;
      var cls = 't-run';
      var extraAttrs = '';
      var swatchHtml = '';

      if (m[1]) {
        cls = 'tok-comment';
      } else if (m[2]) {
        // rgb(...) or luma(...) call: place swatch directly inside parens before color argument
        var cleanFn = tok.replace(/^#/, '');
        var hexInside = cleanFn.match(/^rgb\(\s*["'](#[0-9a-fA-F]{3,8})["']\s*\)$/);
        var colObj = TypstScopeEvaluator.evalExpr(cleanFn, scope);
        if (colObj && colObj.type === 'color') {
          if (hexInside) {
            var relHexIdx = tok.indexOf(hexInside[1]);
            var hS = tStart + relHexIdx;
            var hE = hS + hexInside[1].length;
            swatchHtml =
              '<span class="color-swatch" style="background:' + escapeHtml(colObj.css) +
              '" data-color-start="' + hS + '" data-color-end="' + hE +
              '" data-color-mode="hex" data-color-hex="' + escapeHtml(hexInside[1]) +
              '" title="Pick color (' + escapeHtml(hexInside[1]) + ')"></span>';
          } else {
            swatchHtml =
              '<span class="color-swatch" style="background:' + escapeHtml(colObj.css) +
              '" data-color-start="' + tStart + '" data-color-end="' + tEnd +
              '" data-color-mode="expr" data-color-hex="' + escapeHtml(colObj.hex) +
              '" title="Pick color (' + escapeHtml(tok) + ')"></span>';
          }
        }
        var openParenIdx = tok.indexOf('(');
        var closeParenIdx = tok.lastIndexOf(')');
        if (openParenIdx !== -1 && closeParenIdx > openParenIdx) {
          var argStartIdx = openParenIdx + 1;
          while (argStartIdx < closeParenIdx && /\s/.test(tok[argStartIdx])) argStartIdx++;
          var prefixPart = tok.slice(0, argStartIdx);
          var innerPart = tok.slice(argStartIdx, closeParenIdx);
          var suffixPart = tok.slice(closeParenIdx);
          var innerCls = hexInside ? 'tok-str' : 'tok-num';

          out +=
            '<span class="tok-fn" data-seg-start="' + tStart + '" data-seg-end="' + (tStart + argStartIdx) + '" data-seg-kind="' + kind + '">' + escapeHtml(prefixPart) + '</span>' +
            swatchHtml +
            '<span class="' + innerCls + '" data-seg-start="' + (tStart + argStartIdx) + '" data-seg-end="' + (tStart + closeParenIdx) + '" data-seg-kind="' + kind + '">' + escapeHtml(innerPart) + '</span>' +
            '<span class="tok-sym" data-seg-start="' + (tStart + closeParenIdx) + '" data-seg-end="' + tEnd + '" data-seg-kind="' + kind + '">' + escapeHtml(suffixPart) + '</span>';
          continue;
        }
        cls = 'tok-fn';
      } else if (m[3]) {
        cls = 'tok-str';
        if (/^["']#[0-9a-fA-F]{3,8}["']$/.test(tok)) {
          var hexVal = tok.slice(1, -1);
          var parsedCol = TypstScopeEvaluator.parseHexColor(hexVal);
          swatchHtml = '<span class="color-swatch" style="background:' + escapeHtml(parsedCol.css) + '" data-color-start="' + (tStart + 1) + '" data-color-end="' + (tEnd - 1) + '" data-color-mode="hex" data-color-hex="' + escapeHtml(hexVal) + '" title="Pick color (' + escapeHtml(hexVal) + ')"></span>';
        }
      } else if (m[4]) {
        cls = 'tok-kw';
      } else if (m[5]) {
        cls = 'tok-fn';
      } else if (m[6] !== undefined && m[7] !== undefined) {
        var isCompound = this.isCompoundUnitExpression(rawCode, m.index, tok.length);
        cls = 'tok-num unit-scrub';
        extraAttrs =
          ' data-unit-start="' + tStart + '"' +
          ' data-unit-end="' + tEnd + '"' +
          ' data-unit-val="' + escapeHtml(m[6]) + '"' +
          ' data-unit-suffix="' + escapeHtml(m[7]) + '"' +
          (isCompound ? ' data-unit-compound="true"' : '') +
          ' title="Drag up/down to scrub (' + escapeHtml(tok) + '), hold Shift for 0.1 steps"';
      } else if (m[8]) {
        cls = 'tok-num';
      } else if (m[9]) {
        cls = 'tok-math';
      } else if (m[10]) {
        cls = 'tok-sym';
      } else if (m[12]) {
        var cleanIdent = tok.replace(/^#/, '');
        if (Object.prototype.hasOwnProperty.call(TypstScopeEvaluator.namedColors, cleanIdent)) {
          var namedHex = TypstScopeEvaluator.namedColors[cleanIdent];
          var namedCol = TypstScopeEvaluator.parseHexColor(namedHex);
          swatchHtml = '<span class="color-swatch" style="background:' + escapeHtml(namedCol.css) + '" data-color-start="' + tStart + '" data-color-end="' + tEnd + '" data-color-mode="expr" data-color-hex="' + escapeHtml(namedHex) + '" title="Pick color (' + escapeHtml(cleanIdent) + ')"></span>';
        } else if (scope && scope.vars && scope.vars[cleanIdent] && scope.vars[cleanIdent].type === 'color') {
          var varCol = scope.vars[cleanIdent];
          swatchHtml = '<span class="color-swatch" style="background:' + escapeHtml(varCol.css) + '" data-color-start="' + tStart + '" data-color-end="' + tEnd + '" data-color-mode="var" data-color-varname="' + escapeHtml(cleanIdent) + '" data-color-hex="' + escapeHtml(varCol.hex || '#2563eb') + '" title="Pick color for ' + escapeHtml(cleanIdent) + ' (' + escapeHtml(varCol.hex || '') + ')"></span>';
        }
      }

      out += swatchHtml + '<span class="' + cls + '" data-seg-start="' + tStart + '" data-seg-end="' + tEnd + '" data-seg-kind="' + kind + '"' + extraAttrs + '>' + escapeHtml(tok) + '</span>';
    }
    return out;
  }
};

function renderTypstMarkdownHtml(mdText, scope) {
  var raw = String(mdText || '').trim();
  if (!raw) return '';

  var formatInline = function(text) {
    var html = escapeHtml(text);
    html = html.replace(/`([^`\n]+)`/g, function(_m, code) {
      return '<code class="tm-md-inline-code">' + code + '</code>';
    });
    html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
    html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    return html;
  };

  var formatProse = function(prose) {
    var lines = prose.split('\n');
    var blocks = [];
    var para = [];
    var listItems = [];

    var flushPara = function() {
      if (para.length) {
        blocks.push('<p class="tm-md-p">' + formatInline(para.join(' ')) + '</p>');
        para = [];
      }
    };
    var flushList = function() {
      if (listItems.length) {
        blocks.push('<ul class="tm-md-list">' + listItems.join('') + '</ul>');
        listItems = [];
      }
    };

    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];
      var trim = ln.trim();
      if (!trim) {
        flushPara();
        flushList();
        continue;
      }
      if (/^-{3,}$/.test(trim)) {
        flushPara();
        flushList();
        blocks.push('<hr class="tm-md-hr" />');
        continue;
      }
      var hMatch = trim.match(/^(#{1,4})\s+(.+)$/);
      if (hMatch) {
        flushPara();
        flushList();
        blocks.push('<div class="tm-md-h">' + formatInline(hMatch[2]) + '</div>');
        continue;
      }
      var liMatch = trim.match(/^[-*]\s+(.+)$/);
      if (liMatch) {
        flushPara();
        listItems.push('<li>' + formatInline(liMatch[1]) + '</li>');
        continue;
      }
      flushList();
      para.push(trim);
    }
    flushPara();
    flushList();
    return blocks.join('');
  };

  var out = '';
  var fenceRe = /```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g;
  var lastIdx = 0;
  var m;
  while ((m = fenceRe.exec(raw)) !== null) {
    if (m.index > lastIdx) {
      out += formatProse(raw.slice(lastIdx, m.index));
    }
    var lang = (m[1] || '').toLowerCase();
    var codeBody = m[2].replace(/\n+$/, '');
    var highlighted = (lang === '' || lang === 'typ' || lang === 'typst' || lang === 'typc')
      ? TypstSyntaxHighlighter.renderSyntaxSpan(codeBody, 0, 'chip-inner', scope)
      : escapeHtml(codeBody);
    out += '<pre class="tm-md-code"><code>' + highlighted + '</code></pre>';
    lastIdx = m.index + m[0].length;
  }
  if (lastIdx < raw.length) {
    out += formatProse(raw.slice(lastIdx));
  }
  return out;
}

export { TypstSyntaxHighlighter, renderTypstMarkdownHtml };
```

```src/main.js
import { EditorConfig, EditorDefaults, showToast } from './config.js';
import { TypstCompletionEngine } from './completion.js';
import { TypstUniverseRegistry } from './universe.js';
import { TypstVFS } from './vfs.js';
import { TypstWYSIWYGEditor } from './editor.js';
import { TypstWasmBridge } from './wasm-bridge.js';
import './editor-input.js';
import './editor-sidebar.js';
import './styles.css';

var editor = new TypstWYSIWYGEditor({
  workspaceEl: document.getElementById('workspace'),
  scaleStageEl: document.getElementById('pageScaleStage'),
  pageEl: document.getElementById('typstPage'),
  contentEl: document.getElementById('pageContent'),
  selectionLayerEl: document.getElementById('selectionLayer'),
  caretLayerEl: document.getElementById('caretLayer'),
  hiddenInput: document.getElementById('hiddenInput'),
  sourceModeContainer: document.getElementById('sourceModeContainer')
});

editor.bindEditorEvents();
editor.render();
editor.updateResponsiveScale();

TypstCompletionEngine.onAsyncUpdate = function(allowAutoOpen) {
  editor.updateLspPopup(false, Boolean(allowAutoOpen));
};
TypstCompletionEngine.onDiagnosticsUpdate = function(diags) {
  TypstWasmBridge.setLspDiagnostics(diags);
  editor.updateSidebarPanes();
  editor.updateDebugInspector();
};
TypstWasmBridge.onUpdateCallback = function() {
  editor.render(true);
};
TypstWasmBridge.onDiagnosticsChangeCallback = function() {
  editor.updateSidebarPanes();
};
TypstWasmBridge.init(function() {
  TypstCompletionEngine.bootstrapFromWasm(TypstWasmBridge.compilerVersion);
  editor.render(false);
});
TypstUniverseRegistry.fetchRegistry(function() {
  editor.renderUniversePackageList();
});

if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(function() {
    if (editor.viewMode === 'wysiwyg') {
      editor.cursorEngine.rebuildIndex();
      editor.cursorEngine.renderSelections(editor._activeInlineCm ? [] : editor.cursors);
      editor.cursorEngine.renderCarets(editor._activeInlineCm ? [] : editor.cursors);
    }
  });
}

window.addEventListener('resize', function() {
  editor.updateResponsiveScale();
});

if (typeof ResizeObserver !== 'undefined') {
  if (editor.workspaceEl) {
    var wsResizeObserver = new ResizeObserver(function() {
      editor.updateResponsiveScale();
    });
    wsResizeObserver.observe(editor.workspaceEl);
  }
  if (editor.pageEl) {
    var pageResizeObserver = new ResizeObserver(function() {
      editor.syncScaleStageHeight();
    });
    pageResizeObserver.observe(editor.pageEl);
  }
}

// Clicking compiler badge opens Sidebar Errors Panel
document.getElementById('compilerBadge').addEventListener('click', function() {
  editor.openSidebarTab('errors');
});

// Topbar Menu Accelerators (Hover-switchable + Click-to-pin without toggling closed after hover)
var topMenuWraps = document.querySelectorAll('.menu-wrap[data-top-menu]');
var menuCloseTimer = null;
var pinnedMenuId = null;

function openMenuById(targetId) {
  clearTimeout(menuCloseTimer);
  var allMenus = document.querySelectorAll('.dropdown-menu');
  for (var i = 0; i < allMenus.length; i++) {
    allMenus[i].classList.toggle('open', allMenus[i].id === targetId);
  }
}

function closeAllMenus() {
  clearTimeout(menuCloseTimer);
  pinnedMenuId = null;
  var allMenus = document.querySelectorAll('.dropdown-menu');
  for (var i = 0; i < allMenus.length; i++) {
    allMenus[i].classList.remove('open');
  }
  var allSubs = document.querySelectorAll('.submenu-open');
  for (var s = 0; s < allSubs.length; s++) {
    allSubs[s].classList.remove('submenu-open');
  }
}

for (var mw = 0; mw < topMenuWraps.length; mw++) {
  (function(wrapEl) {
    var btn = wrapEl.querySelector('[data-menu-toggle]');
    if (!btn) return;
    var menuId = btn.getAttribute('data-menu-toggle');
    wrapEl.addEventListener('mouseenter', function() {
      clearTimeout(menuCloseTimer);
      openMenuById(menuId);
      if (pinnedMenuId !== null) {
        pinnedMenuId = menuId;
      }
    });
    wrapEl.addEventListener('mouseleave', function(e) {
      if (pinnedMenuId === menuId) return;
      var toEl = e.relatedTarget;
      if (toEl && toEl.closest && toEl.closest('.menu-wrap[data-top-menu]')) {
        return;
      }
      clearTimeout(menuCloseTimer);
      menuCloseTimer = setTimeout(function() {
        if (pinnedMenuId === null) {
          var menuEl = document.getElementById(menuId);
          if (menuEl) menuEl.classList.remove('open');
        }
      }, EditorConfig.overlays.menuHoverGraceMs);
    });
  })(topMenuWraps[mw]);
}

var submenuItems = document.querySelectorAll('.menu-item.has-submenu');
for (var sm = 0; sm < submenuItems.length; sm++) {
  (function(subEl) {
    var subTimer = null;
    subEl.addEventListener('mouseenter', function() {
      clearTimeout(subTimer);
      var siblings = subEl.parentElement ? subEl.parentElement.querySelectorAll('.menu-item.has-submenu') : [];
      for (var s = 0; s < siblings.length; s++) {
        if (siblings[s] !== subEl) siblings[s].classList.remove('submenu-open');
      }
      subEl.classList.add('submenu-open');
    });
    subEl.addEventListener('mouseleave', function() {
      clearTimeout(subTimer);
      subTimer = setTimeout(function() {
        subEl.classList.remove('submenu-open');
      }, EditorConfig.overlays.menuHoverGraceMs);
    });
  })(submenuItems[sm]);
}

// Google-Docs-Style Interactive Table Dimension Grid Pickers (Menu + Toolbar)
(function initTableGridPickers() {
  var rows = EditorConfig.overlays.tablePickerRows;
  var cols = EditorConfig.overlays.tablePickerCols;
  var pickers = document.querySelectorAll('[data-table-grid-picker]');

  for (var p = 0; p < pickers.length; p++) {
    (function(pickerEl) {
      var gridHtml = '<div class="table-grid" style="grid-template-columns:repeat(' + cols + ', 16px);">';
      for (var r = 1; r <= rows; r++) {
        for (var c = 1; c <= cols; c++) {
          gridHtml += '<div class="table-grid-cell" data-row="' + r + '" data-col="' + c + '"></div>';
        }
      }
      gridHtml += '</div><div class="table-grid-label">Insert Table</div>';
      pickerEl.innerHTML = gridHtml;

      var labelEl = pickerEl.querySelector('.table-grid-label');
      var cellEls = pickerEl.querySelectorAll('.table-grid-cell');

      function highlightGrid(hRow, hCol) {
        for (var i = 0; i < cellEls.length; i++) {
          var cr = parseInt(cellEls[i].getAttribute('data-row'), 10);
          var cc = parseInt(cellEls[i].getAttribute('data-col'), 10);
          cellEls[i].classList.toggle('active', cr <= hRow && cc <= hCol);
        }
        labelEl.textContent = hRow > 0 && hCol > 0 ? (hRow + ' × ' + hCol + ' Table') : 'Insert Table';
      }

      pickerEl.addEventListener('mouseover', function(e) {
        var cell = e.target.closest ? e.target.closest('.table-grid-cell') : null;
        if (!cell) return;
        highlightGrid(
          parseInt(cell.getAttribute('data-row'), 10),
          parseInt(cell.getAttribute('data-col'), 10)
        );
      });

      pickerEl.addEventListener('mouseleave', function() {
        highlightGrid(0, 0);
      });

      pickerEl.addEventListener('mousedown', function(e) {
        e.preventDefault();
        e.stopPropagation();
      });

      pickerEl.addEventListener('click', function(e) {
        var cell = e.target.closest ? e.target.closest('.table-grid-cell') : null;
        if (!cell) return;
        e.stopPropagation();
        var selR = parseInt(cell.getAttribute('data-row'), 10);
        var selC = parseInt(cell.getAttribute('data-col'), 10);
        var allMenus = document.querySelectorAll('.dropdown-menu');
        for (var m = 0; m < allMenus.length; m++) allMenus[m].classList.remove('open');
        var allSubs = document.querySelectorAll('.submenu-open');
        for (var s = 0; s < allSubs.length; s++) allSubs[s].classList.remove('submenu-open');
        editor.insertTable(selR, selC);
        editor.hiddenInput.focus();
      });
    })(pickers[p]);
  }

  var tbWrap = document.getElementById('toolbarTableWrap');
  var tbBtn = document.getElementById('btnToolbarTable');
  var tbDrop = document.getElementById('toolbarTableDropdown');
  if (tbWrap && tbBtn && tbDrop) {
    var tbTimer = null;
    tbWrap.addEventListener('mouseenter', function() {
      clearTimeout(tbTimer);
      openMenuById('toolbarTableDropdown');
    });
    tbWrap.addEventListener('mouseleave', function() {
      clearTimeout(tbTimer);
      tbTimer = setTimeout(function() {
        tbDrop.classList.remove('open');
      }, EditorConfig.overlays.menuHoverGraceMs);
    });
    tbBtn.addEventListener('click', function(e) {
      e.stopPropagation();
      tbDrop.classList.toggle('open');
    });
  }
})();

document.addEventListener('click', function(e) {
  var subTrigger = e.target.closest ? e.target.closest('.has-submenu') : null;
  if (subTrigger && !e.target.closest('[data-action]')) {
    e.stopPropagation();
    subTrigger.classList.toggle('submenu-open');
    return;
  }

  var menuBtn = e.target.closest ? e.target.closest('[data-menu-toggle]') : null;
  if (menuBtn) {
    e.stopPropagation();
    var targetId = menuBtn.getAttribute('data-menu-toggle');
    var targetMenu = document.getElementById(targetId);
    if (pinnedMenuId === targetId && targetMenu && targetMenu.classList.contains('open')) {
      closeAllMenus();
    } else {
      pinnedMenuId = targetId;
      openMenuById(targetId);
    }
    return;
  }

  closeAllMenus();
});

// Toolbar & Menu Action Buttons
document.addEventListener('click', function(e) {
  var actBtn = e.target.closest ? e.target.closest('[data-action]') : null;
  if (actBtn) {
    var act = actBtn.getAttribute('data-action');
    closeAllMenus();
    editor.executeAction(act);
    if (editor.viewMode === 'wysiwyg' && !editor._activeInlineCm) {
      editor.hiddenInput.focus();
    }
  }
});

// Formatbar Dropdowns (Block Style & Font Size)
var blockStyleSelect = document.getElementById('blockStyleSelect');
if (blockStyleSelect) {
  blockStyleSelect.addEventListener('change', function() {
    var val = blockStyleSelect.value;
    if (val) editor.executeAction(val);
    if (editor.viewMode === 'wysiwyg' && !editor._activeInlineCm) {
      editor.hiddenInput.focus();
    }
  });
}
var fontSizeSelect = document.getElementById('fontSizeSelect');
if (fontSizeSelect) {
  fontSizeSelect.addEventListener('change', function() {
    var val = fontSizeSelect.value;
    if (val) {
      editor.executeAction('set-font-size', val);
      fontSizeSelect.value = '';
    }
    if (editor.viewMode === 'wysiwyg' && !editor._activeInlineCm) {
      editor.hiddenInput.focus();
    }
  });
}

// Sidebar Toggle & Tab Switching
document.getElementById('btnToggleSidebar').addEventListener('click', function() {
  editor.toggleSidebar();
});

document.querySelector('.sidebar-tabs').addEventListener('click', function(e) {
  var tabBtn = e.target.closest ? e.target.closest('[data-side-tab]') : null;
  if (!tabBtn) return;
  var tabName = tabBtn.getAttribute('data-side-tab');
  editor.openSidebarTab(tabName);
});

// Sidebar Page Thumbnails: Cmd+Select / Shift+Select multi-page export + Click-to-jump
document.getElementById('sidePane-thumbs').addEventListener('click', function(e) {
  var exportBtn = e.target.closest ? e.target.closest('[data-export-selected]') : null;
  if (exportBtn) {
    e.stopPropagation();
    var mode = exportBtn.getAttribute('data-export-selected');
    if (mode === 'clear') {
      editor.selectedThumbPages.clear();
      editor.lastSelectedThumbPage = null;
      editor.updateThumbSelectionUi();
    } else {
      editor.exportSelectedPages(mode);
    }
    return;
  }

  var card = e.target.closest ? e.target.closest('[data-thumb-page]') : null;
  if (!card) return;
  var pageIdx = parseInt(card.getAttribute('data-thumb-page'), 10);

  if (e.shiftKey) {
    e.preventDefault();
    var anchorIdx = editor.lastSelectedThumbPage !== null ? editor.lastSelectedThumbPage : editor.getActivePageIndex();
    var minP = Math.min(anchorIdx, pageIdx);
    var maxP = Math.max(anchorIdx, pageIdx);
    for (var p = minP; p <= maxP; p++) {
      editor.selectedThumbPages.add(p);
    }
    editor.lastSelectedThumbPage = pageIdx;
    editor.updateThumbSelectionUi();
    return;
  }

  if (e.metaKey || e.ctrlKey) {
    e.preventDefault();
    if (editor.selectedThumbPages.size === 0 && editor.lastSelectedThumbPage !== null && editor.lastSelectedThumbPage !== pageIdx) {
      editor.selectedThumbPages.add(editor.lastSelectedThumbPage);
    }
    if (editor.selectedThumbPages.has(pageIdx)) {
      editor.selectedThumbPages.delete(pageIdx);
    } else {
      editor.selectedThumbPages.add(pageIdx);
    }
    editor.lastSelectedThumbPage = pageIdx;
    editor.updateThumbSelectionUi();
    return;
  }

  editor.selectedThumbPages.clear();
  editor.selectedThumbPages.add(pageIdx);
  editor.lastSelectedThumbPage = pageIdx;

  var starts = editor.getPageStartOffsets();
  var targetOffset = starts[pageIdx] !== undefined ? starts[pageIdx] : 0;
  editor.jumpToSourceLocation(targetOffset, TypstVFS.activeFile);
});

// Sidebar Outline Jump + Quick File Switch / New .typ File Creation
document.getElementById('sidePane-outline').addEventListener('click', function(e) {
  var newBtn = e.target.closest ? e.target.closest('#btnOutlineNewFile') : null;
  if (newBtn) {
    e.stopPropagation();
    editor.promptNewFileModal();
    return;
  }
  var switchPill = e.target.closest ? e.target.closest('[data-vfs-switch]') : null;
  if (switchPill) {
    editor.switchToFile(switchPill.getAttribute('data-vfs-switch'));
    return;
  }
  var item = e.target.closest ? e.target.closest('[data-outline-offset]') : null;
  if (item) {
    var off = parseInt(item.getAttribute('data-outline-offset'), 10);
    editor.jumpToSourceLocation(off, TypstVFS.activeFile);
  }
});

// Sidebar Errors Panel Click-to-Jump
document.getElementById('sidePane-errors').addEventListener('click', function(e) {
  var errCard = e.target.closest ? e.target.closest('[data-err-jump-offset]') : null;
  if (!errCard) return;
  var off = parseInt(errCard.getAttribute('data-err-jump-offset') || '0', 10);
  var file = errCard.getAttribute('data-err-jump-file') || TypstVFS.activeFile;
  editor.jumpToSourceLocation(off, file);
});

// Workspace File Tree Switch & Download
document.getElementById('fileTreeList').addEventListener('click', function(e) {
  var dlBtn = e.target.closest ? e.target.closest('[data-vfs-download]') : null;
  if (dlBtn) {
    e.stopPropagation();
    var dlName = dlBtn.getAttribute('data-vfs-download');
    var entry = TypstVFS.getFile(dlName);
    if (entry) {
      editor.downloadBlob(new Blob([entry.content], { type: 'text/plain;charset=utf-8' }), entry.name);
    }
    return;
  }
  var row = e.target.closest ? e.target.closest('[data-vfs-file]') : null;
  if (row) {
    var fname = row.getAttribute('data-vfs-file');
    var fObj = TypstVFS.getFile(fname);
    if (fObj && fObj.kind === 'text') {
      editor.switchToFile(fname);
    } else if (fObj && fObj.kind === 'image') {
      editor.insertTextAtCursors('#image("' + fname + '", width: ' + EditorConfig.files.defaultImageWidth + ')');
    }
  }
});

document.getElementById('btnSideOpenFolder').addEventListener('click', function() {
  editor.executeAction('open-folder');
});

document.getElementById('btnSideUploadFile').addEventListener('click', function() {
  var up = document.getElementById('fileUploadInput');
  up.onchange = async function() {
    for (var i = 0; i < up.files.length; i++) {
      var f = up.files[i];
      var kind = TypstVFS.detectFileKind(f, f.type);
      if (kind === 'image') {
        var buf = await f.arrayBuffer();
        var dUrl = await new Promise(function(res) {
          var r = new FileReader();
          r.onload = function() { res(r.result); };
          r.readAsDataURL(f);
        });
        TypstVFS.putFile(f.name, dUrl, 'image', null, f.type, new Uint8Array(buf));
      } else {
        var t = await f.text();
        TypstVFS.putFile(f.name, t, 'text', null, f.type);
      }
    }
    TypstCompletionEngine.syncAllWorkspaceFiles().catch(function(err) {
      console.warn('Tinymist upload sync error:', err);
    });
    editor.render();
    editor.updateSidebarPanes();
    showToast('Uploaded file(s)');
  };
  up.click();
});

document.getElementById('btnSideNewFile').addEventListener('click', function() {
  editor.promptNewFileModal();
});

// New File Modal Events
document.getElementById('btnCancelNewFile').addEventListener('click', function() {
  document.getElementById('newFileModal').classList.remove('open');
});
document.getElementById('btnConfirmNewFile').addEventListener('click', function() {
  var inp = document.getElementById('newFileNameInput');
  document.getElementById('newFileModal').classList.remove('open');
  editor.createNewWorkspaceFile(inp ? inp.value : '');
});
document.getElementById('newFileNameInput').addEventListener('keydown', function(e) {
  if (e.key === 'Enter') {
    e.preventDefault();
    var inp = document.getElementById('newFileNameInput');
    document.getElementById('newFileModal').classList.remove('open');
    editor.createNewWorkspaceFile(inp ? inp.value : '');
  } else if (e.key === 'Escape') {
    document.getElementById('newFileModal').classList.remove('open');
  }
});

// Typst Universe Live Search & Sync
document.getElementById('pkgSearchInput').addEventListener('input', function() {
  editor.renderUniversePackageList();
});

document.getElementById('btnRefreshUniverse').addEventListener('click', function() {
  TypstUniverseRegistry.fetchRegistry(function() {
    editor.renderUniversePackageList();
  });
});

document.getElementById('pkgInstalledList').addEventListener('click', function(e) {
  var row = e.target.closest ? e.target.closest('[data-pkg-insert]') : null;
  if (row) {
    var spec = row.getAttribute('data-pkg-insert');
    editor.pushUndo();
    editor.rawSource = '#import "' + spec + '": *\n' + editor.rawSource;
    editor.render();
    showToast('Imported ' + spec);
  }
});

// Image Paste Modal Buttons
document.getElementById('btnCancelImagePaste').addEventListener('click', function() {
  editor.pendingImageDataUrl = null;
  document.getElementById('imagePasteModal').classList.remove('open');
});
document.getElementById('btnConfirmImagePaste').addEventListener('click', function() {
  editor.confirmImagePasteUpload();
});
document.getElementById('imagePasteNameInput').addEventListener('keydown', function(e) {
  if (e.key === 'Enter') {
    e.preventDefault();
    editor.confirmImagePasteUpload();
  } else if (e.key === 'Escape') {
    document.getElementById('imagePasteModal').classList.remove('open');
  }
});

// Debug Drawer Close & Tabs
document.getElementById('btnCloseDebug').addEventListener('click', function() {
  document.getElementById('debugDrawer').classList.remove('open');
  editor.updateResponsiveScale();
});
document.querySelector('.debug-tabs').addEventListener('click', function(e) {
  var btn = e.target.closest ? e.target.closest('[data-debug-tab]') : null;
  if (!btn) return;
  var t = btn.getAttribute('data-debug-tab');
  var tabs = document.querySelectorAll('.debug-tab');
  var panes = document.querySelectorAll('.debug-pane');
  for (var i = 0; i < tabs.length; i++) tabs[i].classList.toggle('active', tabs[i] === btn);
  for (var j = 0; j < panes.length; j++) panes[j].classList.toggle('active', panes[j].id === 'dbgPane-' + t);
});

window.TypstSDK = {
  config: EditorConfig,
  defaults: EditorDefaults,
  editor: editor,
  wasm: TypstWasmBridge,
  vfs: TypstVFS,
  universe: TypstUniverseRegistry,
  completion: TypstCompletionEngine
};

export { editor };
```

```src/scope.js
// *************************************************************************/
// Extracted from new.html lines 3054-3313.

/*************************************************************************
 * 6. TYPST SCOPE & COLOR-SPACE EVALUATOR (RGB, Luma, Oklch, CMYK, Named)
 *************************************************************************/
var TypstScopeEvaluator = {
  namedColors: {
    black: '#000000', white: '#ffffff', red: '#ff4136', blue: '#0074d9',
    green: '#2ecc40', gray: '#aaaaaa', silver: '#dddddd', navy: '#001f3f',
    aqua: '#7fdbff', teal: '#39cccc', olive: '#3d9970', lime: '#01ff70',
    yellow: '#ffdc00', orange: '#ff851b', maroon: '#85144b', fuchsia: '#f012be',
    purple: '#b10dc9'
  },

  createScope: function() {
    var vars = {};
    var names = Object.keys(this.namedColors);
    for (var i = 0; i < names.length; i++) {
      var k = names[i];
      vars[k] = this.parseHexColor(this.namedColors[k]);
    }
    return {
      vars: vars,
      fns: {},
      setRules: {
        par: {},
        text: {},
        page: {},
        heading: {}
      }
    };
  },
  rgbToHex: function(r, g, b) {
    var toHex = function(n) {
      var h = Math.max(0, Math.min(255, Math.round(n || 0))).toString(16);
      return h.length === 1 ? '0' + h : h;
    };
    return '#' + toHex(r) + toHex(g) + toHex(b);
  },

  parseHexColor: function(hex) {
    var clean = String(hex || '').replace(/^#/, '').trim();
    var r = 0, g = 0, b = 0, a = 1;
    if (clean.length === 3 || clean.length === 4) {
      r = parseInt(clean[0] + clean[0], 16);
      g = parseInt(clean[1] + clean[1], 16);
      b = parseInt(clean[2] + clean[2], 16);
      if (clean.length === 4) a = +(parseInt(clean[3] + clean[3], 16) / 255).toFixed(3);
    } else if (clean.length >= 6) {
      r = parseInt(clean.slice(0, 2), 16);
      g = parseInt(clean.slice(2, 4), 16);
      b = parseInt(clean.slice(4, 6), 16);
      if (clean.length === 8) a = +(parseInt(clean.slice(6, 8), 16) / 255).toFixed(3);
    }
    return {
      type: 'color',
      r: r || 0, g: g || 0, b: b || 0, a: isNaN(a) ? 1 : a,
      hex: this.rgbToHex(r, g, b),
      css: a < 1 ? 'rgba(' + r + ', ' + g + ', ' + b + ', ' + a + ')' : 'rgb(' + r + ', ' + g + ', ' + b + ')'
    };
  },

  isTruthy: function(valObj) {
    if (!valObj) return false;
    if (valObj.type === 'boolean') return !!valObj.value;
    if (valObj.value === false || valObj.value === 'false' || valObj.value === 'none' || valObj.value === 0 || valObj.value === '0') return false;
    return Boolean(valObj.value !== undefined ? valObj.value : valObj.css);
  },

  evalCondition: function(condStr, scope) {
    var c = String(condStr || '').trim();
    if (!c) return false;
    if (c.indexOf('not ') === 0) {
      return !this.evalCondition(c.slice(4), scope);
    }
    var cmpMatch = c.match(/^(.+?)\s*(==|!=|>=|<=|>|<)\s*(.+)$/);
    if (cmpMatch) {
      var left = this.evalExpr(cmpMatch[1], scope);
      var op = cmpMatch[2];
      var right = this.evalExpr(cmpMatch[3], scope);
      var lv = left && left.value !== undefined ? left.value : (left ? left.css : '');
      var rv = right && right.value !== undefined ? right.value : (right ? right.css : '');
      var ln = parseFloat(lv), rn = parseFloat(rv);
      var bothNum = !isNaN(ln) && !isNaN(rn);
      if (op === '==') return bothNum ? ln === rn : String(lv) === String(rv);
      if (op === '!=') return bothNum ? ln !== rn : String(lv) !== String(rv);
      if (op === '>=') return (bothNum ? ln : String(lv)) >= (bothNum ? rn : String(rv));
      if (op === '<=') return (bothNum ? ln : String(lv)) <= (bothNum ? rn : String(rv));
      if (op === '>') return (bothNum ? ln : String(lv)) > (bothNum ? rn : String(rv));
      if (op === '<') return (bothNum ? ln : String(lv)) < (bothNum ? rn : String(rv));
    }
    return this.isTruthy(this.evalExpr(c, scope));
  },

  evalExpr: function(rawExpr, scope) {
    if (!rawExpr) return { type: 'string', value: '', css: '' };
    var expr = rawExpr.trim();

    if (expr === 'true' || expr === 'false') {
      return { type: 'boolean', value: expr === 'true', css: expr };
    }

    // Procedural conditional expression: if cond { branchA } else { branchB }
    var ifMatch = expr.match(/^if\s+([^{]+)\{\s*([\s\S]*?)\s*\}(?:\s*else\s*\{\s*([\s\S]*?)\s*\})?$/);
    if (ifMatch) {
      var condVal = this.evalCondition(ifMatch[1], scope);
      var chosenBranch = condVal ? ifMatch[2] : (ifMatch[3] !== undefined ? ifMatch[3] : '');
      return this.evalExpr(chosenBranch, scope);
    }

    var methodMatch = expr.match(/^(.+?)\.(transparentize|lighten|darken|opacify)\(\s*([^)]+)\s*\)$/);
    if (methodMatch) {
      var baseVal = this.evalExpr(methodMatch[1], scope);
      var method = methodMatch[2];
      var argRaw = parseFloat(methodMatch[3]);
      var ratio = isNaN(argRaw) ? 0 : Math.max(0, Math.min(100, argRaw)) / 100;
      if (baseVal && baseVal.type === 'color') {
        var r = baseVal.r, g = baseVal.g, b = baseVal.b, a = baseVal.a;
        if (method === 'transparentize') a = +(Math.max(0, a * (1 - ratio))).toFixed(3);
        else if (method === 'opacify') a = +(Math.min(1, a + (1 - a) * ratio)).toFixed(3);
        else if (method === 'lighten') {
          r = Math.round(r + (255 - r) * ratio);
          g = Math.round(g + (255 - g) * ratio);
          b = Math.round(b + (255 - b) * ratio);
        } else if (method === 'darken') {
          r = Math.round(r * (1 - ratio));
          g = Math.round(g * (1 - ratio));
          b = Math.round(b * (1 - ratio));
        }
        return {
          type: 'color',
          r: r, g: g, b: b, a: a,
          hex: this.rgbToHex(r, g, b),
          css: a < 1 ? 'rgba(' + r + ', ' + g + ', ' + b + ', ' + a + ')' : 'rgb(' + r + ', ' + g + ', ' + b + ')'
        };
      }
    }

    var rgbHexMatch = expr.match(/^rgb\(\s*["']([^"']+)["']\s*\)$/);
    if (rgbHexMatch) return this.parseHexColor(rgbHexMatch[1]);

    var rgbComponentsMatch = expr.match(/^rgb\(\s*(\d+%?)\s*,\s*(\d+%?)\s*,\s*(\d+%?)(?:\s*,\s*(\d+%?))?\s*\)$/);
    if (rgbComponentsMatch) {
      var parseComp = function(s) {
        return s.endsWith('%') ? Math.round(parseFloat(s) * 2.55) : parseInt(s, 10);
      };
      var rc = parseComp(rgbComponentsMatch[1]);
      var gc = parseComp(rgbComponentsMatch[2]);
      var bc = parseComp(rgbComponentsMatch[3]);
      var ac = rgbComponentsMatch[4]
        ? (rgbComponentsMatch[4].endsWith('%') ? parseFloat(rgbComponentsMatch[4]) / 100 : parseInt(rgbComponentsMatch[4], 10) / 255)
        : 1;
      return {
        type: 'color',
        r: rc, g: gc, b: bc, a: +ac.toFixed(3),
        hex: this.rgbToHex(rc, gc, bc),
        css: ac < 1 ? 'rgba(' + rc + ', ' + gc + ', ' + bc + ', ' + ac.toFixed(3) + ')' : 'rgb(' + rc + ', ' + gc + ', ' + bc + ')'
      };
    }

    var lumaMatch = expr.match(/^luma\(\s*(\d+%?)\s*\)$/);
    if (lumaMatch) {
      var lv = lumaMatch[1].endsWith('%') ? Math.round(parseFloat(lumaMatch[1]) * 2.55) : parseInt(lumaMatch[1], 10);
      return {
        type: 'color',
        r: lv, g: lv, b: lv, a: 1,
        hex: this.rgbToHex(lv, lv, lv),
        css: 'rgb(' + lv + ', ' + lv + ', ' + lv + ')'
      };
    }

    if (expr.indexOf('+') !== -1 && !/^["']/.test(expr)) {
      var parts = expr.split('+');
      var allNumeric = true;
      var numSum = 0;
      var hasColorOrStroke = false;
      var thickness = '1pt';
      var colorCss = '#000000';

      for (var i = 0; i < parts.length; i++) {
        var p = parts[i].trim();
        if (/^-?\d+(?:\.\d+)?$/.test(p)) {
          numSum += parseFloat(p);
        } else {
          allNumeric = false;
          if (/^-?\d+(?:\.\d+)?(?:pt|px|em|mm|cm|in)$/.test(p)) {
            thickness = p;
            hasColorOrStroke = true;
          } else {
            var ev = this.evalExpr(p, scope);
            if (ev && ev.type === 'color') {
              colorCss = ev.css;
              hasColorOrStroke = true;
            }
          }
        }
      }
      if (allNumeric) {
        return { type: 'number', value: String(numSum), css: String(numSum) };
      }
      if (hasColorOrStroke) {
        return { type: 'stroke', thickness: thickness, color: colorCss, css: thickness + ' solid ' + colorCss };
      }
    }

    if ((expr.startsWith('"') && expr.endsWith('"')) || (expr.startsWith("'") && expr.endsWith("'"))) {
      var s = expr.slice(1, -1);
      return { type: 'string', value: s, css: s };
    }

    var cleanIdent = expr.replace(/^#/, '');
    if (scope && scope.vars && Object.prototype.hasOwnProperty.call(scope.vars, cleanIdent)) {
      return scope.vars[cleanIdent];
    }

    if (/^-?\d+(?:\.\d+)?(?:pt|px|em|%|mm|cm|in)$/.test(expr)) {
      return { type: 'length', value: expr, css: expr };
    }

    if (/^-?\d+(?:\.\d+)?$/.test(expr)) {
      return { type: 'number', value: expr, css: expr };
    }

    return { type: 'raw', value: expr, css: expr };
  },

  applySetRule: function(targetFn, parsedArgs, scope) {
    if (!scope || !scope.setRules || !targetFn || !parsedArgs) return;
    if (!scope.setRules[targetFn]) scope.setRules[targetFn] = {};
    var rules = scope.setRules[targetFn];
    if (parsedArgs._namedList) {
      for (var i = 0; i < parsedArgs._namedList.length; i++) {
        var nm = parsedArgs._namedList[i];
        rules[nm.key] = this.evalExpr(nm.valRaw, scope);
      }
    }
    if (targetFn === 'align' && parsedArgs._pos && parsedArgs._pos[0]) {
      rules.alignment = parsedArgs._pos[0];
    }
  },

  parseArgsAndCells: function(argsStr, argsStartOffset, scope) {
    var result = { _pos: [], _cells: [], _quotedStrings: [], _nestedCalls: [], _namedList: [] };
    if (!argsStr || !argsStr.trim()) return result;

    var items = [];
    var depthParen = 0, depthBracket = 0, depthBrace = 0, inQuote = null;
    var itemStart = 0;

    for (var i = 0; i < argsStr.length; i++) {
      var ch = argsStr[i];
      if (inQuote) {
        if (ch === '\\') { i++; continue; }
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '(') depthParen++;
      else if (ch === ')') depthParen = Math.max(0, depthParen - 1);
      else if (ch === '[') depthBracket++;
      else if (ch === ']') depthBracket = Math.max(0, depthBracket - 1);
      else if (ch === '{') depthBrace++;
      else if (ch === '}') depthBrace = Math.max(0, depthBrace - 1);
      else if (ch === ',' && depthParen === 0 && depthBracket === 0 && depthBrace === 0) {
        items.push({ raw: argsStr.slice(itemStart, i), relStart: itemStart, relEnd: i });
        itemStart = i + 1;
      }
    }
    if (itemStart <= argsStr.length) {
      var tail = argsStr.slice(itemStart);
      if (tail.trim()) items.push({ raw: tail, relStart: itemStart, relEnd: argsStr.length });
    }

    for (var j = 0; j < items.length; j++) {
      var it = items[j];
      var trimmed = it.raw.trim();
      var leadWs = it.raw.indexOf(trimmed);
      var absStart = argsStartOffset + it.relStart + leadWs;
      var absEnd = absStart + trimmed.length;

      if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
        result._cells.push({
          openBracket: absStart,
          bodyStart: absStart + 1,
          bodyEnd: absEnd - 1,
          closeBracket: absEnd
        });
        continue;
      }

      var colonIdx = -1;
      var dp = 0, db = 0, q = null;
      for (var k = 0; k < trimmed.length; k++) {
        var c = trimmed[k];
        if (q) {
          if (c === '\\') { k++; continue; }
          if (c === q) q = null;
        } else if (c === '"' || c === "'") q = c;
        else if (c === '(') dp++;
        else if (c === ')') dp = Math.max(0, dp - 1);
        else if (c === '[') db++;
        else if (c === ']') db = Math.max(0, db - 1);
        else if (c === ':' && dp === 0 && db === 0) {
          colonIdx = k;
          break;
        }
      }

      if (colonIdx !== -1) {
        var key = trimmed.slice(0, colonIdx).trim();
        var valRaw = trimmed.slice(colonIdx + 1).trim();
        result[key] = this.evalExpr(valRaw, scope);
        result[key + '_raw'] = valRaw;
        result._namedList.push({ key: key, raw: trimmed, valRaw: valRaw });
      } else {
        var ev = this.evalExpr(trimmed, scope);
        ev.absStart = absStart;
        ev.absEnd = absEnd;
        ev.raw = trimmed;
        result._pos.push(ev);

        if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
          result._quotedStrings.push({
            quoteStart: absStart,
            textStart: absStart + 1,
            textEnd: absEnd - 1,
            quoteEnd: absEnd,
            text: trimmed.slice(1, -1)
          });
        }

        var nestedMatch = trimmed.match(/^#?([a-zA-Z_][a-zA-Z0-9_-]*)\(([\s\S]*)\)$/);
        if (nestedMatch) {
          var nFn = nestedMatch[1];
          var openP = trimmed.indexOf('(');
          var nArgsStart = absStart + openP + 1;
          var nArgsParsed = this.parseArgsAndCells(nestedMatch[2], nArgsStart, scope);
          result._nestedCalls.push({
            fnName: nFn,
            callStart: absStart,
            callEnd: absEnd,
            args: nArgsParsed
          });
        }
      }
    }
    return result;
  }
};

export { TypstScopeEvaluator };
```

```src/styles.css
:root {
    --bg-canvas: #f7f7f5;
    --bg-page: #ffffff;
    --bg-surface: #ffffff;
    --bg-subtle: #f1f1ef;
    --bg-hover: #ebebea;
    --border-subtle: #e6e6e4;
    --border-strong: #d4d4d0;
    --text-main: #191919;
    --text-muted: #6b6b6b;
    --text-faint: #9b9b97;
    --accent: #191919;
    --focus-ring: #2563eb;
    --selection-bg: rgba(37, 99, 235, 0.18);
    --pill-bg: rgba(25, 25, 25, 0.045);
    --pill-border: rgba(25, 25, 25, 0.13);
    --pill-text: #2f2f2f;
    --chip-font-size: 11.5px;
    --chip-line-height: 1.35;
    --font-serif:
        "Libertinus Serif", "Linux Libertine", "Georgia",
        "Times New Roman", serif;
    --font-math:
        "Libertinus Math", "Cambria Math", "Latin Modern Math",
        serif;
    --font-mono:
        "JetBrains Mono", "Fira Code", "SFMono-Regular", Consolas,
        monospace;
    --font-sans:
        "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI",
        Roboto, sans-serif;
}

* {
    box-sizing: border-box;
}

html,
body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    background: var(--bg-canvas);
    color: var(--text-main);
    font-family: var(--font-sans);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
}

/* Top Toolbar */
.topbar {
    min-height: 40px;
    background: var(--bg-surface);
    border-bottom: 1px solid var(--border-subtle);
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 4px 8px;
    gap: 6px;
    user-select: none;
    z-index: 40;
    position: relative;
}

.topbar-left,
.topbar-right {
    display: flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
    z-index: 2;
}

.topbar-center {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 2px;
    flex: 1;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
}

.topbar-center::-webkit-scrollbar {
    display: none;
}

.tb-compact {
    min-width: 22px !important;
    padding: 0 4px !important;
}

.tb-btn-label {
    font-size: 11px;
    font-weight: 500;
}

.brand {
    font-weight: 600;
    font-size: 12.5px;
    color: var(--text-main);
    padding: 4px 6px;
    border-radius: 5px;
    display: flex;
    align-items: center;
    gap: 6px;
    letter-spacing: -0.01em;
}

.brand-dot {
    width: 7px;
    height: 7px;
    border-radius: 2px;
    background: var(--text-main);
}

.brand-dot.ready {
    background: #10b981;
}

.doc-filename {
    font-weight: 400;
    color: var(--text-muted);
    font-size: 12px;
}

.tb-btn {
    background: transparent;
    border: 1px solid transparent;
    border-radius: 5px;
    height: 28px;
    min-width: 28px;
    padding: 0 6px;
    font-size: 12px;
    font-family: var(--font-sans);
    color: var(--text-main);
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    transition: background 0.08s ease;
}

.tb-btn svg {
    width: 15px;
    height: 15px;
    stroke: currentColor;
    stroke-width: 1.75;
    fill: none;
    stroke-linecap: round;
    stroke-linejoin: round;
    flex-shrink: 0;
}

.tb-btn:hover {
    background: var(--bg-subtle);
}

.tb-btn.active {
    background: var(--bg-hover);
    color: var(--text-main);
    font-weight: 500;
}

.tb-sep {
    width: 1px;
    height: 16px;
    background: var(--border-subtle);
    margin: 0 3px;
}

/* Menu Accelerators Dropdowns (With Generous Hover Bridge Tolerance) */
.menu-wrap {
    position: relative;
    display: inline-flex;
}

.dropdown-menu {
    position: absolute;
    top: calc(100% + 2px);
    left: 0;
    min-width: 196px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: 7px;
    box-shadow:
        0 8px 24px rgba(15, 23, 42, 0.08),
        0 1px 3px rgba(15, 23, 42, 0.05);
    padding: 4px;
    display: none;
    flex-direction: column;
    z-index: 100;
}

/* Invisible bridge above dropdown so moving mouse from button to menu never loses hover */
.dropdown-menu::before {
    content: "";
    position: absolute;
    top: -10px;
    left: -8px;
    right: -8px;
    height: 12px;
}

.dropdown-menu.align-right {
    left: auto;
    right: 0;
}

.dropdown-menu.open {
    display: flex;
}

.menu-item {
    position: relative;
    background: transparent;
    border: none;
    border-radius: 5px;
    padding: 6px 10px 6px 26px;
    font-size: 12px;
    font-family: var(--font-sans);
    color: var(--text-main);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    text-align: left;
    width: 100%;
}

.menu-item:hover,
.menu-item.has-submenu.submenu-open {
    background: var(--bg-subtle);
}

.menu-item.active {
    background: rgba(37, 99, 235, 0.08);
    color: #1d4ed8;
    font-weight: 500;
}

.menu-item.active::before {
    content: "✓";
    position: absolute;
    left: 9px;
    top: 50%;
    transform: translateY(-50%);
    font-size: 11px;
    font-weight: 600;
    line-height: 1;
    color: #2563eb;
}

.submenu-caret {
    font-size: 10px;
    color: var(--text-faint);
}

.dropdown-submenu {
    position: absolute;
    top: -4px;
    left: calc(100% + 2px);
    min-width: 180px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: 7px;
    box-shadow:
        0 8px 24px rgba(15, 23, 42, 0.08),
        0 1px 3px rgba(15, 23, 42, 0.05);
    padding: 4px;
    display: none;
    flex-direction: column;
    z-index: 110;
}

/* Invisible hover bridge on left & top/bottom of submenu for diagonal mouse travel */
.dropdown-submenu::before {
    content: "";
    position: absolute;
    top: -14px;
    bottom: -14px;
    left: -16px;
    width: 20px;
}

.menu-item.has-submenu:hover > .dropdown-submenu,
.menu-item.has-submenu.submenu-open > .dropdown-submenu {
    display: flex;
}

.menu-kbd {
    font-family: var(--font-sans);
    font-size: 11px;
    color: var(--text-faint);
}

.menu-divider {
    height: 1px;
    background: var(--border-subtle);
    margin: 3px 0;
}

.perf-badge,
.zoom-badge,
.compiler-badge {
    font-family: var(--font-mono);
    font-size: 10.5px;
    color: var(--text-muted);
    background: var(--bg-subtle);
    border: 1px solid var(--border-subtle);
    padding: 2px 6px;
    border-radius: 4px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    white-space: nowrap;
}

.compiler-badge {
    min-width: 24px;
    height: 22px;
}

.compiler-badge.wasm-idle {
    visibility: hidden;
    pointer-events: none;
}

.compiler-badge.wasm-loading {
    visibility: visible;
    background: transparent;
    border-color: transparent;
    padding: 2px 4px;
    color: var(--text-muted);
}

.wasm-spinner {
    animation: wasmSpin 0.75s linear infinite;
    display: block;
}

@keyframes wasmSpin {
    from {
        transform: rotate(0deg);
    }
    to {
        transform: rotate(360deg);
    }
}

.compiler-badge.wasm-live {
    visibility: hidden;
    pointer-events: none;
}

.compiler-badge.has-err {
    visibility: visible;
    color: #b91c1c;
    background: #fef2f2;
    border-color: #fecaca;
    cursor: pointer;
}
/* Main Layout & Slim Toggleable Left Sidebar */
.main-area {
    display: flex;
    width: 100%;
    flex: 1;
    min-height: 0;
    position: relative;
}

.left-sidebar {
    width: 232px;
    height: 100%;
    background: var(--bg-surface);
    border-right: 1px solid var(--border-subtle);
    display: none;
    flex-direction: column;
    z-index: 30;
    user-select: none;
    flex-shrink: 0;
}

.left-sidebar.open {
    display: flex;
}

.sidebar-tabs {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    border-bottom: 1px solid var(--border-subtle);
    padding: 3px;
    gap: 2px;
    background: var(--bg-canvas);
}

.sidebar-tab {
    background: transparent;
    border: none;
    border-radius: 4px;
    padding: 4px 2px;
    font-size: 10px;
    font-weight: 500;
    color: var(--text-muted);
    cursor: pointer;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
}

.sidebar-tab:hover {
    color: var(--text-main);
    background: var(--bg-subtle);
}

.sidebar-tab.active {
    color: var(--text-main);
    background: var(--bg-surface);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.05);
}

.sidebar-pane {
    display: none;
    flex: 1;
    overflow-y: auto;
    padding: 8px;
}

.sidebar-pane.active {
    display: flex;
    flex-direction: column;
    gap: 8px;
}

/* Sticky Multi-Page Export Bar & Full-Width Typst SVG Page Thumbnails */
#sidePane-thumbs.active {
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: stretch;
    width: 100%;
}

.thumbs-sticky-export {
    position: sticky;
    top: -8px;
    z-index: 15;
    background: var(--bg-surface);
    border-bottom: 1px solid var(--border-subtle);
    margin: -8px -8px 2px -8px;
    padding: 6px 8px;
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 10.5px;
    font-weight: 600;
    color: var(--text-main);
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.04);
}

.thumbs-export-actions {
    display: flex;
    align-items: center;
    gap: 4px;
}

.thumbs-export-btn {
    flex: 1;
    text-align: center;
    padding: 3px 5px !important;
    font-size: 10.5px !important;
}

.thumb-card {
    width: 100%;
    border: 1px solid var(--border-subtle);
    border-radius: 5px;
    background: var(--bg-canvas);
    padding: 5px;
    cursor: pointer;
    transition:
        border-color 0.12s,
        box-shadow 0.12s,
        background 0.12s;
    display: flex;
    flex-direction: column;
    align-items: stretch;
}

.thumb-card:hover,
.thumb-card.active {
    border-color: var(--focus-ring);
    box-shadow: 0 0 0 1px rgba(37, 99, 235, 0.2);
}

.thumb-card.selected {
    border-color: #2563eb;
    background: rgba(37, 99, 235, 0.08);
    box-shadow: 0 0 0 1.5px rgba(37, 99, 235, 0.35);
}

.thumb-preview {
    width: 100%;
    background: #ffffff;
    border: 1px solid var(--border-subtle);
    border-radius: 3px;
    overflow: hidden;
    display: block;
    pointer-events: none;
}

.thumb-preview svg {
    width: 100% !important;
    height: auto !important;
    display: block;
}

.thumb-label {
    font-size: 10.5px;
    color: var(--text-muted);
    margin-top: 5px;
    text-align: center;
    font-family: var(--font-mono);
}

/* Real Compiler Introspection Outline Items (Full Panel Width) */
#sidePane-outline.active {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    width: 100%;
    gap: 2px;
}

.outline-item {
    width: 100%;
    padding: 6px 8px;
    border-radius: 5px;
    font-size: 12px;
    color: var(--text-main);
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 6px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}

.outline-title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
}

.outline-item:hover {
    background: var(--bg-subtle);
}
.outline-lvl-1 {
    font-weight: 600;
    padding-left: 6px;
}
.outline-lvl-2 {
    padding-left: 16px;
    color: #374151;
}
.outline-lvl-3 {
    padding-left: 26px;
    color: var(--text-muted);
    font-size: 11.5px;
}
.outline-kind-figure,
.outline-kind-image {
    padding-left: 16px;
    color: #059669;
    font-size: 11.5px;
}
.outline-kind-table {
    padding-left: 16px;
    color: #2563eb;
    font-size: 11.5px;
}
.outline-kind-equation {
    padding-left: 16px;
    color: #7c3aed;
    font-size: 11.5px;
}

.outline-badge {
    font-family: var(--font-mono);
    font-size: 9.5px;
    color: var(--text-faint);
    background: var(--bg-subtle);
    padding: 1px 4px;
    border-radius: 3px;
    flex-shrink: 0;
}

/* File Tree & Typst Universe Registry */
.side-section-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    font-weight: 600;
    color: var(--text-muted);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    margin-bottom: 4px;
}

.file-row,
.pkg-row {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 5px 8px;
    border-radius: 5px;
    font-size: 12px;
    cursor: pointer;
    border: 1px solid transparent;
    gap: 6px;
}

.file-row-name {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.file-icon-svg {
    flex-shrink: 0;
    color: var(--text-muted);
}

.icon-only-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 4px 5px !important;
}

.file-row:hover,
.pkg-row:hover {
    background: var(--bg-subtle);
}

.file-row.active {
    background: var(--bg-subtle);
    border-color: var(--border-strong);
    font-weight: 500;
}

.side-btn {
    background: var(--bg-subtle);
    border: 1px solid var(--border-subtle);
    border-radius: 4px;
    padding: 4px 8px;
    font-size: 11px;
    color: var(--text-main);
    cursor: pointer;
    flex-shrink: 0;
}

.side-btn:hover {
    background: var(--bg-hover);
}

.pkg-input-row {
    display: flex;
    gap: 4px;
}

.pkg-input {
    flex: 1;
    border: 1px solid var(--border-subtle);
    border-radius: 4px;
    padding: 4px 7px;
    font-size: 11.5px;
    font-family: var(--font-mono);
}

/* Workspace & Responsive Page Scaling Stage */
.workspace {
    flex: 1;
    min-width: 0;
    height: 100%;
    overflow: auto;
    padding: 24px 16px 96px 16px;
    display: block;
    cursor: text;
    transition: padding 0.14s ease;
}

.workspace.sidebar-open {
    padding: 20px 12px 96px 12px;
}

.page-scale-stage {
    position: relative;
    margin: 0 auto;
    display: flex;
    justify-content: center;
    align-items: flex-start;
    transform-origin: top center;
}

.typst-page {
    position: relative;
    width: var(--page-width, 793.7px);
    min-height: var(--page-min-height, 1122.5px);
    height: auto;
    padding: var(--page-margin-top, 72px) var(--page-margin-right, 84px) var(--page-margin-bottom, 72px) var(--page-margin-left, 84px);
    background: var(--bg-page);
    box-shadow:
        0 2px 12px rgba(0, 0, 0, 0.05),
        0 0 0 1px rgba(0, 0, 0, 0.06);
    border-radius: 2px;
    font-family: var(--font-serif);
    font-size: 11pt;
    line-height: 1.48;
    font-kerning: normal;
    font-feature-settings:
        "kern" 1,
        "liga" 1,
        "calt" 1;
    color: var(--text-main);
    cursor: text;
    user-select: none;
    -webkit-user-select: none;
    overflow-wrap: break-word;
    transform-origin: top left;
}

.typst-page.svg-view-mode {
    padding: 0;
    background: transparent;
    box-shadow: none;
    min-height: auto;
}

.svg-view-stage {
    display: flex;
    flex-direction: column;
    gap: 18px;
    width: 100%;
}

.svg-page-card {
    background: #ffffff;
    box-shadow:
        0 2px 12px rgba(0, 0, 0, 0.07),
        0 0 0 1px rgba(0, 0, 0, 0.06);
    border-radius: 2px;
    overflow: hidden;
    cursor: text;
}

.svg-page-card svg {
    display: block;
    width: 100% !important;
    height: auto !important;
}

.typst-page * {
    cursor: text;
}

.page-content {
    position: relative;
    z-index: 2;
}

.selection-layer {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    pointer-events: none;
    z-index: 6;
    mix-blend-mode: multiply;
}

.sel-rect {
    position: absolute;
    background: var(--selection-bg);
    border-radius: 2px;
    pointer-events: none;
}

.caret-layer {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    pointer-events: none;
    z-index: 25;
}

.editor-caret {
    position: absolute;
    width: 2px;
    border-radius: 1px;
    background: var(--focus-ring);
    box-shadow: 0 0 0 0.5px rgba(37, 99, 235, 0.25);
    pointer-events: none;
    animation: caretBlink 1.05s steps(1) infinite;
}

.editor-caret.secondary-caret {
    background: #7c3aed;
}

@keyframes caretBlink {
    0%,
    49% {
        opacity: 1;
    }
    50%,
    100% {
        opacity: 0;
    }
}

.hidden-input {
    position: fixed;
    top: 0;
    left: 0;
    width: 1px;
    height: 1px;
    opacity: 0;
    border: none;
    padding: 0;
    margin: 0;
    pointer-events: none;
    z-index: -1;
}

/* Visual Lines & Blocks */
.vline {
    position: relative;
    min-height: 1.45em;
    margin: 0;
    padding: 0;
}

.vline.empty-vline {
    height: 1.3em;
    min-height: 1.3em;
}

.vline.par-line {
    margin-bottom: var(--par-spacing, 0.35em);
}

.vline.heading-1 {
    font-size: 1.55em;
    font-weight: 700;
    line-height: 1.25;
    margin: 0.55em 0 0.22em 0;
}

.vline.heading-2 {
    font-size: 1.28em;
    font-weight: 700;
    line-height: 1.3;
    margin: 0.45em 0 0.18em 0;
}

.vline.heading-3 {
    font-size: 1.1em;
    font-weight: 700;
    line-height: 1.35;
    margin: 0.35em 0 0.14em 0;
}

.vline.heading-4,
.vline.heading-5,
.vline.heading-6 {
    font-size: 1.02em;
    font-weight: 700;
    line-height: 1.38;
    margin: 0.28em 0 0.1em 0;
}

.vline.list-bullet,
.vline.list-enum {
    padding-left: 1.35em;
    position: relative;
}

.list-marker-gutter {
    position: absolute;
    left: 0.2em;
    top: 0;
    width: 1em;
    text-align: center;
    color: var(--text-muted);
    font-weight: 600;
    user-select: none;
}

/* Inline Typst Spans & Subtle Brackets */
.t-run {
    white-space: pre-wrap;
    font-kerning: normal;
}

.t-bold {
    font-weight: 700;
}
.t-italic {
    font-style: italic;
}
.t-code {
    font-family: var(--font-mono);
    font-size: 0.88em;
    background: var(--bg-subtle);
    padding: 1px 4px;
    border-radius: 3px;
}

.subtle-bracket {
    font-family: var(--font-mono);
    font-size: 11px !important;
    font-weight: 400 !important;
    font-style: normal !important;
    text-decoration: none !important;
    color: rgba(100, 116, 139, 0.38);
    padding: 0 1px;
    user-select: none;
}

.owner-scope.owner-hovered > .subtle-bracket,
.owner-scope.owner-hovered > .typ-container-bar > .subtle-bracket {
    color: rgba(37, 99, 235, 0.72);
}

.intersymbol {
    font-family: var(--font-mono);
    font-size: 10px !important;
    color: #94a3b8;
    padding: 0 2px;
    border-radius: 3px;
    background: rgba(148, 163, 184, 0.1);
    margin-right: 2px;
    vertical-align: middle;
}

/* ALWAYS SMALL, ZERO-LAYOUT-SHIFT CODE CHIPS & INLINE SOURCE SPANS */
.code-chip,
.src-expanded {
    display: inline-flex !important;
    align-items: center;
    gap: 2px;
    font-family: var(--font-mono) !important;
    font-size: var(--chip-font-size) !important;
    line-height: var(--chip-line-height) !important;
    font-weight: 500 !important;
    font-style: normal !important;
    text-decoration: none !important;
    color: var(--pill-text);
    background: var(--pill-bg);
    border: 1px solid var(--pill-border);
    border-radius: 4px;
    padding: 0 4px;
    margin: 0 1px;
    vertical-align: baseline;
    white-space: pre-wrap;
}

.code-chip.chip-owner-hover {
    background: rgba(37, 99, 235, 0.09);
    border-color: rgba(37, 99, 235, 0.38);
}

.src-expanded {
    background: #f8fafc;
    border-color: #93c5fd;
    box-shadow: 0 0 0 1.5px rgba(37, 99, 235, 0.14);
    color: var(--text-main);
}

.chip-badge-icon {
    font-size: 9.5px !important;
    line-height: 1 !important;
    color: #64748b;
    font-weight: 600;
    user-select: none;
    margin-right: 2px;
    pointer-events: none;
}

/* Compressed vs Expanded Multi-Line Code & Comment Groups */
.code-group-compressed {
    display: inline-flex !important;
    align-items: center;
    gap: 6px;
    font-family: var(--font-mono) !important;
    font-size: var(--chip-font-size) !important;
    line-height: var(--chip-line-height) !important;
    background: #f8fafc;
    border: 1px solid var(--border-subtle);
    border-radius: 5px;
    padding: 2px 8px;
    margin: 2px 0;
    color: var(--text-muted);
    cursor: pointer;
}

.code-group-compressed:hover {
    border-color: #93c5fd;
    background: #f1f5f9;
    color: var(--text-main);
}

.code-group-box {
    position: relative;
    background: #f8fafc;
    border: 1px solid var(--border-subtle);
    border-radius: 6px;
    padding: 7px 10px 7px 30px;
    margin: 3px 0;
    font-family: var(--font-mono) !important;
    font-size: var(--chip-font-size) !important;
    line-height: 1.45 !important;
    text-align: left !important;
}

.code-group-box.has-named-badge {
    padding-top: 22px;
}

.code-group-box.focused {
    border-color: #93c5fd;
    box-shadow: 0 0 0 1.5px rgba(37, 99, 235, 0.12);
}

.code-group-icon {
    position: absolute;
    left: 7px;
    top: 4px;
    font-family: var(--font-mono);
    font-size: 10px;
    font-weight: 600;
    color: #64748b;
    user-select: none;
    pointer-events: none;
    background: rgba(226, 232, 240, 0.65);
    padding: 0 4px;
    border-radius: 3px;
    line-height: 1.4;
}

.code-group-box .vline {
    min-height: 1.45em;
    font-family: var(--font-mono) !important;
    font-size: var(--chip-font-size) !important;
    line-height: 1.45 !important;
    white-space: pre-wrap;
}

.comment-chip {
    background: #fefce8;
    border-color: #fde047;
    color: #854d0e !important;
}

.var-substituted {
    border-bottom: 1px dashed rgba(37, 99, 235, 0.35);
    padding: 0 1px;
    border-radius: 2px;
}

.color-swatch {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 2px;
    border: 1px solid rgba(15, 23, 42, 0.28);
    vertical-align: middle;
    cursor: pointer !important;
    margin: 0 4px 0 2px;
    user-select: none;
}

/* Syntax Highlighting Colors & Typst-Aware Unit Scrubbers */
.tok-kw {
    color: #7c3aed;
    font-weight: 600;
}
.tok-fn {
    color: #2563eb;
}
.tok-str {
    color: #059669;
}
.tok-num {
    color: #d97706;
}
.tok-sym {
    color: #64748b;
}
.tok-math {
    color: #0d9488;
}
.tok-comment {
    color: #94a3b8;
    font-style: italic;
}

.unit-scrub {
    cursor: ns-resize !important;
    border-bottom: 1px dotted rgba(217, 119, 6, 0.55);
    border-radius: 2px;
}

.unit-scrub:hover,
.unit-scrub.dragging {
    background: rgba(217, 119, 6, 0.14);
}

/* Structural Containers & Custom Typst Block Functions (#align, #rect, #pseudocode-list) */
.typ-container {
    position: relative;
    margin: 2px 0;
}

.typ-container-bar {
    display: flex;
    align-items: center;
    justify-content: flex-start;
    margin-bottom: 1px;
    text-align: left !important;
    min-height: 1.3em;
    font-size: var(--chip-font-size) !important;
}

.typ-vspace {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    min-height: 14px;
    font-size: var(--chip-font-size);
}

.vspace-drag-handle {
    opacity: 0.45;
    padding: 0 5px;
    cursor: ns-resize !important;
    user-select: none;
}

.typ-vspace:hover .vspace-drag-handle,
.vspace-drag-handle.dragging {
    opacity: 1;
    background: #eff6ff;
    border-color: #93c5fd;
    color: #1d4ed8 !important;
}

.typ-line-el {
    display: inline-block;
    vertical-align: middle;
}

/* Lovelace / #pseudocode-list Real Typst Block Styling & #comment[...] */
.typ-pseudocode-box {
    font-family: var(--font-serif);
    font-size: 10.5pt;
    line-height: 1.45;
    padding: 6px 10px;
    margin: 4px 0;
    border-top: 1px solid #cbd5e1;
    border-bottom: 1px solid #cbd5e1;
    background: rgba(248, 250, 252, 0.5);
}

.typ-pseudocode-line {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-height: 1.45em;
}

.typ-pseudocode-lineno {
    font-family: var(--font-mono);
    font-size: 8.5pt;
    color: #64748b;
    width: 18px;
    text-align: right;
    flex-shrink: 0;
    user-select: none;
}

.typ-inline-comment-fn {
    color: #64748b;
    font-style: italic;
    font-size: 0.92em;
    margin-left: 6px;
}

/* Real Typst WASM SVG Equations & Live Preview Tooltip */
.math-wrapper {
    position: relative;
    display: inline-flex;
    align-items: center;
    vertical-align: middle;
}

.math-wrapper.typ-math-block {
    display: flex !important;
    justify-content: center;
    align-items: center;
    width: 100%;
    text-align: center;
    margin: 0.45em 0;
    min-height: 1.75em;
}

.math-live-tooltip {
    position: absolute;
    bottom: calc(100% + 6px);
    left: 50%;
    transform: translateX(-50%);
    background: #ffffff;
    color: #0f172a;
    border: 1px solid #cbd5e1;
    padding: 5px 10px;
    border-radius: 6px;
    white-space: nowrap;
    box-shadow:
        0 6px 18px rgba(15, 23, 42, 0.1),
        0 1px 3px rgba(15, 23, 42, 0.06);
    pointer-events: none;
    z-index: 35;
    display: inline-flex;
    align-items: center;
    justify-content: center;
}

.math-live-tooltip svg {
    display: block;
    height: auto;
    max-height: 64px;
}

.math-live-tooltip::after {
    content: "";
    position: absolute;
    top: 100%;
    left: 50%;
    margin-left: -5px;
    border-width: 5px;
    border-style: solid;
    border-color: #ffffff transparent transparent transparent;
}

.typ-math-rendered {
    padding: 1px 2px;
    border-radius: 3px;
    display: inline-flex;
    align-items: center;
    vertical-align: middle;
    line-height: 1;
}

.typ-math-rendered svg {
    display: inline-block;
    vertical-align: -0.22em;
    overflow: visible;
    pointer-events: none;
}

.typ-math-rendered.typ-math-block {
    display: flex;
    justify-content: center;
    width: 100%;
    text-align: center;
    margin: 0.45em 0;
    min-height: 1.75em;
}

.typ-math-rendered.typ-math-block svg {
    vertical-align: middle;
}

.typ-math-rendered:hover {
    background: rgba(37, 99, 235, 0.06);
}
.typ-script-rendered svg {
    vertical-align: -0.15em;
}
.typ-script-empty {
    font-family: var(--font-mono);
    font-size: 10px;
    color: var(--text-faint);
    background: var(--pill-bg);
    border: 1px dashed var(--pill-border);
    padding: 0 4px;
    border-radius: 4px;
}


/* Authentic Typst Default Tables (0.5pt black stroke, 5pt inset, normal weight rows) */
.typ-table-wrap {
    position: relative;
    margin: 6px 0;
}

.table-corner-btn {
    position: absolute;
    top: -8px;
    left: -10px;
    width: 20px;
    height: 20px;
    border-radius: 4px;
    border: 1px solid var(--border-strong);
    background: #ffffff;
    color: var(--text-muted);
    font-size: 11px;
    line-height: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer !important;
    opacity: 0;
    transition: opacity 0.12s;
    z-index: 12;
    padding: 0;
}

.typ-table-wrap:hover .table-corner-btn,
.table-corner-btn.open {
    opacity: 1;
}

.table-corner-btn:hover {
    background: var(--bg-subtle);
    color: var(--text-main);
}

.typ-table {
    border-collapse: collapse;
    margin: 2px 0;
    font-family: var(--font-serif);
    font-size: 11pt;
}

.typ-table td {
    border: 0.67px solid #000000; /* Exact Typst default 0.5pt + black */
    padding: 6.67px 6.67px; /* Exact Typst default 5pt inset */
    vertical-align: top;
    cursor: text;
    position: relative;
    font-weight: 400;
    background: transparent;
}

.typ-table td .vline {
    min-height: 1.42em;
    width: 100%;
}

.typ-table td.td-selected {
    background: rgba(37, 99, 235, 0.14) !important;
    outline: 1px solid rgba(37, 99, 235, 0.45);
}

/* Table Context Menu with Nested Submenus */
.table-context-menu {
    position: fixed;
    min-width: 170px;
    background: #ffffff;
    border: 1px solid var(--border-subtle);
    border-radius: 7px;
    box-shadow:
        0 10px 28px rgba(15, 23, 42, 0.12),
        0 1px 3px rgba(15, 23, 42, 0.06);
    padding: 4px;
    display: none;
    flex-direction: column;
    z-index: 120;
    font-family: var(--font-sans);
    font-size: 12px;
    user-select: none;
}

.table-context-menu.open {
    display: flex;
}

.ctx-item {
    position: relative;
    padding: 6px 10px;
    border-radius: 5px;
    color: var(--text-main);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: space-between;
}

.ctx-item:hover {
    background: var(--bg-subtle);
}

.ctx-submenu {
    position: absolute;
    left: 100%;
    top: -4px;
    min-width: 175px;
    background: #ffffff;
    border: 1px solid var(--border-subtle);
    border-radius: 7px;
    box-shadow: 0 10px 28px rgba(15, 23, 42, 0.12);
    padding: 4px;
    display: none;
    flex-direction: column;
}

.ctx-item:hover > .ctx-submenu {
    display: flex;
}

/* Context-Aware Compiler & Introspection Autocomplete Popup */
.lsp-popup {
    position: fixed;
    min-width: 250px;
    max-width: 360px;
    max-height: 230px;
    overflow-y: auto;
    background: #ffffff;
    border: 1px solid var(--border-subtle);
    border-radius: 7px;
    box-shadow:
        0 10px 28px rgba(15, 23, 42, 0.12),
        0 1px 3px rgba(15, 23, 42, 0.06);
    padding: 4px;
    display: none;
    flex-direction: column;
    z-index: 130;
    font-family: var(--font-sans);
    user-select: none;
}

.lsp-popup.open {
    display: flex;
}

.lsp-header {
    font-size: 10px;
    font-weight: 600;
    color: var(--text-faint);
    padding: 3px 8px;
    display: flex;
    justify-content: space-between;
    border-bottom: 1px solid var(--border-subtle);
    margin-bottom: 2px;
}

.lsp-item {
    padding: 5px 8px;
    border-radius: 5px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    cursor: pointer;
    font-size: 12px;
}

.lsp-item.active,
.lsp-item:hover {
    background: #eff6ff;
    color: #1d4ed8;
}

.lsp-left {
    display: flex;
    align-items: center;
    gap: 6px;
    font-family: var(--font-mono);
    font-size: 11.5px;
}

.lsp-kind {
    font-size: 9.5px;
    font-weight: 600;
    padding: 1px 4px;
    border-radius: 3px;
    background: var(--bg-subtle);
    color: var(--text-muted);
    text-transform: uppercase;
}

.lsp-detail {
    font-size: 11px;
    color: var(--text-faint);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 150px;
}

/* Visual Page Break Divider & Auto Page Break Indicator (Respecting Top/Bottom/Left/Right Page Margins) */
.page-break-spacer {
    width: 100%;
    pointer-events: none;
    user-select: none;
}

.page-break-divider,
.auto-page-break-divider {
    position: relative;
    margin-top: var(--page-margin-bottom, 72px);
    margin-bottom: var(--page-margin-top, 72px);
    margin-left: calc(-1 * var(--page-margin-left, 84px));
    margin-right: calc(-1 * var(--page-margin-right, 84px));
    height: 28px;
    background: var(--bg-canvas);
    border-top: 1px solid var(--border-strong);
    border-bottom: 1px solid var(--border-strong);
    box-shadow:
        inset 0 3px 6px rgba(0, 0, 0, 0.03),
        inset 0 -3px 6px rgba(0, 0, 0, 0.03);
    display: flex;
    align-items: center;
    justify-content: center;
    font-family: var(--font-mono);
    font-size: 10px;
    color: var(--text-muted);
    user-select: none;
}

.auto-page-break-divider {
    border-top-style: solid;
    border-bottom-style: solid;
}

/* Non-Layout-Shifting Render Error Icon Badge Next to Functions/Equations */
.typ-render-err-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: #fef2f2;
    border: 1px solid #f87171;
    color: #dc2626;
    font-family: var(--font-mono);
    font-size: 10px;
    font-weight: 700;
    line-height: 1;
    margin-left: 4px;
    vertical-align: middle;
    flex-shrink: 0;
    cursor: help !important;
    box-shadow: 0 1px 2px rgba(220, 38, 38, 0.12);
}

.typ-wasm-block-vline,
.typ-wasm-block-editor {
    position: relative;
    margin: 6px 0;
}

.typ-wasm-block-vline .typ-render-err-badge,
.typ-wasm-live-preview .typ-render-err-badge {
    position: absolute;
    top: 6px;
    right: 6px;
    margin-left: 0;
    z-index: 8;
}

.typ-wasm-block-render {
    position: relative;
    display: flex;
    justify-content: center;
    align-items: center;
    width: 100%;
    padding: 4px 2px;
    border-radius: 4px;
    cursor: pointer;
}

.typ-wasm-block-render:hover {
    background: rgba(37, 99, 235, 0.04);
    outline: 1px dashed rgba(37, 99, 235, 0.3);
}

.typ-wasm-block-render svg {
    max-width: 100%;
    height: auto !important;
    display: block;
    pointer-events: none;
}

.typ-wasm-live-preview {
    position: relative;
    display: flex;
    justify-content: center;
    align-items: center;
    padding: 8px;
    margin-bottom: 4px;
    background: #ffffff;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    cursor: pointer;
}

.typ-wasm-live-preview svg {
    max-width: 100%;
    height: auto !important;
    display: block;
    pointer-events: none;
}

.typ-wasm-placeholder {
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--text-muted);
    padding: 8px 12px;
    background: var(--bg-subtle);
    border-radius: 4px;
}

/* Rendered Image Block */
.typ-image-container {
    display: flex;
    justify-content: center;
    width: 100%;
    margin: 4px 0;
}

.typ-image-render {
    display: block;
    max-width: 100%;
    height: auto;
    border-radius: 2px;
}

.typ-image-missing {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 8px 12px;
    border: 1px dashed #cbd5e1;
    border-radius: 6px;
    color: #64748b;
    font-family: var(--font-sans);
    font-size: 12px;
    margin: 4px 0;
}
/* Modal Dialog */
.modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(15, 23, 42, 0.35);
    display: none;
    align-items: center;
    justify-content: center;
    z-index: 200;
}

.modal-backdrop.open {
    display: flex;
}

.modal-card {
    background: #ffffff;
    border: 1px solid var(--border-subtle);
    border-radius: 8px;
    width: 360px;
    padding: 16px;
    box-shadow: 0 16px 40px rgba(15, 23, 42, 0.16);
}

.modal-title {
    font-size: 13.5px;
    font-weight: 600;
    margin-bottom: 8px;
}

.modal-input {
    width: 100%;
    border: 1px solid var(--border-strong);
    border-radius: 5px;
    padding: 6px 8px;
    font-size: 12.5px;
    font-family: var(--font-mono);
    margin-bottom: 12px;
}

.modal-actions {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
}

/* Toast Notification */
.status-toast {
    position: fixed;
    bottom: 16px;
    right: 16px;
    background: #191919;
    color: #ffffff;
    padding: 7px 12px;
    border-radius: 6px;
    font-size: 12px;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.15);
    opacity: 0;
    transform: translateY(6px);
    transition:
        opacity 0.15s,
        transform 0.15s;
    pointer-events: none;
    z-index: 250;
}

.status-toast.show {
    opacity: 1;
    transform: translateY(0);
}

/* Debug Drawer (Includes Real Typst Compiler Diagnostics Tab) */
.debug-drawer {
    width: 390px;
    height: 100%;
    background: #141413;
    color: #e2e8f0;
    border-left: 1px solid #262624;
    display: none;
    flex-direction: column;
    font-family: var(--font-mono);
    font-size: 11.5px;
    z-index: 25;
    flex-shrink: 0;
}

.debug-drawer.open {
    display: flex;
}

.debug-header {
    padding: 10px 12px;
    border-bottom: 1px solid #262624;
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-weight: 600;
    font-size: 12px;
}

.debug-stats {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
    padding: 8px 12px;
    background: #1c1c1a;
    font-size: 11px;
}

.stat-box {
    background: #141413;
    padding: 5px 8px;
    border-radius: 4px;
    border: 1px solid #2e2e2b;
}

.stat-label {
    color: #94a3b8;
    font-size: 9.5px;
    text-transform: uppercase;
}

.stat-val {
    color: #38bdf8;
    font-weight: 600;
    margin-top: 2px;
}

.debug-tabs {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    border-bottom: 1px solid #262624;
    background: #141413;
}

.debug-tab {
    background: transparent;
    border: none;
    border-bottom: 2px solid transparent;
    color: #94a3b8;
    padding: 8px 4px;
    font-family: var(--font-mono);
    font-size: 10.5px;
    cursor: pointer;
    text-align: center;
}

.debug-tab.active {
    color: #38bdf8;
    border-bottom-color: #38bdf8;
    background: rgba(56, 189, 248, 0.08);
}

.debug-body {
    flex: 1;
    overflow-y: auto;
    padding: 10px 12px;
}

.debug-pane {
    display: none;
    white-space: pre-wrap;
    word-break: break-word;
    line-height: 1.45;
}

.debug-pane.active {
    display: block;
}

.diag-card {
    background: #1c1c1a;
    border-left: 3px solid #ef4444;
    padding: 8px;
    border-radius: 4px;
    margin-bottom: 8px;
    font-size: 11px;
}

.diag-card.warning {
    border-left-color: #f59e0b;
}

/* Real Typst Compiled Print Target */
#typstPrintMount {
    display: none;
}

@media print {
    html,
    body {
        background: #ffffff !important;
        overflow: visible !important;
        height: auto !important;
    }
    .topbar,
    .main-area,
    .lsp-popup,
    .table-context-menu,
    .status-toast,
    .modal-backdrop {
        display: none !important;
    }
    #typstPrintMount {
        display: block !important;
        width: 100% !important;
    }
    #typstPrintMount .print-svg-page {
        page-break-after: always;
        width: 100%;
        display: flex;
        justify-content: center;
    }
    #typstPrintMount .print-svg-page svg {
        width: 100% !important;
        height: auto !important;
    }
}

.t-softbreak {
    white-space: normal;
}

/* Google-Docs-Style Interactive Table Dimension Picker */
.table-picker-submenu,
.table-picker-dropdown {
    min-width: 0 !important;
    width: max-content;
    padding: 8px !important;
}

.table-grid-picker {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    user-select: none;
}

.table-grid {
    display: grid;
    gap: 3px;
}

.table-grid-cell {
    width: 16px;
    height: 16px;
    border: 1px solid var(--border-strong);
    border-radius: 2px;
    background: var(--bg-surface);
    cursor: pointer;
    transition: background 0.06s ease, border-color 0.06s ease;
}

.table-grid-cell.active {
    background: rgba(37, 99, 235, 0.22);
    border-color: #2563eb;
}

.table-grid-label {
    font-family: var(--font-sans);
    font-size: 11px;
    font-weight: 500;
    color: var(--text-muted);
}

/* Responsive Breakpoints across Mobile, Tablet & Desktop */
@media (max-width: 1080px) {
    .doc-filename,
    .tb-btn-label {
        display: none;
    }
    .topbar {
        flex-wrap: wrap;
        height: auto;
        padding: 4px 6px;
    }
    .topbar-center {
        order: 3;
        flex-basis: 100%;
        justify-content: flex-start;
        border-top: 1px solid var(--border-subtle);
        padding-top: 3px;
    }
}

@media (max-width: 768px) {
    .left-sidebar.open {
        position: fixed;
        top: 72px;
        left: 0;
        bottom: 0;
        z-index: 60;
        box-shadow: 6px 0 24px rgba(15, 23, 42, 0.14);
    }
    .debug-drawer.open {
        position: fixed;
        top: 72px;
        right: 0;
        bottom: 0;
        width: min(360px, 100vw);
        z-index: 65;
    }
    .workspace,
    .workspace.sidebar-open {
        padding: 12px 6px 64px 6px;
    }
    .lsp-popup,
    .modal-card,
    .table-context-menu {
        max-width: calc(100vw - 20px);
    }
}

/* Compatibility for two-row chrome + source/preview modes + footer (merged upgrade) */
.app-chrome { flex-shrink: 0; background: var(--bg-surface); border-bottom: 1px solid var(--border-subtle); user-select: none; z-index: 40; position: relative; }
.formatbar { min-height: 34px; display: flex; align-items: center; justify-content: space-between; padding: 3px 10px; gap: 8px; border-top: 1px solid var(--border-subtle); background: #fbfbfa; }
.formatbar-scroll { display: flex; align-items: center; gap: 2px; flex: 1; min-width: 0; overflow-x: auto; scrollbar-width: none; }
.formatbar-scroll::-webkit-scrollbar { display: none; }
.formatbar-right { display: flex; align-items: center; gap: 3px; flex-shrink: 0; }
.tb-group { display: inline-flex; align-items: center; gap: 1px; flex-shrink: 0; }
.tb-select { height: 26px; border: 1px solid var(--border-subtle); border-radius: 5px; background: var(--bg-surface); color: var(--text-main); font-family: var(--font-sans); font-size: 11.5px; padding: 0 6px; cursor: pointer; }
.tb-select-sm { width: 68px; }
.tb-text-icon { font-family: var(--font-serif); font-size: 12px !important; font-weight: 600; }
.tb-pill-btn { height: 24px !important; padding: 0 8px !important; font-size: 11px !important; border: 1px solid var(--border-subtle) !important; background: var(--bg-surface) !important; }
.tb-pill-btn.active { background: #eff6ff !important; border-color: #93c5fd !important; color: #1d4ed8 !important; }
.mode-switch { display: inline-flex; align-items: center; background: var(--bg-subtle); border: 1px solid var(--border-subtle); border-radius: 6px; padding: 2px; gap: 1px; }
.mode-switch-btn { border: none; background: transparent; color: var(--text-muted); font-size: 11.5px; font-weight: 500; padding: 3px 9px; border-radius: 4px; cursor: pointer; }
.mode-switch-btn.active { background: var(--bg-surface); color: var(--text-main); box-shadow: 0 1px 2px rgba(0,0,0,0.06); }
.tb-compact { min-width: 22px !important; padding: 0 4px !important; }
.zoom-badge { font-family: var(--font-mono); font-size: 10.5px; color: var(--text-muted); background: var(--bg-subtle); border: 1px solid var(--border-subtle); padding: 2px 6px; border-radius: 4px; cursor: pointer; }
.workspace.source-mode { padding: 16px; overflow: hidden; display: flex; justify-content: center; align-items: stretch; }
.source-mode-container { display: none; width: 100%; max-width: 920px; height: 100%; margin: 0 auto; background: var(--bg-page); border: 1px solid var(--border-subtle); border-radius: 6px; overflow: hidden; }
.source-mode-container.active { display: flex; flex-direction: column; }
.source-mode-container .cm-editor { height: 100%; width: 100%; }
.typst-page.svg-view-mode { padding: 0; background: transparent; box-shadow: none; min-height: auto; }
.status-footer { height: 24px; flex-shrink: 0; background: var(--bg-surface); border-top: 1px solid var(--border-subtle); display: flex; align-items: center; justify-content: space-between; padding: 0 12px; font-size: 11px; color: var(--text-muted); user-select: none; }
.status-footer-left, .status-footer-right { display: flex; align-items: center; gap: 6px; }
.footer-sep { color: var(--border-strong); }
.err-hover-tooltip { position: fixed; max-width: 330px; background: #fff; border: 1px solid #fecaca; border-left: 3px solid #dc2626; border-radius: 7px; padding: 8px 10px; box-shadow: 0 10px 28px rgba(15,23,42,0.14); z-index: 150; display: none; pointer-events: none; }
.err-hover-tooltip.open { display: block; }
.err-tip-title { font-size: 10.5px; font-weight: 700; color: #b91c1c; margin-bottom: 3px; }
.err-tip-msg { font-size: 12px; color: var(--text-main); line-height: 1.35; }
.err-tip-hint { margin-top: 4px; font-size: 11px; color: var(--text-muted); }
.err-tip-action { margin-top: 5px; font-size: 10px; color: #2563eb; font-weight: 500; }
.side-empty { font-size: 11px; color: var(--text-faint); padding: 6px 4px; }
.side-empty-ok { font-size: 11.5px; color: #059669; font-weight: 500; padding: 8px 4px; }
.side-status-text { font-size: 11px; color: var(--text-faint); }
.side-header-actions { display: flex; gap: 4px; }
.outline-files-strip { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 4px; }
.outline-file-pill { border: 1px solid var(--border-subtle); background: var(--bg-canvas); color: var(--text-muted); font-family: var(--font-mono); font-size: 10.5px; padding: 3px 7px; border-radius: 4px; cursor: pointer; }
.outline-file-pill.active { background: #eff6ff; border-color: #93c5fd; color: #1d4ed8; font-weight: 600; }
.err-panel-card { background: var(--bg-canvas); border: 1px solid var(--border-subtle); border-left: 3px solid #dc2626; border-radius: 5px; padding: 8px; cursor: pointer; }
.err-panel-card.warning { border-left-color: #d97706; }
.err-panel-meta { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 4px; }
.err-sev-pill { font-family: var(--font-mono); font-size: 9.5px; font-weight: 700; padding: 1px 5px; border-radius: 3px; background: #fee2e2; color: #b91c1c; }
.err-sev-pill.warning { background: #fef3c7; color: #b45309; }
.err-loc { font-family: var(--font-mono); font-size: 10px; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.err-panel-msg { font-size: 11.5px; font-weight: 500; line-height: 1.35; word-break: break-word; }
.err-panel-hint { margin-top: 4px; font-size: 10.5px; color: var(--text-muted); }
.tab-count-badge { display: none; min-width: 14px; height: 14px; padding: 0 4px; border-radius: 999px; background: #dc2626; color: #fff; font-size: 9px; font-weight: 600; line-height: 14px; text-align: center; }
.tab-count-badge.visible { display: inline-block; }
.thumbs-sticky-export { position: sticky; top: -8px; z-index: 15; background: var(--bg-surface); border-bottom: 1px solid var(--border-subtle); margin: -8px -8px 2px -8px; padding: 6px 8px; display: flex; flex-direction: column; gap: 5px; font-size: 10.5px; font-weight: 600; }
.thumbs-export-actions { display: flex; gap: 4px; }
.cm-hover-card, .cm-sig-tooltip { padding: 6px 9px; font-family: var(--font-mono); font-size: 11px; max-width: 380px; white-space: pre-wrap; line-height: 1.4; }
.lsp-doc-pane {
    margin-top: 4px;
    padding: 7px 9px;
    border-top: 1px solid var(--border-subtle);
    background: #fbfbfa;
    font-size: 11.5px;
    color: var(--text-main);
    line-height: 1.45;
    max-height: 180px;
    overflow-y: auto;
}
.tm-md-p {
    margin: 0 0 6px 0;
}
.tm-md-p:last-child {
    margin-bottom: 0;
}
.tm-md-h {
    font-weight: 600;
    font-size: 12px;
    margin: 4px 0;
}
.tm-md-list {
    margin: 2px 0 6px 0;
    padding-left: 16px;
}
.tm-md-hr {
    border: 0;
    border-top: 1px solid var(--border-subtle);
    margin: 6px 0;
}
.tm-md-inline-code,
.cm-tooltip code {
    font-family: var(--font-mono);
    font-size: 11px;
    background: var(--bg-subtle);
    padding: 1px 4px;
    border-radius: 3px;
}
.tm-md-code,
.cm-tooltip pre.tm-md-code {
    margin: 4px 0 6px 0;
    padding: 6px 8px;
    background: #f8fafc;
    border: 1px solid var(--border-subtle);
    border-radius: 5px;
    font-family: var(--font-mono);
    font-size: 11px;
    line-height: 1.45;
    overflow-x: auto;
    white-space: pre-wrap;
}
.tm-md-code code {
    background: transparent !important;
    padding: 0 !important;
    font-family: inherit;
    font-size: inherit;
}
```

```src/tinymist/client.js
import { EditorConfig } from '../config.js';

export const TINYMIST_CONFIG = {
  colorTheme: 'light',
  triggerSuggest: true,
  triggerParameterHints: true,
  triggerSuggestAndParameterHints: true,
  supportHtmlInMarkdown: false,
  lint: { enabled: true },
};

export function fileUriFor(path) {
  const clean = String(path || EditorConfig.files.defaultMain)
    .trim()
    .replace(/^(\.\/|\/)+/, '');
  return 'file:///' + encodeURI(clean);
}

export function offsetToPosition(src, offset) {
  let line = 0;
  let character = 0;
  const end = Math.max(0, Math.min(offset, src.length));
  for (let i = 0; i < end; i++) {
    if (src[i] === '\n') {
      line++;
      character = 0;
    } else {
      character++;
    }
  }
  return { line, character };
}

export function positionToOffset(src, pos) {
  const lines = String(src || '').split('\n');
  const line = Math.max(0, Math.min(pos?.line ?? 0, lines.length - 1));
  const ch = Math.max(0, Math.min(pos?.character ?? 0, lines[line].length));
  let off = 0;
  for (let i = 0; i < line; i++) {
    off += lines[i].length + 1;
  }
  return off + ch;
}
```

```src/tinymist/lsp-transport.js
import { LSPClient, languageServerExtensions } from '@codemirror/lsp-client';
import { EditorConfig, showToast } from '../config.js';
import { TypstVFS } from '../vfs.js';
import { TINYMIST_CONFIG, fileUriFor, offsetToPosition, positionToOffset } from './client.js';

let singleton = null;

function applyIncrementalChanges(text, contentChanges) {
  let next = String(text || '');
  for (let i = 0; i < (contentChanges || []).length; i++) {
    const ch = contentChanges[i];
    if (!ch) continue;
    if (!ch.range) {
      next = String(ch.text ?? '');
    } else {
      const from = positionToOffset(next, ch.range.start);
      const to = positionToOffset(next, ch.range.end);
      next = next.slice(0, from) + String(ch.text ?? '') + next.slice(to);
    }
  }
  return next;
}

function mapPositionGlobalToSlice(pos, blockStart, fullText, sliceText) {
  if (!pos || typeof pos.line !== 'number') return pos;
  const globalOff = positionToOffset(fullText, pos);
  const localOff = Math.max(0, Math.min(sliceText.length, globalOff - blockStart));
  return offsetToPosition(sliceText, localOff);
}

function mapRangeGlobalToSlice(range, blockStart, fullText, sliceText) {
  if (!range || !range.start || !range.end) return range;
  const sOff = positionToOffset(fullText, range.start);
  const eOff = positionToOffset(fullText, range.end);
  if (eOff < blockStart || sOff > blockStart + sliceText.length) {
    return null;
  }
  return {
    start: offsetToPosition(sliceText, Math.max(0, sOff - blockStart)),
    end: offsetToPosition(sliceText, Math.min(sliceText.length, eOff - blockStart)),
  };
}

function translateSliceResult(method, result, ctx) {
  if (!result || !ctx) return result;
  const { blockStart, fullText, sliceText, realUri, sliceUri } = ctx;

  if (method === 'textDocument/completion') {
    const items = Array.isArray(result) ? result : (result.items || []);
    const mappedItems = items.map((it) => {
      if (!it || typeof it !== 'object') return it;
      const copy = { ...it };
      if (copy.textEdit && copy.textEdit.range) {
        const mappedRange = mapRangeGlobalToSlice(copy.textEdit.range, blockStart, fullText, sliceText);
        if (mappedRange) {
          copy.textEdit = { ...copy.textEdit, range: mappedRange };
        } else {
          delete copy.textEdit;
        }
      }
      if (Array.isArray(copy.additionalTextEdits)) {
        copy.additionalTextEdits = copy.additionalTextEdits
          .map((ed) => {
            const mr = mapRangeGlobalToSlice(ed.range, blockStart, fullText, sliceText);
            return mr ? { ...ed, range: mr } : null;
          })
          .filter(Boolean);
      }
      return copy;
    });
    return Array.isArray(result) ? mappedItems : { ...result, items: mappedItems };
  }

  if (method === 'completionItem/resolve') {
    if (Array.isArray(result.additionalTextEdits)) {
      return {
        ...result,
        additionalTextEdits: result.additionalTextEdits
          .map((ed) => {
            const mr = mapRangeGlobalToSlice(ed.range, blockStart, fullText, sliceText);
            return mr ? { ...ed, range: mr } : null;
          })
          .filter(Boolean),
      };
    }
    return result;
  }

  if (method === 'textDocument/hover' && result.range) {
    const mr = mapRangeGlobalToSlice(result.range, blockStart, fullText, sliceText);
    return mr ? { ...result, range: mr } : { contents: result.contents };
  }

  if (method === 'textDocument/definition') {
    const mapLoc = (loc) => {
      if (!loc || typeof loc !== 'object') return loc;
      if (loc.uri === realUri && loc.range) {
        const mr = mapRangeGlobalToSlice(loc.range, blockStart, fullText, sliceText);
        return mr ? { ...loc, uri: sliceUri, range: mr } : loc;
      }
      if (loc.targetUri === realUri && loc.targetRange) {
        const mr = mapRangeGlobalToSlice(loc.targetRange, blockStart, fullText, sliceText);
        const msr = loc.targetSelectionRange
          ? mapRangeGlobalToSlice(loc.targetSelectionRange, blockStart, fullText, sliceText)
          : mr;
        return mr
          ? { ...loc, targetUri: sliceUri, targetRange: mr, targetSelectionRange: msr || mr }
          : loc;
      }
      return loc;
    };
    return Array.isArray(result) ? result.map(mapLoc) : mapLoc(result);
  }

  return result;
}

export function initTinymistLsp(opts = {}) {
  if (singleton) {
    // The first caller (often an inline editor during initial render) wins
    // worker creation, but must not swallow handlers from later callers.
    if (opts.completionEnricher) singleton.setCompletionEnricher(opts.completionEnricher);
    if (opts.resolveHandler) singleton.setResolveHandler(opts.resolveHandler);
    if (opts.onDiagnostics || opts.onError) singleton.setNotificationHandlers(opts);
    if (opts.onReady) {
      singleton.ready.then(() => { if (singleton.isReady()) opts.onReady(); }).catch(() => {});
    }
    return singleton;
  }

  const readyTimeoutMs = opts.readyTimeoutMs || EditorConfig.timing.lspReadyTimeoutMs;
  const reqTimeoutMs = opts.requestTimeoutMs || EditorConfig.timing.lspRequestTimeoutMs;
  const compilerVersion = opts.compilerVersion || null;

  const subscribers = new Set();
  const internalPending = new Map();
  const docState = new Map();
  // URIs the worker has actually been sent a didOpen for. docState can run
  // ahead of the server (optimistic entries, swallowed didOpens), so open
  // decisions must key off this set — never docState alone — or the server
  // sees didChange for a file it never opened ("file missing").
  const serverOpened = new Set();
  const slices = new Map();
  const pendingSliceReqs = new Map();
  const pendingRealCompletionReqs = new Map();
  const outboundQueue = [];

  let internalSeq = 0;
  let workerReady = false;
  let initialized = false;
  let seenInitialized = false;
  let alive = true;
  let workerVersion = null;
  let serverInfo = null;
  let serverCapabilities = {};
  let lastError = null;
  let initReqId = null;
  let sliceCounter = 0;
  let completionEnricher = opts.completionEnricher || null;
  let resolveHandler = opts.resolveHandler || null;
  let diagHandler = opts.onDiagnostics || null;
  let errHandler = opts.onError || null;

  let resolveBoot;
  let rejectBoot;
  const bootPromise = new Promise((res, rej) => {
    resolveBoot = res;
    rejectBoot = rej;
  });

  const worker = new Worker(
    new URL('./worker.js', import.meta.url),
    { type: 'module' },
  );

  const readyTimer = setTimeout(() => {
    if (workerReady) return;
    const err = new Error(`Tinymist worker ready timeout after ${readyTimeoutMs}ms`);
    lastError = err.message;
    alive = false;
    updateFooterStatus('LSP Offline');
    rejectBoot(err);
  }, readyTimeoutMs);

  function updateFooterStatus(text) {
    const footerLsp = document.getElementById('footerLspInfo');
    if (footerLsp) footerLsp.textContent = text;
  }

  function postToWorker(obj) {
    if (!alive) return;
    if (!workerReady) {
      outboundQueue.push(obj);
      return;
    }
    // Tinymist drops notifications received before `initialized` ("server is
    // not ready yet") and answers pre-init requests with errors. Hold
    // everything behind the handshake, in order — except the handshake
    // itself and responses to server requests (e.g. workspace/configuration
    // during `initialize`, which the init result waits on).
    const isHandshake =
      obj.method === 'initialize' ||
      obj.method === 'initialized' ||
      (obj.id !== undefined && !obj.method);
    if (!seenInitialized && !isHandshake) {
      outboundQueue.push(obj);
      return;
    }
    worker.postMessage(obj);
  }

  function emitToLspClient(obj) {
    const str = JSON.stringify(obj);
    for (const handler of subscribers) {
      try {
        handler(str);
      } catch (err) {
        console.error('LSPClient subscriber error:', err);
      }
    }
  }

  function handleServerRequest(method, params, respond) {
    if (method === 'workspace/configuration') {
      const items = params?.items || [];
      respond(
        items.map((item) => {
          if (item?.section && Object.prototype.hasOwnProperty.call(TINYMIST_CONFIG, item.section)) {
            return TINYMIST_CONFIG[item.section];
          }
          return TINYMIST_CONFIG;
        }),
      );
      return;
    }
    if (method === 'window/showMessageRequest') {
      if (params?.message) {
        console.warn('Tinymist server message:', params.message);
      }
      respond(null);
      return;
    }
    if (method === 'client/registerCapability') {
      respond(null);
      return;
    }
    respond(null);
  }

  function syncDocumentNow(realUri, text) {
    const existing = docState.get(realUri);
    const opened = serverOpened.has(realUri);
    if (existing && existing.text === text && opened) {
      return existing.version;
    }
    const nextVersion = (existing ? existing.version : 0) + 1;
    docState.set(realUri, { version: nextVersion, text });
    if (opened) {
      postToWorker({
        jsonrpc: '2.0',
        method: 'textDocument/didChange',
        params: {
          textDocument: { uri: realUri, version: nextVersion },
          contentChanges: [{ text }],
        },
      });
    } else {
      // First send the server sees for this URI must be didOpen; a didChange
      // for a never-opened file fails with "file missing".
      postToWorker({
        jsonrpc: '2.0',
        method: 'textDocument/didOpen',
        params: {
          textDocument: { uri: realUri, languageId: 'typst', version: nextVersion, text },
        },
      });
      serverOpened.add(realUri);
    }
    return nextVersion;
  }

  function forwardSliceDiagnostics(realUri, params) {
    const diags = Array.isArray(params?.diagnostics) ? params.diagnostics : [];
    const fullText = docState.get(realUri)?.text || '';
    for (const [sliceUri, sliceMeta] of slices.entries()) {
      if (sliceMeta.realUri !== realUri) continue;
      const blockStart = sliceMeta.getBlockStart();
      const sliceText = sliceMeta.getSliceText();
      const sliceDiags = [];
      for (let i = 0; i < diags.length; i++) {
        const d = diags[i];
        const mappedRange = mapRangeGlobalToSlice(d.range, blockStart, fullText, sliceText);
        if (mappedRange) {
          sliceDiags.push({ ...d, range: mappedRange });
        }
      }
      emitToLspClient({
        jsonrpc: '2.0',
        method: 'textDocument/publishDiagnostics',
        params: {
          uri: sliceUri,
          diagnostics: sliceDiags,
        },
      });
    }
  }

  worker.addEventListener('message', (e) => {
    const msg = e.data;
    if (!msg || typeof msg !== 'object') return;

    if (msg.method === 'serverWorkerReady') {
      workerReady = true;
      workerVersion = msg.version || null;
      clearTimeout(readyTimer);
      while (outboundQueue.length > 0) {
        worker.postMessage(outboundQueue.shift());
      }
      return;
    }

    if (msg.method === 'serverWorkerError') {
      const err = new Error(msg.error || 'Tinymist worker failed to load');
      lastError = err.message;
      alive = false;
      clearTimeout(readyTimer);
      updateFooterStatus('LSP Offline');
      if (errHandler) errHandler(err.message);
      rejectBoot(err);
      return;
    }

    if (msg.id !== undefined && internalPending.has(msg.id)) {
      const entry = internalPending.get(msg.id);
      internalPending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) {
        const rpcErr = new Error(msg.error.message || JSON.stringify(msg.error));
        rpcErr.code = msg.error.code;
        entry.reject(rpcErr);
      } else {
        entry.resolve(msg.result);
      }
      return;
    }

    if (msg.method && msg.id !== undefined) {
      handleServerRequest(msg.method, msg.params, (result) => {
        postToWorker({ jsonrpc: '2.0', id: msg.id, result });
      });
      return;
    }

    if (msg.method && msg.id === undefined) {
      if (msg.method === 'tmLog') {
        if (msg.params?.data) console.debug('[tinymist]', msg.params.data);
        return;
      }
      if (msg.method === 'textDocument/publishDiagnostics') {
        const uri = msg.params?.uri;
        const bufVer = uri ? docState.get(uri)?.version : 0;
        if (msg.params?.version !== undefined && bufVer && msg.params.version !== bufVer) {
          return;
        }
        if (diagHandler) diagHandler(msg.params);
        if (uri) forwardSliceDiagnostics(uri, msg.params);
      }
      emitToLspClient(msg);
      return;
    }

    if (msg.id !== undefined) {
      if (msg.id === initReqId && msg.result) {
        serverCapabilities = msg.result.capabilities || {};
        serverInfo = msg.result.serverInfo || null;
        const reportedVer = serverInfo?.version || workerVersion;
        if (compilerVersion && reportedVer) {
          const tinymistMinor = String(reportedVer).split('.').slice(0, 2).join('.');
          const typstMinor = String(compilerVersion).split('.').slice(0, 2).join('.');
          if (tinymistMinor && typstMinor && tinymistMinor !== typstMinor) {
            console.warn(
              `Version skew detected: tinymist ${reportedVer} vs Typst compiler ${compilerVersion}`,
            );
          }
        }
        initialized = true;
        lastError = null;
        updateFooterStatus('LSP Ready');
        resolveBoot(true);
      }

      if (pendingSliceReqs.has(msg.id)) {
        const sliceCtx = pendingSliceReqs.get(msg.id);
        pendingSliceReqs.delete(msg.id);
        let nextMsg = msg;
        if (!msg.error && msg.result) {
          let result = msg.result;
          if (sliceCtx.method === 'textDocument/completion' && completionEnricher) {
            result = completionEnricher(result, sliceCtx.fullText, sliceCtx.globalOffset, sliceCtx.fileName);
          }
          result = translateSliceResult(sliceCtx.method, result, sliceCtx);
          nextMsg = { ...msg, result };
        }
        emitToLspClient(nextMsg);
        return;
      }

      if (pendingRealCompletionReqs.has(msg.id)) {
        const reqCtx = pendingRealCompletionReqs.get(msg.id);
        pendingRealCompletionReqs.delete(msg.id);
        let nextMsg = msg;
        if (!msg.error && msg.result && completionEnricher) {
          const enriched = completionEnricher(msg.result, reqCtx.fullText, reqCtx.globalOffset, reqCtx.fileName);
          nextMsg = { ...msg, result: enriched };
        }
        emitToLspClient(nextMsg);
        return;
      }

      emitToLspClient(msg);
    }
  });

  worker.addEventListener('error', (ev) => {
    const err = new Error(ev?.message || 'Tinymist worker crashed');
    lastError = err.message;
    alive = false;
    clearTimeout(readyTimer);
    updateFooterStatus('LSP Offline');
    for (const [id, entry] of internalPending.entries()) {
      clearTimeout(entry.timer);
      internalPending.delete(id);
      entry.reject(err);
    }
    if (errHandler) errHandler(err.message);
    rejectBoot(err);
  });

  const transport = {
    send(rawStr) {
      let msg;
      try {
        msg = JSON.parse(rawStr);
      } catch (err) {
        console.error('Invalid outbound LSP JSON:', err);
        return;
      }

      if (msg.method === 'initialize') {
        initReqId = msg.id;
        postToWorker(msg);
        return;
      }

      if (msg.method === 'initialized' && msg.id === undefined) {
        // Handshake complete: release everything held behind it, in order.
        seenInitialized = true;
        postToWorker(msg);
        while (outboundQueue.length > 0) {
          worker.postMessage(outboundQueue.shift());
        }
        return;
      }

      if (msg.method === 'completionItem/resolve' && msg.params?.data?.__synthetic) {
        const resolved = resolveHandler ? resolveHandler(msg.params) : msg.params;
        Promise.resolve().then(() => {
          emitToLspClient({ jsonrpc: '2.0', id: msg.id, result: resolved });
        });
        return;
      }

      const uri = msg.params?.textDocument?.uri;
      if (uri && slices.has(uri)) {
        const sliceMeta = slices.get(uri);
        const realUri = sliceMeta.realUri;
        const fullText = sliceMeta.getRawSource();
        const sliceText = sliceMeta.getSliceText();
        const blockStart = sliceMeta.getBlockStart();

        if (msg.method === 'textDocument/didOpen' || msg.method === 'textDocument/didChange') {
          syncDocumentNow(realUri, fullText);
          return;
        }
        if (msg.method === 'textDocument/didClose') {
          return;
        }

        syncDocumentNow(realUri, fullText);
        const nextParams = {
          ...msg.params,
          textDocument: { uri: realUri },
        };
        let globalOffset = blockStart;
        if (nextParams.position) {
          const localOff = positionToOffset(sliceText, nextParams.position);
          globalOffset = Math.max(0, Math.min(fullText.length, blockStart + localOff));
          nextParams.position = offsetToPosition(fullText, globalOffset);
        }

        if (msg.id !== undefined) {
          pendingSliceReqs.set(msg.id, {
            method: msg.method,
            sliceUri: uri,
            realUri,
            blockStart,
            sliceText,
            fullText,
            globalOffset,
            fileName: sliceMeta.fileName,
          });
        }
        postToWorker({ ...msg, params: nextParams });
        return;
      }

      if (msg.method === 'textDocument/didOpen' && uri) {
        // syncDocumentNow owns open/change decisions: first send per URI is
        // always didOpen, so the server can never see a bare didChange.
        const incomingText = msg.params.textDocument?.text ?? '';
        syncDocumentNow(uri, incomingText);
        return;
      }

      if (msg.method === 'textDocument/didChange' && uri) {
        const state = docState.get(uri);
        const updatedText = applyIncrementalChanges(state?.text || '', msg.params.contentChanges);
        syncDocumentNow(uri, updatedText);
        return;
      }

      if (msg.method === 'textDocument/didClose' && uri) {
        return;
      }

      if (msg.method === 'textDocument/completion' && uri && msg.id !== undefined) {
        const fullText = docState.get(uri)?.text || '';
        const globalOffset = msg.params?.position
          ? positionToOffset(fullText, msg.params.position)
          : 0;
        const fileName = decodeURI(uri.replace(/^file:\/\/\//, '')) || TypstVFS.activeFile;
        pendingRealCompletionReqs.set(msg.id, { fullText, globalOffset, fileName });
      }

      postToWorker(msg);
    },

    subscribe(handler) {
      subscribers.add(handler);
    },

    unsubscribe(handler) {
      subscribers.delete(handler);
    },
  };

  const client = new LSPClient({
    rootUri: 'file:///',
    initializationOptions: TINYMIST_CONFIG,
    extensions: languageServerExtensions(),
  });
  client.connect(transport);

  async function requestInternal(method, params, timeoutMs = reqTimeoutMs) {
    await bootPromise;
    if (!alive) throw new Error('Tinymist worker is unavailable.');
    const id = '__wy_' + ++internalSeq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        internalPending.delete(id);
        reject(new Error(`Tinymist request ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      internalPending.set(id, { resolve, reject, timer });
      postToWorker({ jsonrpc: '2.0', id, method, params });
    });
  }

  async function syncAllWorkspaceFiles() {
    await bootPromise;
    const names = Object.keys(TypstVFS.files);
    for (let i = 0; i < names.length; i++) {
      const f = TypstVFS.files[names[i]];
      if (f && f.kind === 'text' && typeof f.content === 'string') {
        syncDocumentNow(fileUriFor(f.name), f.content);
      }
    }
  }

  function registerSlice(sliceOpts) {
    const fileName = sliceOpts.fileName || TypstVFS.activeFile;
    const realUri = fileUriFor(fileName);
    const sliceUri = realUri + '?__slice=' + (++sliceCounter);
    slices.set(sliceUri, {
      realUri,
      fileName,
      getBlockStart: sliceOpts.getBlockStart,
      getRawSource: sliceOpts.getRawSource,
      getSliceText: sliceOpts.getSliceText,
    });
    return sliceUri;
  }

  function unregisterSlice(sliceUri) {
    slices.delete(sliceUri);
  }

  singleton = {
    client,
    ready: bootPromise,
    isReady: () => Boolean(alive && initialized),
    getCapabilities: () => serverCapabilities,
    getServerInfo: () => serverInfo,
    getWorkerVersion: () => workerVersion,
    getVersion: (uri) => docState.get(uri)?.version || 0,
    getLastError: () => lastError,
    syncDocument: async (uri, text) => {
      await bootPromise;
      return syncDocumentNow(uri, text);
    },
    syncAllWorkspaceFiles,
    requestInternal,
    registerSlice,
    unregisterSlice,
    setCompletionEnricher: (fn) => { completionEnricher = fn; },
    setResolveHandler: (fn) => { resolveHandler = fn; },
    setNotificationHandlers: (nextOpts = {}) => {
      if (nextOpts.onDiagnostics) diagHandler = nextOpts.onDiagnostics;
      if (nextOpts.onError) errHandler = nextOpts.onError;
    },
  };

  bootPromise.then(() => {
    syncAllWorkspaceFiles().catch((err) => {
      console.warn('Initial workspace sync failed:', err);
    });
    if (opts.onReady) opts.onReady();
  }).catch((err) => {
    showToast('Tinymist LSP unavailable: ' + (err?.message || err));
  });

  return singleton;
}

export function getTinymistLsp() {
  return singleton;
}
```

```src/tinymist/tinymist.js
let wasm;

let WASM_VECTOR_LEN = 0;

let cachedUint8ArrayMemory0 = null;

function getUint8ArrayMemory0() {
    if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
        cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
    }
    return cachedUint8ArrayMemory0;
}

const cachedTextEncoder = (typeof TextEncoder !== 'undefined' ? new TextEncoder('utf-8') : { encode: () => { throw Error('TextEncoder not available') } } );

const encodeString = (typeof cachedTextEncoder.encodeInto === 'function'
    ? function (arg, view) {
    return cachedTextEncoder.encodeInto(arg, view);
}
    : function (arg, view) {
    const buf = cachedTextEncoder.encode(arg);
    view.set(buf);
    return {
        read: arg.length,
        written: buf.length
    };
});

function passStringToWasm0(arg, malloc, realloc) {

    if (realloc === undefined) {
        const buf = cachedTextEncoder.encode(arg);
        const ptr = malloc(buf.length, 1) >>> 0;
        getUint8ArrayMemory0().subarray(ptr, ptr + buf.length).set(buf);
        WASM_VECTOR_LEN = buf.length;
        return ptr;
    }

    let len = arg.length;
    let ptr = malloc(len, 1) >>> 0;

    const mem = getUint8ArrayMemory0();

    let offset = 0;

    for (; offset < len; offset++) {
        const code = arg.charCodeAt(offset);
        if (code > 0x7F) break;
        mem[ptr + offset] = code;
    }

    if (offset !== len) {
        if (offset !== 0) {
            arg = arg.slice(offset);
        }
        ptr = realloc(ptr, len, len = offset + arg.length * 3, 1) >>> 0;
        const view = getUint8ArrayMemory0().subarray(ptr + offset, ptr + len);
        const ret = encodeString(arg, view);

        offset += ret.written;
        ptr = realloc(ptr, len, offset, 1) >>> 0;
    }

    WASM_VECTOR_LEN = offset;
    return ptr;
}

let cachedDataViewMemory0 = null;

function getDataViewMemory0() {
    if (cachedDataViewMemory0 === null || cachedDataViewMemory0.buffer.detached === true || (cachedDataViewMemory0.buffer.detached === undefined && cachedDataViewMemory0.buffer !== wasm.memory.buffer)) {
        cachedDataViewMemory0 = new DataView(wasm.memory.buffer);
    }
    return cachedDataViewMemory0;
}

function addToExternrefTable0(obj) {
    const idx = wasm.__externref_table_alloc();
    wasm.__wbindgen_export_4.set(idx, obj);
    return idx;
}

function handleError(f, args) {
    try {
        return f.apply(this, args);
    } catch (e) {
        const idx = addToExternrefTable0(e);
        wasm.__wbindgen_exn_store(idx);
    }
}

const cachedTextDecoder = (typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8', { ignoreBOM: true, fatal: true }) : { decode: () => { throw Error('TextDecoder not available') } } );

if (typeof TextDecoder !== 'undefined') { cachedTextDecoder.decode(); };

function getStringFromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return cachedTextDecoder.decode(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}

function isLikeNone(x) {
    return x === undefined || x === null;
}

const CLOSURE_DTORS = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(state => {
    wasm.__wbindgen_export_6.get(state.dtor)(state.a, state.b)
});

function makeMutClosure(arg0, arg1, dtor, f) {
    const state = { a: arg0, b: arg1, cnt: 1, dtor };
    const real = (...args) => {
        // First up with a closure we increment the internal reference
        // count. This ensures that the Rust closure environment won't
        // be deallocated while we're invoking it.
        state.cnt++;
        const a = state.a;
        state.a = 0;
        try {
            return f(a, state.b, ...args);
        } finally {
            if (--state.cnt === 0) {
                wasm.__wbindgen_export_6.get(state.dtor)(a, state.b);
                CLOSURE_DTORS.unregister(state);
            } else {
                state.a = a;
            }
        }
    };
    real.original = state;
    CLOSURE_DTORS.register(real, state, state);
    return real;
}

function debugString(val) {
    // primitive types
    const type = typeof val;
    if (type == 'number' || type == 'boolean' || val == null) {
        return  `${val}`;
    }
    if (type == 'string') {
        return `"${val}"`;
    }
    if (type == 'symbol') {
        const description = val.description;
        if (description == null) {
            return 'Symbol';
        } else {
            return `Symbol(${description})`;
        }
    }
    if (type == 'function') {
        const name = val.name;
        if (typeof name == 'string' && name.length > 0) {
            return `Function(${name})`;
        } else {
            return 'Function';
        }
    }
    // objects
    if (Array.isArray(val)) {
        const length = val.length;
        let debug = '[';
        if (length > 0) {
            debug += debugString(val[0]);
        }
        for(let i = 1; i < length; i++) {
            debug += ', ' + debugString(val[i]);
        }
        debug += ']';
        return debug;
    }
    // Test for built-in
    const builtInMatches = /\[object ([^\]]+)\]/.exec(toString.call(val));
    let className;
    if (builtInMatches && builtInMatches.length > 1) {
        className = builtInMatches[1];
    } else {
        // Failed to match the standard '[object ClassName]'
        return toString.call(val);
    }
    if (className == 'Object') {
        // we're a user defined class or Object
        // JSON.stringify avoids problems with cycles, and is generally much
        // easier than looping through ownProperties of `val`.
        try {
            return 'Object(' + JSON.stringify(val) + ')';
        } catch (_) {
            return 'Object';
        }
    }
    // errors
    if (val instanceof Error) {
        return `${val.name}: ${val.message}\n${val.stack}`;
    }
    // TODO we could test for more things here, like `Set`s and `Map`s.
    return className;
}
/**
 * Gets the long version description of the library.
 * @returns {string}
 */
export function version() {
    let deferred1_0;
    let deferred1_1;
    try {
        const ret = wasm.version();
        deferred1_0 = ret[0];
        deferred1_1 = ret[1];
        return getStringFromWasm0(ret[0], ret[1]);
    } finally {
        wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
    }
}

function takeFromExternrefTable0(idx) {
    const value = wasm.__wbindgen_export_4.get(idx);
    wasm.__externref_table_dealloc(idx);
    return value;
}
/**
 * @param {string} code
 * @returns {LanguageCode | undefined}
 */
export function from_code_2b(code) {
    const ptr0 = passStringToWasm0(code, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.from_code_2b(ptr0, len0);
    return ret === 0 ? undefined : LanguageCode.__wrap(ret);
}

/**
 * @param {string} code
 * @returns {LanguageCode | undefined}
 */
export function from_code_1(code) {
    const ptr0 = passStringToWasm0(code, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.from_code_1(ptr0, len0);
    return ret === 0 ? undefined : LanguageCode.__wrap(ret);
}

/**
 * @param {string} code
 * @returns {LanguageCode | undefined}
 */
export function from_code_3(code) {
    const ptr0 = passStringToWasm0(code, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.from_code_3(ptr0, len0);
    return ret === 0 ? undefined : LanguageCode.__wrap(ret);
}

/**
 * @param {string} code
 * @returns {LanguageCode | undefined}
 */
export function from_code_2t(code) {
    const ptr0 = passStringToWasm0(code, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.from_code_2t(ptr0, len0);
    return ret === 0 ? undefined : LanguageCode.__wrap(ret);
}

function passArray8ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 1, 1) >>> 0;
    getUint8ArrayMemory0().set(arg, ptr / 1);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}
function __wbg_adapter_52(arg0, arg1, arg2) {
    wasm.closure1014_externref_shim(arg0, arg1, arg2);
}

function __wbg_adapter_151(arg0, arg1, arg2, arg3) {
    wasm.closure2712_externref_shim(arg0, arg1, arg2, arg3);
}

const IndividualLanguagesFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_individuallanguages_free(ptr >>> 0, 1));

export class IndividualLanguages {

    static __wrap(ptr) {
        ptr = ptr >>> 0;
        const obj = Object.create(IndividualLanguages.prototype);
        obj.__wbg_ptr = ptr;
        IndividualLanguagesFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }

    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        IndividualLanguagesFinalization.unregister(this);
        return ptr;
    }

    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_individuallanguages_free(ptr, 0);
    }
    /**
     * @returns {string}
     */
    get code() {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.individuallanguages_code(this.__wbg_ptr);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * @returns {string}
     */
    get name() {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.individuallanguages_name(this.__wbg_ptr);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
}

const LanguageCodeFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_languagecode_free(ptr >>> 0, 1));

export class LanguageCode {

    static __wrap(ptr) {
        ptr = ptr >>> 0;
        const obj = Object.create(LanguageCode.prototype);
        obj.__wbg_ptr = ptr;
        LanguageCodeFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }

    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        LanguageCodeFinalization.unregister(this);
        return ptr;
    }

    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_languagecode_free(ptr, 0);
    }
    /**
     * @returns {Array<any>}
     */
    get individual_languages() {
        const ret = wasm.languagecode_individual_languages(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {string}
     */
    get code() {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.languagecode_code(this.__wbg_ptr);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * @returns {string}
     */
    get name() {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.languagecode_name(this.__wbg_ptr);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * @returns {string}
     */
    get code_3() {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.languagecode_code_3(this.__wbg_ptr);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * @returns {string}
     */
    get code_2b() {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.languagecode_code_2b(this.__wbg_ptr);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * @returns {string}
     */
    get code_2t() {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.languagecode_code_2t(this.__wbg_ptr);
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
}

const ProxyContextFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_proxycontext_free(ptr >>> 0, 1));
/**
 * The `ProxyContext` struct is a wrapper around a JavaScript this.
 */
export class ProxyContext {

    static __wrap(ptr) {
        ptr = ptr >>> 0;
        const obj = Object.create(ProxyContext.prototype);
        obj.__wbg_ptr = ptr;
        ProxyContextFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }

    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        ProxyContextFinalization.unregister(this);
        return ptr;
    }

    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_proxycontext_free(ptr, 0);
    }
    /**
     * Creates a new `ProxyContext` instance.
     * @param {any} context
     */
    constructor(context) {
        const ret = wasm.proxycontext_new(context);
        this.__wbg_ptr = ret >>> 0;
        ProxyContextFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * A convenience function to untar a tarball and call a callback for each
     * entry.
     * @param {Uint8Array} data
     * @param {Function} cb
     */
    untar(data, cb) {
        const ptr0 = passArray8ToWasm0(data, wasm.__wbindgen_malloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.proxycontext_untar(this.__wbg_ptr, ptr0, len0, cb);
        if (ret[1]) {
            throw takeFromExternrefTable0(ret[0]);
        }
    }
    /**
     * Returns the JavaScript this.
     * @returns {any}
     */
    get context() {
        const ret = wasm.proxycontext_context(this.__wbg_ptr);
        return ret;
    }
}

const TinymistLanguageServerFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_tinymistlanguageserver_free(ptr >>> 0, 1));
/**
 * TinymistLanguageServer implements the LSP protocol for Typst documents
 * in a WebAssembly environment
 */
export class TinymistLanguageServer {

    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        TinymistLanguageServerFinalization.unregister(this);
        return ptr;
    }

    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_tinymistlanguageserver_free(ptr, 0);
    }
    /**
     * Handles incoming requests.
     * @param {string} method
     * @param {any} js_params
     * @returns {any}
     */
    on_request(method, js_params) {
        const ptr0 = passStringToWasm0(method, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        const ret = wasm.tinymistlanguageserver_on_request(this.__wbg_ptr, ptr0, len0, js_params);
        return ret;
    }
    /**
     * Handles incoming responses.
     * @param {any} js_result
     */
    on_response(js_result) {
        wasm.tinymistlanguageserver_on_response(this.__wbg_ptr, js_result);
    }
    /**
     * Handles incoming notifications.
     * @param {string} method
     * @param {any} js_params
     */
    on_notification(method, js_params) {
        const ptr0 = passStringToWasm0(method, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len0 = WASM_VECTOR_LEN;
        wasm.tinymistlanguageserver_on_notification(this.__wbg_ptr, ptr0, len0, js_params);
    }
    /**
     * Creates a new language server.
     * @param {any} init_opts
     */
    constructor(init_opts) {
        const ret = wasm.tinymistlanguageserver_new(init_opts);
        if (ret[2]) {
            throw takeFromExternrefTable0(ret[1]);
        }
        this.__wbg_ptr = ret[0] >>> 0;
        TinymistLanguageServerFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * Get the version of the language server.
     * @returns {string}
     */
    static version() {
        let deferred1_0;
        let deferred1_1;
        try {
            const ret = wasm.tinymistlanguageserver_version();
            deferred1_0 = ret[0];
            deferred1_1 = ret[1];
            return getStringFromWasm0(ret[0], ret[1]);
        } finally {
            wasm.__wbindgen_free(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * Handles internal events.
     * @param {number} event_id
     */
    on_event(event_id) {
        wasm.tinymistlanguageserver_on_event(this.__wbg_ptr, event_id);
    }
}

async function __wbg_load(module, imports) {
    if (typeof Response === 'function' && module instanceof Response) {
        if (typeof WebAssembly.instantiateStreaming === 'function') {
            try {
                return await WebAssembly.instantiateStreaming(module, imports);

            } catch (e) {
                if (module.headers.get('Content-Type') != 'application/wasm') {
                    console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);

                } else {
                    throw e;
                }
            }
        }

        const bytes = await module.arrayBuffer();
        return await WebAssembly.instantiate(bytes, imports);

    } else {
        const instance = await WebAssembly.instantiate(module, imports);

        if (instance instanceof WebAssembly.Instance) {
            return { instance, module };

        } else {
            return instance;
        }
    }
}

function __wbg_get_imports() {
    const imports = {};
    imports.wbg = {};
    imports.wbg.__wbg_String_8f0eb39a4a4c2f66 = function(arg0, arg1) {
        const ret = String(arg1);
        const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len1 = WASM_VECTOR_LEN;
        getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
        getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
    };
    imports.wbg.__wbg_buffer_609cc3eee51ed158 = function(arg0) {
        const ret = arg0.buffer;
        return ret;
    };
    imports.wbg.__wbg_call_672a4d21634d4a24 = function() { return handleError(function (arg0, arg1) {
        const ret = arg0.call(arg1);
        return ret;
    }, arguments) };
    imports.wbg.__wbg_call_7cccdd69e0791ae2 = function() { return handleError(function (arg0, arg1, arg2) {
        const ret = arg0.call(arg1, arg2);
        return ret;
    }, arguments) };
    imports.wbg.__wbg_call_b8adc8b1d0a0d8eb = function() { return handleError(function (arg0, arg1, arg2, arg3, arg4) {
        const ret = arg0.call(arg1, arg2, arg3, arg4);
        return ret;
    }, arguments) };
    imports.wbg.__wbg_done_769e5ede4b31c67b = function(arg0) {
        const ret = arg0.done;
        return ret;
    };
    imports.wbg.__wbg_entries_3265d4158b33e5dc = function(arg0) {
        const ret = Object.entries(arg0);
        return ret;
    };
    imports.wbg.__wbg_error_7534b8e9a36f1ab4 = function(arg0, arg1) {
        let deferred0_0;
        let deferred0_1;
        try {
            deferred0_0 = arg0;
            deferred0_1 = arg1;
            console.error(getStringFromWasm0(arg0, arg1));
        } finally {
            wasm.__wbindgen_free(deferred0_0, deferred0_1, 1);
        }
    };
    imports.wbg.__wbg_getTimezoneOffset_6b5752021c499c47 = function(arg0) {
        const ret = arg0.getTimezoneOffset();
        return ret;
    };
    imports.wbg.__wbg_get_67b2ba62fc30de12 = function() { return handleError(function (arg0, arg1) {
        const ret = Reflect.get(arg0, arg1);
        return ret;
    }, arguments) };
    imports.wbg.__wbg_get_b9b93047fe3cf45b = function(arg0, arg1) {
        const ret = arg0[arg1 >>> 0];
        return ret;
    };
    imports.wbg.__wbg_getwithrefkey_1dc361bd10053bfe = function(arg0, arg1) {
        const ret = arg0[arg1];
        return ret;
    };
    imports.wbg.__wbg_individuallanguages_new = function(arg0) {
        const ret = IndividualLanguages.__wrap(arg0);
        return ret;
    };
    imports.wbg.__wbg_instanceof_ArrayBuffer_e14585432e3737fc = function(arg0) {
        let result;
        try {
            result = arg0 instanceof ArrayBuffer;
        } catch (_) {
            result = false;
        }
        const ret = result;
        return ret;
    };
    imports.wbg.__wbg_instanceof_Map_f3469ce2244d2430 = function(arg0) {
        let result;
        try {
            result = arg0 instanceof Map;
        } catch (_) {
            result = false;
        }
        const ret = result;
        return ret;
    };
    imports.wbg.__wbg_instanceof_Uint8Array_17156bcf118086a9 = function(arg0) {
        let result;
        try {
            result = arg0 instanceof Uint8Array;
        } catch (_) {
            result = false;
        }
        const ret = result;
        return ret;
    };
    imports.wbg.__wbg_isArray_a1eab7e0d067391b = function(arg0) {
        const ret = Array.isArray(arg0);
        return ret;
    };
    imports.wbg.__wbg_isSafeInteger_343e2beeeece1bb0 = function(arg0) {
        const ret = Number.isSafeInteger(arg0);
        return ret;
    };
    imports.wbg.__wbg_iterator_9a24c88df860dc65 = function() {
        const ret = Symbol.iterator;
        return ret;
    };
    imports.wbg.__wbg_length_a446193dc22c12f8 = function(arg0) {
        const ret = arg0.length;
        return ret;
    };
    imports.wbg.__wbg_length_e2d2a49132c1b256 = function(arg0) {
        const ret = arg0.length;
        return ret;
    };
    imports.wbg.__wbg_new_23a2665fac83c611 = function(arg0, arg1) {
        try {
            var state0 = {a: arg0, b: arg1};
            var cb0 = (arg0, arg1) => {
                const a = state0.a;
                state0.a = 0;
                try {
                    return __wbg_adapter_151(a, state0.b, arg0, arg1);
                } finally {
                    state0.a = a;
                }
            };
            const ret = new Promise(cb0);
            return ret;
        } finally {
            state0.a = state0.b = 0;
        }
    };
    imports.wbg.__wbg_new_31a97dac4f10fab7 = function(arg0) {
        const ret = new Date(arg0);
        return ret;
    };
    imports.wbg.__wbg_new_405e22f390576ce2 = function() {
        const ret = new Object();
        return ret;
    };
    imports.wbg.__wbg_new_5e0be73521bc8c17 = function() {
        const ret = new Map();
        return ret;
    };
    imports.wbg.__wbg_new_78feb108b6472713 = function() {
        const ret = new Array();
        return ret;
    };
    imports.wbg.__wbg_new_8a6f238a6ece86ea = function() {
        const ret = new Error();
        return ret;
    };
    imports.wbg.__wbg_new_a12002a7f91c75be = function(arg0) {
        const ret = new Uint8Array(arg0);
        return ret;
    };
    imports.wbg.__wbg_newnoargs_105ed471475aaf50 = function(arg0, arg1) {
        const ret = new Function(getStringFromWasm0(arg0, arg1));
        return ret;
    };
    imports.wbg.__wbg_newwithbyteoffsetandlength_d97e637ebe145a9a = function(arg0, arg1, arg2) {
        const ret = new Uint8Array(arg0, arg1 >>> 0, arg2 >>> 0);
        return ret;
    };
    imports.wbg.__wbg_next_25feadfc0913fea9 = function(arg0) {
        const ret = arg0.next;
        return ret;
    };
    imports.wbg.__wbg_next_6574e1a8a62d1055 = function() { return handleError(function (arg0) {
        const ret = arg0.next();
        return ret;
    }, arguments) };
    imports.wbg.__wbg_now_2c95c9de01293173 = function(arg0) {
        const ret = arg0.now();
        return ret;
    };
    imports.wbg.__wbg_now_807e54c39636c349 = function() {
        const ret = Date.now();
        return ret;
    };
    imports.wbg.__wbg_performance_7a3ffd0b17f663ad = function(arg0) {
        const ret = arg0.performance;
        return ret;
    };
    imports.wbg.__wbg_proxycontext_new = function(arg0) {
        const ret = ProxyContext.__wrap(arg0);
        return ret;
    };
    imports.wbg.__wbg_push_737cfc8c1432c2c6 = function(arg0, arg1) {
        const ret = arg0.push(arg1);
        return ret;
    };
    imports.wbg.__wbg_queueMicrotask_97d92b4fcc8a61c5 = function(arg0) {
        queueMicrotask(arg0);
    };
    imports.wbg.__wbg_queueMicrotask_d3219def82552485 = function(arg0) {
        const ret = arg0.queueMicrotask;
        return ret;
    };
    imports.wbg.__wbg_resolve_4851785c9c5f573d = function(arg0) {
        const ret = Promise.resolve(arg0);
        return ret;
    };
    imports.wbg.__wbg_set_37837023f3d740e8 = function(arg0, arg1, arg2) {
        arg0[arg1 >>> 0] = arg2;
    };
    imports.wbg.__wbg_set_3f1d0b984ed272ed = function(arg0, arg1, arg2) {
        arg0[arg1] = arg2;
    };
    imports.wbg.__wbg_set_65595bdd868b3009 = function(arg0, arg1, arg2) {
        arg0.set(arg1, arg2 >>> 0);
    };
    imports.wbg.__wbg_set_8fc6bf8a5b1071d1 = function(arg0, arg1, arg2) {
        const ret = arg0.set(arg1, arg2);
        return ret;
    };
    imports.wbg.__wbg_set_bb8cecf6a62b9f46 = function() { return handleError(function (arg0, arg1, arg2) {
        const ret = Reflect.set(arg0, arg1, arg2);
        return ret;
    }, arguments) };
    imports.wbg.__wbg_stack_0ed75d68575b0f3c = function(arg0, arg1) {
        const ret = arg1.stack;
        const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len1 = WASM_VECTOR_LEN;
        getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
        getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
    };
    imports.wbg.__wbg_static_accessor_GLOBAL_88a902d13a557d07 = function() {
        const ret = typeof global === 'undefined' ? null : global;
        return isLikeNone(ret) ? 0 : addToExternrefTable0(ret);
    };
    imports.wbg.__wbg_static_accessor_GLOBAL_THIS_56578be7e9f832b0 = function() {
        const ret = typeof globalThis === 'undefined' ? null : globalThis;
        return isLikeNone(ret) ? 0 : addToExternrefTable0(ret);
    };
    imports.wbg.__wbg_static_accessor_SELF_37c5d418e4bf5819 = function() {
        const ret = typeof self === 'undefined' ? null : self;
        return isLikeNone(ret) ? 0 : addToExternrefTable0(ret);
    };
    imports.wbg.__wbg_static_accessor_WINDOW_5de37043a91a9c40 = function() {
        const ret = typeof window === 'undefined' ? null : window;
        return isLikeNone(ret) ? 0 : addToExternrefTable0(ret);
    };
    imports.wbg.__wbg_then_44b73946d2fb3e7d = function(arg0, arg1) {
        const ret = arg0.then(arg1);
        return ret;
    };
    imports.wbg.__wbg_value_cd1ffa7b1ab794f1 = function(arg0) {
        const ret = arg0.value;
        return ret;
    };
    imports.wbg.__wbindgen_as_number = function(arg0) {
        const ret = +arg0;
        return ret;
    };
    imports.wbg.__wbindgen_bigint_from_i64 = function(arg0) {
        const ret = arg0;
        return ret;
    };
    imports.wbg.__wbindgen_bigint_from_u64 = function(arg0) {
        const ret = BigInt.asUintN(64, arg0);
        return ret;
    };
    imports.wbg.__wbindgen_bigint_get_as_i64 = function(arg0, arg1) {
        const v = arg1;
        const ret = typeof(v) === 'bigint' ? v : undefined;
        getDataViewMemory0().setBigInt64(arg0 + 8 * 1, isLikeNone(ret) ? BigInt(0) : ret, true);
        getDataViewMemory0().setInt32(arg0 + 4 * 0, !isLikeNone(ret), true);
    };
    imports.wbg.__wbindgen_boolean_get = function(arg0) {
        const v = arg0;
        const ret = typeof(v) === 'boolean' ? (v ? 1 : 0) : 2;
        return ret;
    };
    imports.wbg.__wbindgen_cb_drop = function(arg0) {
        const obj = arg0.original;
        if (obj.cnt-- == 1) {
            obj.a = 0;
            return true;
        }
        const ret = false;
        return ret;
    };
    imports.wbg.__wbindgen_closure_wrapper2259 = function(arg0, arg1, arg2) {
        const ret = makeMutClosure(arg0, arg1, 1015, __wbg_adapter_52);
        return ret;
    };
    imports.wbg.__wbindgen_debug_string = function(arg0, arg1) {
        const ret = debugString(arg1);
        const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        const len1 = WASM_VECTOR_LEN;
        getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
        getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
    };
    imports.wbg.__wbindgen_error_new = function(arg0, arg1) {
        const ret = new Error(getStringFromWasm0(arg0, arg1));
        return ret;
    };
    imports.wbg.__wbindgen_in = function(arg0, arg1) {
        const ret = arg0 in arg1;
        return ret;
    };
    imports.wbg.__wbindgen_init_externref_table = function() {
        const table = wasm.__wbindgen_export_4;
        const offset = table.grow(4);
        table.set(0, undefined);
        table.set(offset + 0, undefined);
        table.set(offset + 1, null);
        table.set(offset + 2, true);
        table.set(offset + 3, false);
        ;
    };
    imports.wbg.__wbindgen_is_bigint = function(arg0) {
        const ret = typeof(arg0) === 'bigint';
        return ret;
    };
    imports.wbg.__wbindgen_is_function = function(arg0) {
        const ret = typeof(arg0) === 'function';
        return ret;
    };
    imports.wbg.__wbindgen_is_object = function(arg0) {
        const val = arg0;
        const ret = typeof(val) === 'object' && val !== null;
        return ret;
    };
    imports.wbg.__wbindgen_is_string = function(arg0) {
        const ret = typeof(arg0) === 'string';
        return ret;
    };
    imports.wbg.__wbindgen_is_undefined = function(arg0) {
        const ret = arg0 === undefined;
        return ret;
    };
    imports.wbg.__wbindgen_jsval_eq = function(arg0, arg1) {
        const ret = arg0 === arg1;
        return ret;
    };
    imports.wbg.__wbindgen_jsval_loose_eq = function(arg0, arg1) {
        const ret = arg0 == arg1;
        return ret;
    };
    imports.wbg.__wbindgen_memory = function() {
        const ret = wasm.memory;
        return ret;
    };
    imports.wbg.__wbindgen_number_get = function(arg0, arg1) {
        const obj = arg1;
        const ret = typeof(obj) === 'number' ? obj : undefined;
        getDataViewMemory0().setFloat64(arg0 + 8 * 1, isLikeNone(ret) ? 0 : ret, true);
        getDataViewMemory0().setInt32(arg0 + 4 * 0, !isLikeNone(ret), true);
    };
    imports.wbg.__wbindgen_number_new = function(arg0) {
        const ret = arg0;
        return ret;
    };
    imports.wbg.__wbindgen_string_get = function(arg0, arg1) {
        const obj = arg1;
        const ret = typeof(obj) === 'string' ? obj : undefined;
        var ptr1 = isLikeNone(ret) ? 0 : passStringToWasm0(ret, wasm.__wbindgen_malloc, wasm.__wbindgen_realloc);
        var len1 = WASM_VECTOR_LEN;
        getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
        getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
    };
    imports.wbg.__wbindgen_string_new = function(arg0, arg1) {
        const ret = getStringFromWasm0(arg0, arg1);
        return ret;
    };
    imports.wbg.__wbindgen_throw = function(arg0, arg1) {
        throw new Error(getStringFromWasm0(arg0, arg1));
    };

    return imports;
}

function __wbg_init_memory(imports, memory) {

}

function __wbg_finalize_init(instance, module) {
    wasm = instance.exports;
    __wbg_init.__wbindgen_wasm_module = module;
    cachedDataViewMemory0 = null;
    cachedUint8ArrayMemory0 = null;


    wasm.__wbindgen_start();
    return wasm;
}

function initSync(module) {
    if (wasm !== undefined) return wasm;


    if (typeof module !== 'undefined') {
        if (Object.getPrototypeOf(module) === Object.prototype) {
            ({module} = module)
        } else {
            console.warn('using deprecated parameters for `initSync()`; pass a single object instead')
        }
    }

    const imports = __wbg_get_imports();

    __wbg_init_memory(imports);

    if (!(module instanceof WebAssembly.Module)) {
        module = new WebAssembly.Module(module);
    }

    const instance = new WebAssembly.Instance(module, imports);

    return __wbg_finalize_init(instance, module);
}

async function __wbg_init(module_or_path) {
    if (wasm !== undefined) return wasm;


    if (typeof module_or_path !== 'undefined') {
        if (Object.getPrototypeOf(module_or_path) === Object.prototype) {
            ({module_or_path} = module_or_path)
        } else {
            console.warn('using deprecated parameters for the initialization function; pass a single object instead')
        }
    }

    if (typeof module_or_path === 'undefined') {
        module_or_path = new URL('tinymist_bg.wasm', import.meta.url);
    }
    const imports = __wbg_get_imports();

    if (typeof module_or_path === 'string' || (typeof Request === 'function' && module_or_path instanceof Request) || (typeof URL === 'function' && module_or_path instanceof URL)) {
        module_or_path = fetch(module_or_path);
    }

    __wbg_init_memory(imports);

    const { instance, module } = await __wbg_load(await module_or_path, imports);

    return __wbg_finalize_init(instance, module);
}

export { initSync };
export default __wbg_init;
```

```src/tinymist/worker.js
import { initSync, TinymistLanguageServer } from './tinymist.js';
import wasmUrl from './tinymist_bg.wasm?url';

if ('stackTraceLimit' in Error) {
  Error.stackTraceLimit = 64;
}

let bridge = null;
const events = [];

function drainEvents() {
  if (!bridge) return;
  while (events.length > 0) {
    for (const event of events.splice(0)) {
      bridge.on_event(event);
    }
  }
}

function h(res) {
  drainEvents();
  if (res && typeof res.then === 'function') {
    return res.then((resolved) => {
      drainEvents();
      return resolved;
    });
  }
  return res;
}

function isRpcErrorShape(val) {
  return (
    val !== null &&
    typeof val === 'object' &&
    typeof val.code === 'number' &&
    typeof val.message === 'string' &&
    !('capabilities' in val) &&
    !('items' in val) &&
    !('signatures' in val)
  );
}

self.onmessage = async (e) => {
  const msg = e.data;
  if (!msg || typeof msg !== 'object') return;
  if (!bridge) {
    if (msg.id !== undefined) {
      self.postMessage({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32603, message: 'Tinymist server bridge is not initialized.' },
      });
    }
    return;
  }

  // Response from client to a server-initiated request (e.g. workspace/configuration)
  if (!msg.method && msg.id !== undefined) {
    try {
      h(
        bridge.on_response({
          id: msg.id,
          result: msg.result,
          error: msg.error,
        }),
      );
    } catch (err) {
      console.error('Tinymist worker on_response error:', err);
      self.postMessage({
        jsonrpc: '2.0',
        method: 'tmLog',
        params: { data: '[on_response error] ' + (err?.message || String(err)) + '\n' },
      });
    }
    return;
  }

  // Request from client -> S
  if (msg.method && msg.id !== undefined) {
    try {
      const raw = await h(bridge.on_request(msg.method, msg.params ?? null));
      if (raw && typeof raw === 'object' && 'error' in raw && raw.error) {
        self.postMessage({ jsonrpc: '2.0', id: msg.id, error: raw.error });
      } else if (isRpcErrorShape(raw)) {
        self.postMessage({
          jsonrpc: '2.0',
          id: msg.id,
          error: { code: raw.code, message: raw.message },
        });
      } else {
        self.postMessage({
          jsonrpc: '2.0',
          id: msg.id,
          result: raw === undefined ? null : raw,
        });
      }
    } catch (err) {
      console.error('Tinymist worker request error:', msg.method, err);
      self.postMessage({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32603, message: err?.message || String(err) },
      });
    }
    return;
  }

  // Notification from client -> S
  if (msg.method && msg.id === undefined) {
    try {
      h(bridge.on_notification(msg.method, msg.params ?? null));
    } catch (err) {
      console.error('Tinymist worker notification error:', msg.method, err);
      self.postMessage({
        jsonrpc: '2.0',
        method: 'tmLog',
        params: { data: `[${msg.method} error] ${err?.message || String(err)}\n` },
      });
    }
  }
};

(async function startServer() {
  try {
    const resp = await fetch(wasmUrl);
    if (!resp.ok) {
      throw new Error(`Failed to fetch Tinymist WASM (${resp.status} ${resp.statusText}) from ${wasmUrl}`);
    }
    const wasmBytes = await resp.arrayBuffer();
    // initSync returns the wasm exports; observably using the result keeps
    // bundlers from tree-shaking the call away (exports stay undefined otherwise).
    const wasmExports = initSync({ module: wasmBytes });
    if (!wasmExports || typeof wasmExports.tinymistlanguageserver_new !== 'function') {
      throw new Error('Tinymist WASM exports failed to initialize (tinymistlanguageserver_new missing).');
    }

    const version = TinymistLanguageServer.version();
    console.log(`tinymist-web ${version} wasm is loaded...`);

    bridge = new TinymistLanguageServer({
      sendEvent: (event) => {
        events.push(event);
      },
      sendRequest: ({ id, method, params }) => {
        self.postMessage({ jsonrpc: '2.0', id, method, params });
      },
      sendNotification: ({ method, params }) => {
        self.postMessage({ jsonrpc: '2.0', method, params });
      },
      // Package spec resolver: ({ name, namespace, version }) => string path | undefined.
      // The browser worker has no package cache, so every spec is unresolvable;
      // returning undefined surfaces PackageError::NotFound instead of trapping
      // on a non-string value inside JsRegistry::resolve.
      resolveFn: () => undefined,
    });

    self.postMessage({ method: 'serverWorkerReady', version });
  } catch (err) {
    console.error('Failed to start Tinymist WASM worker:', err);
    self.postMessage({
      method: 'serverWorkerError',
      error: err?.stack || err?.message || String(err),
    });
  }
})();
```

```src/transpiler.js
// *************************************************************************/
// Extracted from new.html lines 3315-4184.

import { EditorConfig } from './config.js';
import { TypstScopeEvaluator } from './scope.js';

/*************************************************************************
 * 7. BALANCED AST SCANNER & BIDIRECTIONAL TRANSPILER
 *************************************************************************/
var TypstBidirectionalTranspiler = {
  findBalancedClose: function(src, openIdx, openChar, closeChar, maxEnd) {
    var limit = maxEnd !== undefined ? maxEnd : src.length;
    var depth = 0;
    var inQuote = null;
    for (var i = openIdx; i < limit; i++) {
      var ch = src[i];
      if (inQuote) {
        if (ch === '\\') { i++; continue; }
        if (ch === inQuote) inQuote = null;
      } else {
        if (ch === '/' && src[i + 1] === '/') {
          var nl = src.indexOf('\n', i + 2);
          if (nl === -1 || nl >= limit) break;
          i = nl;
          continue;
        }
        if (ch === '"' || ch === "'") {
          inQuote = ch;
        } else if (ch === openChar) {
          depth++;
        } else if (ch === closeChar) {
          depth--;
          if (depth === 0) return i;
        }
      }
    }
    return -1;
  },

  scanCodeStatementEnd: function(src, startPos, rangeEnd) {
    var depthParen = 0, depthBracket = 0, depthBrace = 0;
    var inQuote = null;
    var i = startPos;

    while (i < rangeEnd) {
      var ch = src[i];
      if (inQuote) {
        if (ch === '\\') { i += 2; continue; }
        if (ch === inQuote) inQuote = null;
        i++;
        continue;
      }
      if (ch === '/' && src[i + 1] === '/') {
        var nl = src.indexOf('\n', i + 2);
        i = (nl === -1 || nl > rangeEnd) ? rangeEnd : nl;
        continue;
      }
      if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '(') depthParen++;
      else if (ch === ')') depthParen = Math.max(0, depthParen - 1);
      else if (ch === '[') depthBracket++;
      else if (ch === ']') depthBracket = Math.max(0, depthBracket - 1);
      else if (ch === '{') depthBrace++;
      else if (ch === '}') depthBrace = Math.max(0, depthBrace - 1);
      else if (ch === '\n' && depthParen === 0 && depthBracket === 0 && depthBrace === 0) {
        return i;
      }
      i++;
    }
    return rangeEnd;
  },

  matchFunctionCallAt: function(src, pos, rangeEnd) {
    var limit = rangeEnd !== undefined ? rangeEnd : src.length;
    var sub = src.slice(pos, limit);
    var m = sub.match(/^#([a-zA-Z_][a-zA-Z0-9_-]*)/);
    if (!m) return null;

    var fnName = m[1];
    var cur = pos + m[0].length;
    var argsStart = -1, argsEnd = -1, argsStr = '';
    var healedParen = false;

    if (cur < limit && src[cur] === '(') {
      argsStart = cur;
      var closeParen = this.findBalancedClose(src, cur, '(', ')', limit);
      if (closeParen === -1) {
        var lineEnd = src.indexOf('\n', cur);
        if (lineEnd === -1 || lineEnd > limit) lineEnd = limit;
        argsEnd = lineEnd;
        argsStr = src.slice(argsStart + 1, lineEnd);
        cur = lineEnd;
        healedParen = true;
      } else {
        argsEnd = closeParen + 1;
        argsStr = src.slice(argsStart + 1, closeParen);
        cur = argsEnd;
      }
    }

    var wsCursor = cur;
    while (wsCursor < limit && (src[wsCursor] === ' ' || src[wsCursor] === '\t')) wsCursor++;

    var bodyStart = -1, bodyEnd = -1, hasBody = false, healedBracket = false;
    if (wsCursor < limit && src[wsCursor] === '[') {
      var closeBracket = this.findBalancedClose(src, wsCursor, '[', ']', limit);
      hasBody = true;
      bodyStart = wsCursor + 1;
      if (closeBracket !== -1) {
        bodyEnd = closeBracket;
        cur = closeBracket + 1;
      } else {
        bodyEnd = limit;
        cur = limit;
        healedBracket = true;
      }
    }

    return {
      fnName: fnName,
      callStart: pos,
      argsStart: argsStart,
      argsEnd: argsEnd,
      headerEnd: hasBody ? bodyStart : cur,
      argsStr: argsStr,
      hasArgs: argsStart !== -1,
      hasBody: hasBody,
      bodyStart: bodyStart,
      bodyEnd: bodyEnd,
      callEnd: cur,
      healed: healedParen || healedBracket
    };
  },
  // A complete `#if` match is NOT "done" while the user is still typing it: if the only text
  // trailing the statement on its line is whitespace, a partial/dangling `else` prefix, or an
  // unclosed else body — and a cursor sits within the statement's line — keep the whole span
  // as one INCOMPLETE token so the editor shows source instead of a (possibly empty) render.
  ifStillTyping: function(src, pos, stmtEnd, limit, activeCursorOffsets) {
    if (!activeCursorOffsets || !activeCursorOffsets.length) return null;
    var nlAfter = src.indexOf('\n', stmtEnd);
    var restLineEnd = (nlAfter === -1 || nlAfter > limit) ? limit : nlAfter;
    var rest = src.slice(stmtEnd, restLineEnd);
    var isElseTail =
      /^\s*(e(l(s(e)?)?)?)?\s*$/.test(rest) ||
      /^\s*else(?=\s|$|\[|\{)[\s\S]*$/.test(rest);
    if (!isElseTail) return null;
    for (var ci = 0; ci < activeCursorOffsets.length; ci++) {
      if (activeCursorOffsets[ci] > pos && activeCursorOffsets[ci] <= restLineEnd) {
        return { callEnd: restLineEnd };
      }
    }
    return null;
  },
  matchControlFlowAt: function(src, pos, rangeEnd, allowIncompleteLine, activeCursorOffsets) {
    var limit = rangeEnd !== undefined ? rangeEnd : src.length;
    if (src[pos] !== '#') return null;

    var lineEnd = src.indexOf('\n', pos);
    if (lineEnd === -1 || lineEnd > limit) lineEnd = limit;

    // 1. #{ ... } or #( ... )
    if (src[pos + 1] === '{' || src[pos + 1] === '(') {
      var openCh = src[pos + 1];
      var closeCh = openCh === '{' ? '}' : ')';
      var endIdx = this.findBalancedClose(src, pos + 1, openCh, closeCh, limit);
      if (endIdx === -1) {
        if (!allowIncompleteLine) return null;
        return {
          fnName: openCh === '{' ? 'code' : 'expr',
          callStart: pos,
          callEnd: lineEnd,
          healed: true,
          incomplete: true
        };
      }
      return {
        fnName: openCh === '{' ? 'code' : 'expr',
        callStart: pos,
        callEnd: endIdx + 1,
        healed: false,
        incomplete: false
      };
    }

    // 2. #if / #for / #while
    var kwMatch = src.slice(pos, limit).match(/^#(if|for|while)(?=\s|$)/);
    if (!kwMatch) return null;
    var kw = kwMatch[1];

    var scanHeaderToBody = function(startAt) {
      var dp = 0, db = 0, q = null;
      var k = startAt;
      while (k < limit) {
        var c = src[k];
        if (q) {
          if (c === '\\') { k += 2; continue; }
          if (c === q) q = null;
        } else if (c === '/' && src[k + 1] === '/') {
          var nl = src.indexOf('\n', k + 2);
          if (nl === -1 || nl >= limit) return -1;
          k = nl;
        } else if (c === '"' || c === "'") {
          q = c;
        } else if (c === '(') {
          dp++;
        } else if (c === ')') {
          dp = Math.max(0, dp - 1);
        } else if (dp === 0 && db === 0 && (c === '[' || c === '{')) {
          return k;
        } else if (c === '[') {
          db++;
        } else if (c === ']') {
          db = Math.max(0, db - 1);
        } else if (c === '\n' && dp === 0 && db === 0) {
          return -1;
        }
        k++;
      }
      return -1;
    };

    var cur = pos + kwMatch[0].length;
    var anyIncomplete = false;

    while (cur < limit) {
      var bodyOpen = scanHeaderToBody(cur);
      if (bodyOpen === -1) {
        if (cur === pos + kwMatch[0].length && allowIncompleteLine) {
          return {
            fnName: kw,
            callStart: pos,
            callEnd: lineEnd,
            healed: true,
            incomplete: true
          };
        }
        return null;
      }
      var openB = src[bodyOpen];
      var closeB = openB === '[' ? ']' : '}';
      var bodyClose = this.findBalancedClose(src, bodyOpen, openB, closeB, limit);
      if (bodyClose === -1) {
        if (!allowIncompleteLine) return null;
        return {
          fnName: kw,
          callStart: pos,
          callEnd: lineEnd,
          healed: true,
          incomplete: true
        };
      }
      cur = bodyClose + 1;

      if (kw !== 'if') break;

      var look = cur;
      while (look < limit && (src[look] === ' ' || src[look] === '\t' || src[look] === '\n')) {
        if (src[look] === '\n') {
          var nextNl = src.indexOf('\n', look + 1);
          var nextRest = src.slice(look + 1, nextNl === -1 ? limit : nextNl).trimStart();
          if (!/^else\b/.test(nextRest)) {
            look = cur;
            break;
          }
        }
        look++;
      }

      if (src.slice(look, limit).match(/^else(?=\s|$|\[|\{)/)) {
        cur = look + 4;
        while (cur < limit && (src[cur] === ' ' || src[cur] === '\t')) cur++;
        if (src.slice(cur, limit).match(/^if(?=\s|$)/)) {
          cur += 2;
          continue;
        }
        if (cur < limit && (src[cur] === '[' || src[cur] === '{')) {
          var eOpen = src[cur];
          var eClose = eOpen === '[' ? ']' : '}';
          var eEnd = this.findBalancedClose(src, cur, eOpen, eClose, limit);
          if (eEnd === -1) {
            if (!allowIncompleteLine) {
              var typingState = kw === 'if' ? this.ifStillTyping(src, pos, bodyClose + 1, limit, activeCursorOffsets) : null;
              if (typingState) {
                return { fnName: kw, callStart: pos, callEnd: typingState.callEnd, healed: true, incomplete: true };
              }
              return { fnName: kw, callStart: pos, callEnd: bodyClose + 1, healed: false, incomplete: false };
            }
            return { fnName: kw, callStart: pos, callEnd: lineEnd, healed: true, incomplete: true };
          }
          cur = eEnd + 1;
        } else if (allowIncompleteLine) {
          return { fnName: kw, callStart: pos, callEnd: lineEnd, healed: true, incomplete: true };
        }
      }
      break;
    }

    if (kw === 'if') {
      var stillTyping = this.ifStillTyping(src, pos, cur, limit, activeCursorOffsets);
      if (stillTyping) {
        return {
          fnName: kw,
          callStart: pos,
          callEnd: stillTyping.callEnd,
          healed: true,
          incomplete: true
        };
      }
    }

    return {
      fnName: kw,
      callStart: pos,
      callEnd: cur,
      healed: anyIncomplete,
      incomplete: anyIncomplete
    };
  },

  matchInlineCodeChainAt: function(src, pos, rangeEnd) {
    var limit = rangeEnd !== undefined ? rangeEnd : src.length;
    var head = src.slice(pos, limit).match(/^#([a-zA-Z_][a-zA-Z0-9_-]*)/);
    if (!head) return null;

    var cur = pos + head[0].length;
    var hasChain = false;

    while (cur < limit) {
      if (src[cur] === '(') {
        var cp = this.findBalancedClose(src, cur, '(', ')', limit);
        if (cp === -1) break;
        cur = cp + 1;
        hasChain = true;
      } else if (src[cur] === '[') {
        var cb = this.findBalancedClose(src, cur, '[', ']', limit);
        if (cb === -1) break;
        cur = cb + 1;
        hasChain = true;
      } else if (src[cur] === '.' && cur + 1 < limit && /[a-zA-Z_]/.test(src[cur + 1])) {
        var fm = src.slice(cur + 1, limit).match(/^[a-zA-Z_][a-zA-Z0-9_-]*/);
        if (!fm) break;
        cur += 1 + fm[0].length;
        hasChain = true;
      } else {
        break;
      }
    }

    var codeEnd = cur;
    var consumedEnd = cur;
    if (consumedEnd < limit && src[consumedEnd] === ';') {
      consumedEnd++;
    }

    return {
      ident: head[1],
      hasChain: hasChain,
      codeStart: pos,
      codeEnd: codeEnd,
      end: consumedEnd
    };
  },


  compile: function(rawSource, activeCursorOffsets) {
    var t0 = performance.now();
    var scope = TypstScopeEvaluator.createScope();
    var heals = [];
    var intermediateParts = [];
    var outline = [];

    var rawNodes = this.parseBlockRange(rawSource, 0, rawSource.length, scope, heals, intermediateParts, outline, activeCursorOffsets || []);
    var astNodes = this.groupConsecutiveCodeNodes(rawNodes, activeCursorOffsets || []);
    var elapsedMs = +(performance.now() - t0).toFixed(2);

    return {
      astNodes: astNodes,
      scope: scope,
      heals: heals,
      outline: outline,
      intermediateTypst: intermediateParts.join('\n'),
      elapsedMs: elapsedMs
    };
  },

  // Merges consecutive directive/comment lines AND keeps an active empty newline inside the code group!
  groupConsecutiveCodeNodes: function(nodes, activeCursorOffsets) {
    var out = [];
    var i = 0;
    var isCursorInNode = function(nd) {
      if (!activeCursorOffsets) return false;
      for (var k = 0; k < activeCursorOffsets.length; k++) {
        var off = activeCursorOffsets[k];
        if (off >= nd.start && off <= nd.end) return true;
      }
      return false;
    };
    while (i < nodes.length) {
      var n = nodes[i];
      if (n.type === 'container-block' && n.children) {
        n.children = this.groupConsecutiveCodeNodes(n.children, activeCursorOffsets);
      }
      if (n.type === 'directive' || n.type === 'comment-line') {
        var groupItems = [n];
        var j = i + 1;
        while (j < nodes.length) {
          var cand = nodes[j];
          if (cand.type === 'directive' || cand.type === 'comment-line') {
            groupItems.push(cand);
            j++;
          } else if (
            cand.type === 'empty-line' &&
            (isCursorInNode(cand) || (j + 1 < nodes.length && (nodes[j + 1].type === 'directive' || nodes[j + 1].type === 'comment-line')))
          ) {
            groupItems.push({
              type: 'directive',
              start: cand.start,
              callStart: cand.start,
              end: cand.start,
              raw: ''
            });
            j++;
          } else {
            break;
          }
        }
        if (groupItems.length > 1) {
          out.push({
            type: 'code-group',
            start: groupItems[0].start,
            callStart: groupItems[0].callStart,
            end: groupItems[groupItems.length - 1].end,
            items: groupItems
          });
          i = j;
          continue;
        }
      }
      out.push(n);
      i++;
    }
    return out;
  },

  parseBlockRange: function(src, rangeStart, rangeEnd, scope, heals, intermediateParts, outline, activeCursorOffsets) {
    var nodes = [];
    var pos = rangeStart;

    while (pos < rangeEnd) {
      if (src[pos] === '\n') {
        nodes.push({ type: 'empty-line', start: pos, end: pos + 1 });
        if (intermediateParts) intermediateParts.push('');
        pos += 1;
        continue;
      }

      var nextNl = src.indexOf('\n', pos);
      var lineEnd = (nextNl === -1 || nextNl > rangeEnd) ? rangeEnd : nextNl;
      var lineRaw = src.slice(pos, lineEnd);
      var trimmedLead = lineRaw.match(/^(\s*)/)[1].length;
      var contentPos = pos + trimmedLead;
      var trimmedLine = lineRaw.slice(trimmedLead);

      // 1. Line Comment // ... or Block Comment /* ... */
      if (trimmedLine.startsWith('//')) {
        nodes.push({
          type: 'comment-line',
          start: pos,
          callStart: contentPos,
          end: lineEnd,
          raw: lineRaw
        });
        if (intermediateParts) intermediateParts.push(lineRaw);
        pos = lineEnd < rangeEnd && src[lineEnd] === '\n' ? lineEnd + 1 : lineEnd;
        continue;
      }

      if (trimmedLine.startsWith('/*')) {
        var closeComm = src.indexOf('*/', contentPos + 2);
        var commEnd = (closeComm !== -1 && closeComm + 2 <= rangeEnd) ? closeComm + 2 : rangeEnd;
        nodes.push({
          type: 'comment-line',
          start: pos,
          callStart: contentPos,
          end: commEnd,
          raw: src.slice(pos, commEnd)
        });
        pos = commEnd < rangeEnd && src[commEnd] === '\n' ? commEnd + 1 : commEnd;
        continue;
      }

      // 2. Fenced Code Block ```
      if (trimmedLine.startsWith('```')) {
        var closeFenceIdx = src.indexOf('```', contentPos + 3);
        var blockEnd = rangeEnd;
        var isHealed = false;
        if (closeFenceIdx !== -1 && closeFenceIdx < rangeEnd) {
          var afterFenceNl = src.indexOf('\n', closeFenceIdx + 3);
          blockEnd = (afterFenceNl === -1 || afterFenceNl > rangeEnd) ? rangeEnd : afterFenceNl;
        } else {
          isHealed = true;
          heals.push({ type: 'unclosed-codeblock', at: contentPos, fix: 'Appended closing ```' });
        }
        nodes.push({
          type: 'codeblock',
          start: pos,
          callStart: contentPos,
          end: blockEnd,
          raw: src.slice(pos, blockEnd),
          healed: isHealed
        });
        if (intermediateParts) intermediateParts.push(src.slice(pos, blockEnd) + (isHealed ? '\n```' : ''));
        pos = blockEnd < rangeEnd && src[blockEnd] === '\n' ? blockEnd + 1 : blockEnd;
        continue;
      }

      // 3. Standalone Display Math Block ($ ... $ on its own line or multi-line $ ... $)
      if (trimmedLine.startsWith('$')) {
        var closeDollarIdx = src.indexOf('$', contentPos + 1);
        var isStandaloneSingleLine = trimmedLine.endsWith('$') && trimmedLine.length >= 2 && trimmedLine.slice(1, -1).indexOf('$') === -1;
        var isStandaloneMultiLine = false;
        var blockMathEnd = lineEnd;
        var mathClosePos = contentPos + trimmedLine.length;

        if (!isStandaloneSingleLine && closeDollarIdx !== -1 && closeDollarIdx < rangeEnd) {
          var afterCloseNl = src.indexOf('\n', closeDollarIdx + 1);
          var closeLineEnd = (afterCloseNl === -1 || afterCloseNl > rangeEnd) ? rangeEnd : afterCloseNl;
          var trailingAfterClose = src.slice(closeDollarIdx + 1, closeLineEnd).trim();
          if (trailingAfterClose === '') {
            isStandaloneMultiLine = true;
            mathClosePos = closeDollarIdx + 1;
            blockMathEnd = closeLineEnd;
          }
        }

        if (isStandaloneSingleLine || isStandaloneMultiLine) {
          var mathOpen = contentPos;
          var mSrc = src.slice(mathOpen + 1, mathClosePos - 1);
          if (outline) {
            outline.push({ kind: 'equation', level: 2, title: mSrc.trim().replace(/\s+/g, ' ').slice(0, 42) || 'Equation', offset: mathOpen });
          }
          nodes.push({
            type: 'block-math',
            start: pos,
            callStart: mathOpen,
            innerStart: mathOpen + 1,
            innerEnd: mathClosePos - 1,
            end: blockMathEnd,
            mathSrc: mSrc
          });
          if (intermediateParts) intermediateParts.push(src.slice(pos, blockMathEnd));
          pos = blockMathEnd < rangeEnd && src[blockMathEnd] === '\n' ? blockMathEnd + 1 : blockMathEnd;
          continue;
        }
      }

      // 4. Statements & Functions starting with '#'
      if (trimmedLine.startsWith('#')) {
        if (/^#(let|show|set|import|include)\b/.test(trimmedLine)) {
          var stmtEnd = this.scanCodeStatementEnd(src, contentPos, rangeEnd);
          var stmtRaw = src.slice(pos, stmtEnd);
          var stmtTrim = src.slice(contentPos, stmtEnd);

          var setMatch = stmtTrim.match(/^#set\s+([a-zA-Z_][a-zA-Z0-9_-]*)\(([\s\S]*)\)$/);
          var letFnMatch = stmtTrim.match(/^#let\s+([a-zA-Z_][a-zA-Z0-9_-]*)\(([^)]*)\)\s*=\s*([\s\S]+)$/);
          var evalVal = null;
          var varName = null;
          if (setMatch) {
            var setTarget = setMatch[1];
            var setOpenParen = stmtTrim.indexOf('(');
            var setArgsParsed = TypstScopeEvaluator.parseArgsAndCells(setMatch[2], contentPos + setOpenParen + 1, scope);
            TypstScopeEvaluator.applySetRule(setTarget, setArgsParsed, scope);
          } else if (letFnMatch) {
            varName = letFnMatch[1];
            var paramList = letFnMatch[2].split(',').map(function(p) { return p.trim(); }).filter(Boolean);
            scope.fns[varName] = { params: paramList, body: letFnMatch[3].trim() };
          } else {
            var letVarMatch = stmtTrim.match(/^#let\s+([a-zA-Z_][a-zA-Z0-9_-]*)\s*=\s*([\s\S]+)$/);
            if (letVarMatch) {
              varName = letVarMatch[1];
              evalVal = TypstScopeEvaluator.evalExpr(letVarMatch[2].trim(), scope);
              scope.vars[varName] = evalVal;
            }
          }

          nodes.push({
            type: 'directive',
            varName: varName,
            evalValue: evalVal,
            start: pos,
            callStart: contentPos,
            end: stmtEnd,
            raw: stmtRaw
          });
          if (intermediateParts) intermediateParts.push(stmtRaw);
          pos = stmtEnd < rangeEnd && src[stmtEnd] === '\n' ? stmtEnd + 1 : stmtEnd;
          continue;
        }
        var ctrlFlow = this.matchControlFlowAt(src, contentPos, rangeEnd, false, activeCursorOffsets);
        if (ctrlFlow) {
          var afterCtrlNl = src.indexOf('\n', ctrlFlow.callEnd);
          var ctrlLineEnd = (afterCtrlNl === -1 || afterCtrlNl > rangeEnd) ? rangeEnd : afterCtrlNl;
          var trailingCtrl = src.slice(ctrlFlow.callEnd, ctrlLineEnd).trim();
          if (trailingCtrl === '' || trailingCtrl.startsWith('//')) {
            nodes.push({
              type: 'typst-wasm-block',
              fnName: ctrlFlow.fnName,
              incomplete: Boolean(ctrlFlow.incomplete),
              start: pos,
              callStart: ctrlFlow.callStart,
              headerEnd: ctrlFlow.callStart + 1 + ctrlFlow.fnName.length,
              end: ctrlFlow.callEnd,
              raw: src.slice(ctrlFlow.callStart, ctrlFlow.callEnd)
            });
            if (intermediateParts) intermediateParts.push(src.slice(pos, ctrlFlow.callEnd));
            var afterCf = ctrlFlow.callEnd;
            while (afterCf < rangeEnd && (src[afterCf] === ' ' || src[afterCf] === '\t')) afterCf++;
            pos = (afterCf < rangeEnd && src[afterCf] === '\n') ? afterCf + 1 : afterCf;
            continue;
          }
        }


        var fnCall = this.matchFunctionCallAt(src, contentPos, rangeEnd);
        if (fnCall) {
          var fn = fnCall.fnName;
          var parsedArgs = TypstScopeEvaluator.parseArgsAndCells(fnCall.argsStr, fnCall.argsStart + 1, scope);

          // Render procedural / library / layout / diagram / pseudocode blocks directly with real Typst WASM!
          var isRealTypstBlockFn = (
            fn === 'layout' ||
            fn === 'context' ||
            fn === 'diagram' ||
            fn === 'canvas' ||
            fn === 'pseudocode-list' ||
            fn === 'pseudocode' ||
            fn === 'grid' ||
            fn === 'columns' ||
            (fnCall.hasArgs && fnCall.argsStr.indexOf('=>') !== -1)
          );
          if (isRealTypstBlockFn) {
            if (outline) {
              outline.push({
                kind: 'figure',
                level: 2,
                title: '#' + fn + ' block',
                offset: fnCall.callStart
              });
            }
            nodes.push({
              type: 'typst-wasm-block',
              fnName: fn,
              start: pos,
              callStart: fnCall.callStart,
              headerEnd: fnCall.hasBody ? (fnCall.bodyStart - 1) : fnCall.callEnd,
              end: fnCall.callEnd,
              raw: src.slice(fnCall.callStart, fnCall.callEnd)
            });
            if (intermediateParts) intermediateParts.push(src.slice(pos, fnCall.callEnd));
            var afterWasmBlk = fnCall.callEnd;
            while (afterWasmBlk < rangeEnd && (src[afterWasmBlk] === ' ' || src[afterWasmBlk] === '\t')) afterWasmBlk++;
            pos = (afterWasmBlk < rangeEnd && src[afterWasmBlk] === '\n') ? afterWasmBlk + 1 : afterWasmBlk;
            continue;
          }
          if (fn === 'pagebreak') {
            nodes.push({
              type: 'pagebreak',
              start: pos,
              callStart: fnCall.callStart,
              end: lineEnd,
              raw: lineRaw.trim()
            });
            if (intermediateParts) intermediateParts.push('#pagebreak()');
            pos = lineEnd < rangeEnd && src[lineEnd] === '\n' ? lineEnd + 1 : lineEnd;
            continue;
          }

          if (fn === 'image' && fnCall.hasArgs) {
            var imgPath = (parsedArgs._pos[0] && parsedArgs._pos[0].value) ? parsedArgs._pos[0].value : '';
            var imgWidth = (parsedArgs.width && parsedArgs.width.css) ? parsedArgs.width.css : EditorConfig.files.defaultImageWidth;
            if (outline) {
              outline.push({ kind: 'image', level: 2, title: imgPath || 'image', offset: fnCall.callStart });
            }
            nodes.push({
              type: 'image-block',
              path: imgPath,
              widthCss: imgWidth,
              start: pos,
              callStart: fnCall.callStart,
              end: lineEnd,
              raw: src.slice(fnCall.callStart, lineEnd)
            });
            if (intermediateParts) intermediateParts.push(lineRaw);
            pos = lineEnd < rangeEnd && src[lineEnd] === '\n' ? lineEnd + 1 : lineEnd;
            continue;
          }

          if (fn === 'table' && fnCall.hasArgs) {
            var colCount = 2;
            if (parsedArgs.columns) {
              var nCols = parseInt(parsedArgs.columns.value, 10);
              if (!isNaN(nCols) && nCols > 0) colCount = nCols;
              else if (parsedArgs.columns_raw && parsedArgs.columns_raw.startsWith('(')) {
                colCount = parsedArgs.columns_raw.split(',').length;
              }
            }
            var cells = parsedArgs._cells.map(function(c) {
              return {
                openBracket: c.openBracket,
                bodyStart: c.bodyStart,
                bodyEnd: c.bodyEnd,
                closeBracket: c.closeBracket,
                inlines: TypstBidirectionalTranspiler.parseInlines(src, c.bodyStart, c.bodyEnd, scope, heals, activeCursorOffsets)
              };
            });
            if (outline) {
              outline.push({ kind: 'table', level: 2, title: 'Table (' + colCount + ' cols)', offset: fnCall.callStart });
            }
            nodes.push({
              type: 'table-block',
              columns: colCount,
              parsedArgs: parsedArgs,
              cells: cells,
              argsStart: fnCall.argsStart + 1,
              argsEnd: fnCall.argsEnd - 1,
              argsRaw: fnCall.argsStr,
              start: pos,
              callStart: fnCall.callStart,
              headerEnd: cells.length ? cells[0].openBracket : fnCall.callEnd,
              end: fnCall.callEnd
            });
            if (intermediateParts) intermediateParts.push(src.slice(pos, fnCall.callEnd));
            var afterTbl = fnCall.callEnd;
            while (afterTbl < rangeEnd && (src[afterTbl] === ' ' || src[afterTbl] === '\t')) afterTbl++;
            pos = (afterTbl < rangeEnd && src[afterTbl] === '\n') ? afterTbl + 1 : afterTbl;
            continue;
          }

          // Support #block(text(weight: 700, 1.75em, "CS280...")) with positional args
          if ((fn === 'block' || fn === 'align' || fn === 'rect' || fn === 'showybox') && !fnCall.hasBody && fnCall.hasArgs) {
            var qStr = null;
            var nestedStyles = [];
            if (parsedArgs._nestedCalls.length > 0) {
              var nc = parsedArgs._nestedCalls[0];
              if (nc.fnName === 'text') {
                if (nc.args.weight) nestedStyles.push('font-weight:' + nc.args.weight.value);
                if (nc.args.size) nestedStyles.push('font-size:' + nc.args.size.css);
                if (nc.args.fill) nestedStyles.push('color:' + nc.args.fill.css);
                if (nc.args.style && nc.args.style.value === 'italic') nestedStyles.push('font-style:italic');
                for (var pi = 0; pi < nc.args._pos.length; pi++) {
                  if (nc.args._pos[pi].type === 'length') nestedStyles.push('font-size:' + nc.args._pos[pi].css);
                  else if (nc.args._pos[pi].type === 'color') nestedStyles.push('color:' + nc.args._pos[pi].css);
                }
                if (nc.args._quotedStrings.length > 0) {
                  qStr = nc.args._quotedStrings[nc.args._quotedStrings.length - 1];
                }
              }
            } else if (parsedArgs._quotedStrings.length > 0) {
              qStr = parsedArgs._quotedStrings[parsedArgs._quotedStrings.length - 1];
            }

            if (qStr) {
              nodes.push({
                type: 'func-quoted-block',
                fnName: fn,
                styleCss: nestedStyles.join(';'),
                start: pos,
                callStart: fnCall.callStart,
                headerEnd: qStr.quoteStart,
                quoteStart: qStr.quoteStart,
                textStart: qStr.textStart,
                textEnd: qStr.textEnd,
                quoteEnd: qStr.quoteEnd,
                end: fnCall.callEnd,
                text: qStr.text
              });
              if (intermediateParts) intermediateParts.push(lineRaw);
              pos = lineEnd < rangeEnd && src[lineEnd] === '\n' ? lineEnd + 1 : lineEnd;
              continue;
            }
          }

          // Any multi-line or block function with [...] body (e.g. #align, #rect, #block, #pseudocode-list, #figure, etc.)
          var isInlineOnlyFn = (fn === 'text' || fn === 'underline' || fn === 'h' || fn === 'box' || fn === 'comment');
          if (fnCall.hasBody && (!isInlineOnlyFn || fnCall.callEnd === lineEnd)) {
            if (!isInlineOnlyFn) {
              var isEditableContainer = (fn === 'align' || fn === 'rect' || fn === 'block');
              if (!isEditableContainer) {
                if (fn === 'figure' && outline) {
                  outline.push({ kind: 'figure', level: 2, title: 'Figure (' + (fnCall.argsStr || 'block') + ')', offset: fnCall.callStart });
                }
                nodes.push({
                  type: 'typst-wasm-block',
                  fnName: fn,
                  start: pos,
                  callStart: fnCall.callStart,
                  headerEnd: fnCall.headerEnd,
                  end: fnCall.callEnd,
                  raw: src.slice(fnCall.callStart, fnCall.callEnd)
                });
                if (intermediateParts) intermediateParts.push(src.slice(pos, fnCall.callEnd));
                var afterWasmContainer = fnCall.callEnd;
                while (afterWasmContainer < rangeEnd && (src[afterWasmContainer] === ' ' || src[afterWasmContainer] === '\t')) afterWasmContainer++;
                pos = (afterWasmContainer < rangeEnd && src[afterWasmContainer] === '\n') ? afterWasmContainer + 1 : afterWasmContainer;
                continue;
              }

              var childInter = [];
              var innerStart = fnCall.bodyStart;
              var innerEnd = fnCall.bodyEnd;
              if (innerStart < innerEnd && src[innerStart] === '\n') innerStart++;
              if (innerEnd > innerStart && src[innerEnd - 1] === '\n') innerEnd--;

              var children = this.parseBlockRange(src, innerStart, innerEnd, scope, heals, childInter, outline, activeCursorOffsets);
              nodes.push({
                type: 'container-block',
                fnName: fn,
                args: parsedArgs,
                argsRaw: fnCall.argsStr,
                hasArgs: fnCall.hasArgs,
                start: pos,
                callStart: fnCall.callStart,
                headerEnd: fnCall.headerEnd,
                bodyStart: fnCall.bodyStart,
                bodyEnd: fnCall.bodyEnd,
                end: fnCall.callEnd,
                children: children
              });
              if (intermediateParts) {
                intermediateParts.push('#' + fn + (fnCall.hasArgs ? '(' + fnCall.argsStr + ')' : '') + '[\n' + childInter.join('\n') + '\n]');
              }
              var afterCall = fnCall.callEnd;
              while (afterCall < rangeEnd && (src[afterCall] === ' ' || src[afterCall] === '\t')) afterCall++;
              pos = (afterCall < rangeEnd && src[afterCall] === '\n') ? afterCall + 1 : afterCall;
              continue;
            }
          }

          if (fn === 'v' && fnCall.hasArgs) {
            var vLen = (parsedArgs._pos[0] && parsedArgs._pos[0].css) ? parsedArgs._pos[0].css : fnCall.argsStr.trim();
            nodes.push({
              type: 'vspace',
              amount: vLen,
              argsStart: fnCall.argsStart + 1,
              argsEnd: fnCall.argsEnd - 1,
              start: pos,
              callStart: fnCall.callStart,
              end: lineEnd,
              raw: lineRaw.trim()
            });
            if (intermediateParts) intermediateParts.push(lineRaw);
            pos = lineEnd < rangeEnd && src[lineEnd] === '\n' ? lineEnd + 1 : lineEnd;
            continue;
          }

          if (fn === 'line' && fnCall.hasArgs) {
            var lengthCss = (parsedArgs.length && parsedArgs.length.css) ? parsedArgs.length.css : '100%';
            var strokeCss = '0.8pt solid #000000';
            if (parsedArgs.stroke) {
              if (parsedArgs.stroke.type === 'stroke') strokeCss = parsedArgs.stroke.css;
              else if (parsedArgs.stroke.type === 'color') strokeCss = '1pt solid ' + parsedArgs.stroke.css;
              else strokeCss = parsedArgs.stroke.css + ' solid #000000';
            }
            nodes.push({
              type: 'line-el',
              lengthCss: lengthCss,
              strokeCss: strokeCss,
              start: pos,
              callStart: fnCall.callStart,
              end: lineEnd,
              raw: lineRaw.trim()
            });
            if (intermediateParts) intermediateParts.push(lineRaw);
            pos = lineEnd < rangeEnd && src[lineEnd] === '\n' ? lineEnd + 1 : lineEnd;
            continue;
          }
          var afterFnInlineCheck = fnCall.callEnd;
          var fnRestOnLine = src.slice(afterFnInlineCheck, lineEnd).trim();
          if (fnRestOnLine !== '' && !fnRestOnLine.startsWith('//') && src.slice(fnCall.callStart, fnCall.callEnd).indexOf('\n') === -1) {
            // Fall through to paragraph inline parser when inline markup follows on the same line
          } else if (!/^#(text|underline|h|box|comment)\b/.test(trimmedLine) && (fnCall.hasArgs || fnCall.hasBody)) {
            nodes.push({
              type: 'typst-wasm-block',
              fnName: fn,
              start: pos,
              callStart: fnCall.callStart,
              headerEnd: fnCall.headerEnd,
              end: fnCall.callEnd,
              raw: src.slice(fnCall.callStart, fnCall.callEnd)
            });
            if (intermediateParts) intermediateParts.push(src.slice(pos, fnCall.callEnd));
            var afterFnCall = fnCall.callEnd;
            while (afterFnCall < rangeEnd && (src[afterFnCall] === ' ' || src[afterFnCall] === '\t')) afterFnCall++;
            pos = (afterFnCall < rangeEnd && src[afterFnCall] === '\n') ? afterFnCall + 1 : afterFnCall;
            continue;
          }
        }

        var restAfterHash = src.slice(contentPos, lineEnd);
        var ctrlInlineFollow = /^#(\{|\(|if\b|for\b|while\b)/.test(restAfterHash);
        if (!ctrlInlineFollow && !/^#(text|underline|h|box|comment)\b/.test(trimmedLine) && (!fnCall || (!fnCall.hasBody && !scope.vars[fnCall.fnName] && !scope.fns[fnCall.fnName]))) {
          var exprEnd = this.scanCodeStatementEnd(src, contentPos, rangeEnd);
          nodes.push({
            type: 'directive',
            start: pos,
            callStart: contentPos,
            end: exprEnd,
            raw: src.slice(pos, exprEnd)
          });
          if (intermediateParts) intermediateParts.push(src.slice(pos, exprEnd));
          pos = exprEnd < rangeEnd && src[exprEnd] === '\n' ? exprEnd + 1 : exprEnd;
          continue;
        }
      }

      // 5. Headings (= .. ======)
      var headingMatch = lineRaw.match(/^(\s*)(={1,6})(\s+)(.*)$/);
      if (headingMatch) {
        var leadLen = headingMatch[1].length;
        var eqLen = headingMatch[2].length;
        var spLen = headingMatch[3].length;
        var markerStart = pos + leadLen;
        var markerEnd = markerStart + eqLen + spLen;
        var hTitle = headingMatch[4].trim();
        if (outline) {
          outline.push({ kind: 'heading', level: eqLen, title: hTitle || ('Heading ' + eqLen), offset: markerEnd });
        }
        nodes.push({
          type: 'heading',
          level: eqLen,
          start: pos,
          markerStart: markerStart,
          markerEnd: markerEnd,
          end: lineEnd,
          inlines: this.parseInlines(src, markerEnd, lineEnd, scope, heals, activeCursorOffsets)
        });
        if (intermediateParts) intermediateParts.push(lineRaw);
        pos = lineEnd < rangeEnd && src[lineEnd] === '\n' ? lineEnd + 1 : lineEnd;
        continue;
      }

      // 6. Bullet List Item (- item) or Numbered List Item (+ item) with indentation depth
      var listMatch = lineRaw.match(/^(\s*)([-+])(\s+)(.*)$/);
      if (listMatch) {
        var lLead = listMatch[1].length;
        var sym = listMatch[2];
        var lSp = listMatch[3].length;
        var mStart = pos + lLead;
        var mEnd = mStart + 1 + lSp;
        nodes.push({
          type: 'list-item',
          listKind: sym === '-' ? 'bullet' : 'enum',
          indentSpaces: lLead,
          start: pos,
          markerStart: mStart,
          markerEnd: mEnd,
          end: lineEnd,
          inlines: this.parseInlines(src, mEnd, lineEnd, scope, heals, activeCursorOffsets)
        });
        if (intermediateParts) intermediateParts.push(lineRaw);
        pos = lineEnd < rangeEnd && src[lineEnd] === '\n' ? lineEnd + 1 : lineEnd;
        continue;
      }

      // 7. Paragraph Block
      var parStart = pos;
      var parInlines = [];
      var parInterLines = [];

      while (pos < rangeEnd) {
        var curNl = src.indexOf('\n', pos);
        var curLineEnd = (curNl === -1 || curNl > rangeEnd) ? rangeEnd : curNl;
        var curLineStr = src.slice(pos, curLineEnd);

        var lineInlines = this.parseInlines(src, pos, curLineEnd, scope, heals, activeCursorOffsets);
        for (var li = 0; li < lineInlines.length; li++) {
          parInlines.push(lineInlines[li]);
        }
        parInterLines.push(curLineStr);

        if (curLineEnd < rangeEnd && src[curLineEnd] === '\n') {
          var nextLineStart = curLineEnd + 1;

          if (nextLineStart < rangeEnd && src[nextLineStart] !== '\n') {
            var nextNl2 = src.indexOf('\n', nextLineStart);
            var nextLineEnd2 = (nextNl2 === -1 || nextNl2 > rangeEnd) ? rangeEnd : nextNl2;
            var nextTrim = src.slice(nextLineStart, nextLineEnd2).trim();
            var isSpecialNext = (
              nextTrim === '' ||
              nextTrim.startsWith('//') ||
              nextTrim.startsWith('/*') ||
              nextTrim.startsWith('=') ||
              nextTrim.startsWith('- ') ||
              nextTrim.startsWith('+ ') ||
              nextTrim.startsWith('```') ||
              nextTrim.startsWith('#') ||
              nextTrim.startsWith('$')
            );
            if (!isSpecialNext) {
              var isExplicitHardBreak = /(?:^|\s)\\$/.test(curLineStr.trimEnd());
              parInlines.push({
                type: isExplicitHardBreak ? 'hard-nl' : 'soft-nl',
                start: curLineEnd,
                end: curLineEnd + 1
              });
              pos = nextLineStart;
              continue;
            }
          }
          pos = curLineEnd + 1;
          break;
        } else {
          pos = curLineEnd;
          break;
        }
      }

      nodes.push({
        type: 'paragraph',
        start: parStart,
        end: parInlines.length ? parInlines[parInlines.length - 1].end : parStart,
        inlines: parInlines
      });
      if (intermediateParts) intermediateParts.push(parInterLines.join(' '));
    }

    if (rangeStart === 0 && (src.length === 0 || src[src.length - 1] === '\n')) {
      var lastNode = nodes.length ? nodes[nodes.length - 1] : null;
      if (!lastNode || lastNode.end < src.length || src.length === 0) {
        nodes.push({ type: 'empty-line', start: src.length, end: src.length });
      }
    }

    return nodes;
  },

  parseInlines: function(src, start, end, scope, heals, activeCursorOffsets) {
    var tokens = [];
    var i = start;
    var plainStart = start;

    var flushPlain = function(upTo) {
      if (upTo > plainStart) {
        tokens.push({
          type: 'text',
          start: plainStart,
          end: upTo,
          text: src.slice(plainStart, upTo)
        });
      }
    };

    while (i < end) {
      var ch = src[i];

      if (ch === '/' && src[i + 1] === '/') {
        flushPlain(i);
        tokens.push({
          type: 'inline-comment',
          start: i,
          end: end,
          raw: src.slice(i, end)
        });
        i = end;
        plainStart = i;
        break;
      }

      if (ch === '#') {
        var inlineCtrl = this.matchControlFlowAt(src, i, end, true, activeCursorOffsets);
        if (inlineCtrl && inlineCtrl.callEnd <= end) {
          flushPlain(i);
          var ctrlConsumedEnd = inlineCtrl.callEnd;
          if (!inlineCtrl.incomplete && ctrlConsumedEnd < end && src[ctrlConsumedEnd] === ';') {
            ctrlConsumedEnd++;
          }
          tokens.push({
            type: 'inline-script',
            rawCode: src.slice(i, inlineCtrl.callEnd),
            incomplete: Boolean(inlineCtrl.incomplete),
            start: i,
            end: ctrlConsumedEnd
          });
          i = ctrlConsumedEnd;
          plainStart = i;
          continue;
        }
        var fnCall = this.matchFunctionCallAt(src, i, end);
        if (fnCall && fnCall.callEnd <= end && (fnCall.hasBody || fnCall.hasArgs)) {
          flushPlain(i);
          var parsedArgs = TypstScopeEvaluator.parseArgsAndCells(fnCall.argsStr, fnCall.argsStart + 1, scope);

          if (scope && scope.fns && scope.fns[fnCall.fnName]) {
            tokens.push({
              type: 'custom-fn-call',
              fnName: fnCall.fnName,
              rawCall: src.slice(i, fnCall.callEnd),
              start: i,
              end: fnCall.callEnd
            });
            i = fnCall.callEnd;
            plainStart = i;
            continue;
          }

          var nextAfterFn = fnCall.callEnd < end ? src[fnCall.callEnd] : '';
          if (!fnCall.hasBody && (nextAfterFn === '.' || nextAfterFn === ';')) {
            var dotChain = this.matchInlineCodeChainAt(src, i, end);
            if (dotChain) {
              flushPlain(i);
              tokens.push({
                type: 'inline-script',
                rawCode: src.slice(dotChain.codeStart, dotChain.codeEnd),
                start: i,
                end: dotChain.end
              });
              i = dotChain.end;
              plainStart = i;
              continue;
            }
          }

          var posQuoted = (!fnCall.hasBody && parsedArgs._quotedStrings.length > 0)
            ? parsedArgs._quotedStrings[parsedArgs._quotedStrings.length - 1]
            : null;

          if (!fnCall.hasBody && !posQuoted && fnCall.fnName !== 'h') {
            tokens.push({
              type: 'custom-fn-call',
              fnName: fnCall.fnName,
              rawCall: src.slice(i, fnCall.callEnd),
              start: i,
              end: fnCall.callEnd
            });
            i = fnCall.callEnd;
            plainStart = i;
            continue;
          }

          var innerInlines = fnCall.hasBody
            ? this.parseInlines(src, fnCall.bodyStart, fnCall.bodyEnd, scope, heals, activeCursorOffsets)
            : (posQuoted ? [{ type: 'text', start: posQuoted.textStart, end: posQuoted.textEnd, text: posQuoted.text }] : []);

          tokens.push({
            type: 'inline-func',
            fnName: fnCall.fnName,
            args: parsedArgs,
            argsRaw: fnCall.argsStr,
            start: i,
            headerEnd: posQuoted ? posQuoted.quoteStart : fnCall.headerEnd,
            bodyStart: posQuoted ? posQuoted.textStart : fnCall.bodyStart,
            bodyEnd: posQuoted ? posQuoted.textEnd : fnCall.bodyEnd,
            end: fnCall.callEnd,
            children: innerInlines
          });
          i = fnCall.callEnd;
          plainStart = i;
          continue;
        }
        var chain = this.matchInlineCodeChainAt(src, i, end);
        if (chain) {
          flushPlain(i);
          var hasDotOrArgs = chain.codeEnd > i + 1 + chain.ident.length;
          if (!hasDotOrArgs && scope && scope.vars && Object.prototype.hasOwnProperty.call(scope.vars, chain.ident)) {
            var valObj = scope.vars[chain.ident];
            tokens.push({
              type: 'var-ref',
              varName: chain.ident,
              displayValue: String(valObj.value !== undefined ? valObj.value : valObj.css),
              start: i,
              end: chain.end
            });
          } else {
            tokens.push({
              type: 'inline-script',
              rawCode: src.slice(chain.codeStart, chain.codeEnd),
              start: i,
              end: chain.end
            });
          }
          i = chain.end;
          plainStart = i;
          continue;
        }
      }

      if (ch === '$') {
        flushPlain(i);
        var closeDollar = src.indexOf('$', i + 1);
        if (closeDollar !== -1 && closeDollar < end) {
          var mathInner = src.slice(i + 1, closeDollar);
          tokens.push({
            type: 'math',
            start: i,
            innerStart: i + 1,
            innerEnd: closeDollar,
            end: closeDollar + 1,
            mathSrc: mathInner,
            isDisplay: mathInner.startsWith(' ') && mathInner.endsWith(' '),
            healed: false
          });
          i = closeDollar + 1;
        } else {
          var unclosedMath = src.slice(i + 1, end);
          heals.push({ type: 'unclosed-math', at: i, fix: 'Auto-closed $ at end of line' });
          tokens.push({
            type: 'math',
            start: i,
            innerStart: i + 1,
            innerEnd: end,
            end: end,
            mathSrc: unclosedMath,
            isDisplay: false,
            healed: true
          });
          i = end;
        }
        plainStart = i;
        continue;
      }

      if (ch === '*' || ch === '_' || ch === '`') {
        flushPlain(i);
        var delim = ch;
        var closeIdx = src.indexOf(delim, i + 1);
        var kind = delim === '*' ? 'bold' : (delim === '_' ? 'italic' : 'code');
        if (closeIdx !== -1 && closeIdx < end) {
          tokens.push({
            type: 'styled-span',
            styleKind: kind,
            delim: delim,
            start: i,
            innerStart: i + 1,
            innerEnd: closeIdx,
            end: closeIdx + 1,
            healed: false,
            children: delim === '`'
              ? [{ type: 'text', start: i + 1, end: closeIdx, text: src.slice(i + 1, closeIdx) }]
              : this.parseInlines(src, i + 1, closeIdx, scope, heals, activeCursorOffsets)
          });
          i = closeIdx + 1;
        } else {
          heals.push({ type: 'unclosed-' + kind, at: i, fix: 'Auto-closed ' + delim + ' at end of line' });
          tokens.push({
            type: 'styled-span',
            styleKind: kind,
            delim: delim,
            start: i,
            innerStart: i + 1,
            innerEnd: end,
            end: end,
            healed: true,
            children: delim === '`'
              ? [{ type: 'text', start: i + 1, end: end, text: src.slice(i + 1, end) }]
              : this.parseInlines(src, i + 1, end, scope, heals, activeCursorOffsets)
          });
          i = end;
        }
        plainStart = i;
        continue;
      }

      i++;
    }

    flushPlain(end);
    return tokens;
  }
};

export { TypstBidirectionalTranspiler };
```

```src/universe.js
// *************************************************************************/
// Extracted from new.html lines 2670-2735.

import { EditorConfig } from './config.js';

/*************************************************************************
 * 4. REAL TYPST UNIVERSE PACKAGE REGISTRY (packages.typst.org)
 *************************************************************************/
var TypstUniverseRegistry = {
  packages: [],
  latestByName: {},
  loaded: false,
  loading: false,

  fetchRegistry: async function(onDone) {
    if (this.loading) return;
    this.loading = true;
    var statusEl = document.getElementById('pkgRegistryStatus');
    if (statusEl) statusEl.textContent = 'Syncing…';

    try {
      var resp = await fetch(EditorConfig.cdn.universeIndexUrl);
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      var data = await resp.json();
      var map = {};
      for (var i = 0; i < data.length; i++) {
        var pkg = data[i];
        if (pkg && pkg.name && pkg.version) {
          map[pkg.name] = {
            name: pkg.name,
            version: pkg.version,
            spec: '@preview/' + pkg.name + ':' + pkg.version,
            description: pkg.description || 'Typst Universe package',
            authors: pkg.authors || []
          };
        }
      }
      this.latestByName = map;
      this.packages = Object.keys(map).map(function(k) { return map[k]; });
      this.loaded = true;
      this.loading = false;
      if (statusEl) {
        statusEl.textContent = this.packages.length + ' packages';
      }
      if (onDone) onDone();
    } catch (err) {
      this.loading = false;
      if (statusEl) {
        statusEl.textContent = 'Offline';
      }
      if (onDone) onDone();
    }
  },

  search: function(query) {
    var q = String(query || '').trim().toLowerCase().replace(/^@preview\//, '');
    if (!q) return [];
    var matches = [];
    for (var i = 0; i < this.packages.length; i++) {
      var p = this.packages[i];
      if (
        p.name.toLowerCase().indexOf(q) !== -1 ||
        p.description.toLowerCase().indexOf(q) !== -1
      ) {
        matches.push(p);
        if (matches.length >= 30) break;
      }
    }
    return matches;
  }
};

export { TypstUniverseRegistry };
```

```src/vfs.js
// *************************************************************************/
// Extracted from new.html lines 2542-2668.

import { EditorConfig, EditorDefaults, showToast } from './config.js';

/*************************************************************************
 * 3. VIRTUAL FILE SYSTEM (Recursive Directories & MIME-Aware Detection)
 *************************************************************************/
var TypstVFS = {
  activeFile: EditorConfig.files.defaultMain,
  directoryHandle: null,
  files: {},

  initDefault: function() {
    this.files[EditorConfig.files.defaultMain] = {
      name: EditorConfig.files.defaultMain,
      kind: 'text',
      mime: 'text/plain',
      content: EditorDefaults.initialSource,
      handle: null,
      bytes: null
    };
  },

  normalizePath: function(name) {
    return String(name || '').trim().replace(/^(\.\/|\/)+/, '');
  },

  dataUrlToBytes: function(dataUrl) {
    if (!dataUrl || typeof dataUrl !== 'string') return null;
    var commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return null;
    var meta = dataUrl.slice(0, commaIdx);
    var body = dataUrl.slice(commaIdx + 1);
    try {
      if (meta.indexOf(';base64') !== -1) {
        var binStr = atob(body);
        var bytes = new Uint8Array(binStr.length);
        for (var i = 0; i < binStr.length; i++) {
          bytes[i] = binStr.charCodeAt(i);
        }
        return bytes;
      } else {
        var dec = decodeURIComponent(body);
        return new TextEncoder().encode(dec);
      }
    } catch (e) {
      console.error('TypstVFS.dataUrlToBytes failed:', e);
      return null;
    }
  },

  detectFileKind: function(fileOrName, mimeType) {
    if (mimeType && mimeType.indexOf('image/') === 0) return 'image';
    if (mimeType && mimeType.indexOf('text/') === 0) return 'text';
    var name = typeof fileOrName === 'string' ? fileOrName : (fileOrName && fileOrName.name ? fileOrName.name : '');
    if (/\.(png|jpg|jpeg|gif|webp|svg|bmp|ico|avif)$/i.test(name)) return 'image';
    return 'text';
  },

  putFile: function(name, content, kind, handle, mime, bytes) {
    var cleanName = this.normalizePath(name);
    var resolvedKind = kind || this.detectFileKind(cleanName, mime);
    var binBytes = bytes || null;
    if (!binBytes && resolvedKind === 'image' && typeof content === 'string' && content.indexOf('data:') === 0) {
      binBytes = this.dataUrlToBytes(content);
    }
    this.files[cleanName] = {
      name: cleanName,
      kind: resolvedKind,
      mime: mime || (resolvedKind === 'image' ? 'image/png' : 'text/plain'),
      content: content,
      bytes: binBytes,
      handle: handle || (this.files[cleanName] && this.files[cleanName].handle) || null
    };
  },

  getFile: function(name, relativeToFile) {
    var raw = String(name || '').trim();
    if (!raw) return null;
    var clean = this.normalizePath(raw);
    if (this.files[clean]) return this.files[clean];
    if (relativeToFile && !raw.startsWith('/')) {
      var baseDir = this.normalizePath(relativeToFile).split('/');
      baseDir.pop();
      var parts = raw.split('/');
      for (var i = 0; i < parts.length; i++) {
        if (parts[i] === '.' || parts[i] === '') continue;
        if (parts[i] === '..') baseDir.pop();
        else baseDir.push(parts[i]);
      }
      var relResolved = baseDir.join('/');
      if (this.files[relResolved]) return this.files[relResolved];
    }
    // Fallback by basename match
    var base = clean.split('/').pop();
    var keys = Object.keys(this.files);
    for (var k = 0; k < keys.length; k++) {
      if (keys[k] === base || keys[k].endsWith('/' + base)) {
        return this.files[keys[k]];
      }
    }
    return null;
  },

  getImageFiles: function() {
    var names = Object.keys(this.files);
    var imgs = [];
    for (var i = 0; i < names.length; i++) {
      if (this.files[names[i]].kind === 'image') imgs.push(names[i]);
    }
    return imgs;
  },
  _syncedSignatures: {},

  // Synchronize dirty VFS text & binary image files into Typst.ts WASM shadow filesystem
  syncToTypstWasm: async function(typst) {
    if (!typst) return;
    var names = Object.keys(this.files);
    for (var i = 0; i < names.length; i++) {
      var fn = names[i];
      var entry = this.files[fn];
      var vfsPath = '/' + this.normalizePath(fn);
      var sig = entry.kind === 'text'
        ? ('t:' + (typeof entry.content === 'string' ? entry.content.length + ':' + entry.content : ''))
        : ('b:' + (entry.bytes ? entry.bytes.byteLength : String(entry.content || '').length));
      if (this._syncedSignatures[vfsPath] === sig) continue;

      try {
        if (entry.kind === 'text' && typeof entry.content === 'string') {
          if (typeof typst.addSource === 'function') {
            await typst.addSource(vfsPath, entry.content);
          } else if (typeof typst.mapShadow === 'function') {
            await typst.mapShadow(vfsPath, new TextEncoder().encode(entry.content));
          }
          this._syncedSignatures[vfsPath] = sig;
        } else if (entry.kind === 'image') {
          var imgBytes = entry.bytes || this.dataUrlToBytes(entry.content);
          if (imgBytes && typeof typst.mapShadow === 'function') {
            entry.bytes = imgBytes;
            await typst.mapShadow(vfsPath, imgBytes);
            this._syncedSignatures[vfsPath] = sig;
          }
        }
      } catch (e) {
        console.warn('TypstVFS.syncToTypstWasm failed for ' + vfsPath + ':', e);
      }
    }
  },

  saveToNativeHandle: async function(name, content) {
    var entry = this.getFile(name);
    try {
      if (entry && entry.handle && entry.handle.createWritable) {
        var writable = await entry.handle.createWritable();
        await writable.write(content);
        await writable.close();
        return true;
      }
      if (this.directoryHandle && this.directoryHandle.getFileHandle) {
        var fh = await this.directoryHandle.getFileHandle(name, { create: true });
        if (entry) entry.handle = fh;
        var writable2 = await fh.createWritable();
        await writable2.write(content);
        await writable2.close();
        return true;
      }
    } catch (err) {
      console.warn('Native File API write error:', err);
    }
    return false;
  },

  readDirectoryRecursive: async function(dirHandle, prefix, state) {
    for await (var entry of dirHandle.values()) {
      var relPath = prefix ? (prefix + '/' + entry.name) : entry.name;
      if (entry.kind === 'directory') {
        if (entry.name.indexOf('.') !== 0 && entry.name !== 'node_modules') {
          await this.readDirectoryRecursive(entry, relPath, state);
        }
      } else if (entry.kind === 'file') {
        var file = await entry.getFile();
        var fKind = this.detectFileKind(file, file.type);
        if (fKind === 'image') {
          var dataUrl = await new Promise(function(resolve) {
            var fr = new FileReader();
            fr.onload = function() { resolve(fr.result); };
            fr.readAsDataURL(file);
          });
          this.putFile(relPath, dataUrl, 'image', entry, file.type);
        } else {
          try {
            var txt = await file.text();
            if (txt.indexOf(String.fromCharCode(0)) === -1) {
              this.putFile(relPath, txt, 'text', entry, file.type);
              if (!state.firstTyp && /\.typ$/i.test(relPath)) {
                state.firstTyp = relPath;
              }
            }
          } catch (e) {
            console.warn('Skipping unreadable workspace file ' + relPath + ':', e);
          }
        }
      }
    }
  },

  openNativeDirectory: async function(onLoaded) {
    if (!window.showDirectoryPicker) {
      showToast('File System Access API not supported in this browser.');
      return;
    }
    try {
      var dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
      this.directoryHandle = dirHandle;
      var state = { firstTyp: null };
      await this.readDirectoryRecursive(dirHandle, '', state);
      if (state.firstTyp) this.activeFile = state.firstTyp;
      showToast('Opened folder: ' + dirHandle.name);
      if (onLoaded) onLoaded(this.activeFile);
    } catch (err) {
      if (err && err.name !== 'AbortError') {
        showToast('Could not open folder.');
      }
    }
  }
};
TypstVFS.initDefault();

export { TypstVFS };
```

```src/wasm-bridge.js
import { $typst, TypstSnippet } from '@myriaddreamin/typst.ts/dist/esm/contrib/all-in-one-lite.mjs';
import compilerWasmUrl from '@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm?url';
import rendererWasmUrl from '@myriaddreamin/typst-ts-renderer/pkg/typst_ts_renderer_bg.wasm?url';
import { EditorConfig, showToast } from './config.js';
import { TypstVFS } from './vfs.js';
import { positionToOffset } from './tinymist/client.js';

if (typeof window !== 'undefined') {
  window.$typst = $typst;
}

function pxToPt(px) {
  return +(px * EditorConfig.page.ptPerPx).toFixed(2);
}

function normalizeTextFileName(rawPath) {
  var p = String(rawPath || '').replace(/^\/+/, '');
  return p || (TypstVFS.activeFile || EditorConfig.files.defaultMain);
}

function explainDiagnostic(message) {
  var m = String(message || '').toLowerCase();
  if (/unknown variable/.test(m)) {
    return 'This identifier is not defined in the current scope. Check spelling or declare it with #let.';
  }
  if (/unknown field|does not have field/.test(m)) {
    return 'This module or object does not expose the requested field or method.';
  }
  if (/unexpected argument|unknown argument/.test(m)) {
    return 'A named or positional argument is not accepted by this function.';
  }
  if (/missing argument/.test(m)) {
    return 'A required argument is missing from this function call.';
  }
  if (/unclosed|expected .*, found|unexpected end of/.test(m)) {
    return 'Check for a missing closing bracket ], parenthesis ), brace }, quote ", or math delimiter $.';
  }
  if (/expected .*, found/.test(m)) {
    return 'Syntax or type mismatch at this expression.';
  }
  if (/cannot apply|cannot add|cannot multiply|mismatched types/.test(m)) {
    return 'The operand types cannot be combined with this operator.';
  }
  if (/file not found|failed to load|package/.test(m)) {
    return 'Referenced file or package could not be resolved in the workspace or registry.';
  }
  if (/maximum show rule depth/.test(m)) {
    return 'Recursive #show or function expansion exceeded Typst depth limits.';
  }
  return 'Typst compiler reported an issue at this location.';
}

function parseTypstRangeString(rangeStr, rawSource) {
  var s = String(rangeStr || '').trim();
  if (!s) return { line: 0, character: 0, endLine: 0, endCharacter: 0, offset: 0, endOffset: 0 };

  var m = s.match(/^(\d+):(\d+)(?:-(\d+):(\d+))?$/);
  if (!m) return { line: 0, character: 0, endLine: 0, endCharacter: 0, offset: 0, endOffset: 0 };

  var startLine = Math.max(0, parseInt(m[1], 10));
  var startChar = Math.max(0, parseInt(m[2], 10) - 1);
  var endLine = m[3] !== undefined ? Math.max(0, parseInt(m[3], 10)) : startLine;
  var endChar = m[4] !== undefined ? Math.max(0, parseInt(m[4], 10) - 1) : startChar;

  var offset = rawSource ? positionToOffset(rawSource, { line: startLine, character: startChar }) : 0;
  var endOffset = rawSource ? positionToOffset(rawSource, { line: endLine, character: endChar }) : offset;
  return {
    line: startLine,
    character: startChar,
    endLine: endLine,
    endCharacter: endChar,
    offset: offset,
    endOffset: Math.max(offset, endOffset),
  };
}

function parseDiagnosticString(rawStr, rawSource) {
  var txt = String(rawStr || '').trim();
  if (!txt) {
    return {
      severity: 'error',
      source: 'typst',
      file: TypstVFS.activeFile || EditorConfig.files.defaultMain,
      line: 0,
      character: 0,
      offset: 0,
      endOffset: 0,
      message: 'Compilation failed',
      hint: explainDiagnostic('Compilation failed'),
    };
  }

  var sdMsgMatch = txt.match(/SourceDiagnostic\s*\{[\s\S]*?message:\s*"((?:\\.|[^"\\])*)"/);
  if (sdMsgMatch) {
    var cleanMsg = sdMsgMatch[1].replace(/\\"/g, '"').replace(/\\n/g, ' ').trim();
    var sevM = txt.match(/severity:\s*(Error|Warning|Info|Hint)/i);
    var hintsM = txt.match(/hints:\s*\[\s*"((?:\\.|[^"\\])*)"/);
    var rangeM = txt.match(/range:\s*"(\d+:\d+(?:-\d+:\d+)?)"/);
    var pos = parseTypstRangeString(rangeM ? rangeM[1] : '', rawSource);
    return {
      severity: sevM ? sevM[1].toLowerCase() : 'error',
      source: 'typst',
      file: TypstVFS.activeFile || EditorConfig.files.defaultMain,
      line: pos.line,
      character: pos.character,
      offset: pos.offset,
      endOffset: pos.endOffset,
      message: cleanMsg,
      hint: hintsM ? hintsM[1].replace(/\\"/g, '"') : explainDiagnostic(cleanMsg),
    };
  }

  var unixM = txt.match(/^([^:\n]+):(\d+:\d+(?:-\d+:\d+)?):\s*(error|warning|info|hint)\s*:\s*([\s\S]+)$/i);
  if (unixM) {
    var uPos = parseTypstRangeString(unixM[2], rawSource);
    var uMsg = unixM[4].trim();
    return {
      severity: unixM[3].toLowerCase(),
      source: 'typst',
      file: normalizeTextFileName(unixM[1]),
      line: uPos.line,
      character: uPos.character,
      offset: uPos.offset,
      endOffset: uPos.endOffset,
      message: uMsg,
      hint: explainDiagnostic(uMsg),
    };
  }

  var stripped = txt.replace(/^Error:\s*/i, '').trim();
  return {
    severity: 'error',
    source: 'typst',
    file: TypstVFS.activeFile || EditorConfig.files.defaultMain,
    line: 0,
    character: 0,
    offset: 0,
    endOffset: 0,
    message: stripped,
    hint: explainDiagnostic(stripped),
  };
}

function normalizeDiagnosticItem(item, rawSource, activeFile) {
  if (!item) return null;
  if (typeof item === 'string') {
    return parseDiagnosticString(item, rawSource);
  }
  if (typeof item === 'object') {
    if (typeof item.message === 'string' && /SourceDiagnostic\s*\{/.test(item.message)) {
      return parseDiagnosticString(item.message, rawSource);
    }
    var file = item.path ? normalizeTextFileName(item.path) : (activeFile || EditorConfig.files.defaultMain);
    var sev = String(item.severity || 'error').toLowerCase();
    var pos = { line: 0, character: 0, offset: 0, endOffset: 0 };

    if (typeof item.range === 'string') {
      var targetSrc = (TypstVFS.getFile(file)?.content) || rawSource;
      pos = parseTypstRangeString(item.range, targetSrc);
    } else if (item.range && item.range.start) {
      var lSrc = (TypstVFS.getFile(file)?.content) || rawSource;
      pos.line = item.range.start.line || 0;
      pos.character = item.range.start.character || 0;
      pos.offset = lSrc ? positionToOffset(lSrc, item.range.start) : 0;
      pos.endOffset = lSrc && item.range.end ? positionToOffset(lSrc, item.range.end) : pos.offset;
    }

    var cleanMsg = item.message
      ? String(item.message).replace(/^Error:\s*/i, '').trim()
      : 'Compilation error';
    if (/^\[object Object\]$/.test(cleanMsg)) {
      cleanMsg = 'Typst compilation error';
    }
    var rawHint = Array.isArray(item.hints) && item.hints.length > 0 ? String(item.hints[0]) : '';
    return {
      severity: sev,
      source: item.source || (item.package ? item.package : 'typst'),
      file: file,
      line: pos.line,
      character: pos.character,
      offset: pos.offset,
      endOffset: Math.max(pos.offset, pos.endOffset || pos.offset),
      message: cleanMsg,
      hint: rawHint || explainDiagnostic(cleanMsg),
    };
  }
  return parseDiagnosticString(String(item), rawSource);
}

function normalizeDiagnosticError(err, rawSource, activeFile) {
  if (Array.isArray(err)) {
    return err
      .map(function(e) { return normalizeDiagnosticItem(e, rawSource, activeFile); })
      .filter(Boolean);
  }
  if (err && Array.isArray(err.diagnostics)) {
    return err.diagnostics
      .map(function(e) { return normalizeDiagnosticItem(e, rawSource, activeFile); })
      .filter(Boolean);
  }
  var parsed = normalizeDiagnosticItem(err, rawSource, activeFile);
  return parsed ? [parsed] : [];
}

var TypstWasmBridge = {
  ready: false,
  initializing: false,
  compilerVersion: null,
  fastCompileMode: true,
  incrementalEnabled: true,

  snippetSvgCache: {},
  snippetErrorCache: {},
  lastGoodSlotSvg: {},
  lastGoodFnSvg: {},
  slotErrors: {},
  pendingSnippets: {},
  _snippetQueue: [],
  _snippetFlushScheduled: false,
  _wasmOpChain: Promise.resolve(),

  pageSvgs: [],
  pageCount: 1,
  pageWidthPt: pxToPt(EditorConfig.page.widthPx),
  pageHeightPt: pxToPt(EditorConfig.page.heightPx),
  fullSvg: '',
  naturalPageBreakOffsets: [],
  pageStartOffsets: [0],
  svgAnchorPoints: [],
  _probeCacheKey: null,
  _probeCacheVal: null,

  diagnostics: [],
  lspDiagnostics: [],
  lastCompileMs: 0,
  isCompiling: false,
  _spinnerTimer: null,
  _compileTimer: null,
  _fullDiagTimer: null,
  _lastCompiledSource: null,
  _lastCompiledFile: null,
  _compileCount: 0,
  // Scheduling state for compileDocumentFull: while a compile is executing on
  // the wasm chain, newer requests are parked (latest only) instead of being
  // debounced again; the running compile chains straight into them.
  _compileInFlight: false,
  _pendingCompileReq: null,
  _incrSupported: true,
  _renderSessionSupported: true,
  // Long-lived incremental pipeline. The SDK's withIncrementalServer and
  // runWithSession free their handle as soon as the callback settles, so both
  // are created once and held for the editor's lifetime (the callback never
  // settles). Keeping them alive is what makes compiles produce small deltas
  // (persistent IncrServer state) and lets the renderer session consume them
  _incrServer: null,
  _renderSession: null,
  _renderSessionFresh: true,
  // Deltas merged since the last coordinated full reload. The renderer keeps
  // obsolete glyph definitions alive across merges, so refresh the shared
  // state periodically instead of letting it accumulate through long edits.
  _mergedDeltaCount: 0,
  onUpdateCallback: null,
  onDiagnosticsChangeCallback: null,

  spinnerSvg:
    '<svg class="wasm-spinner" viewBox="0 0 24 24" width="14" height="14"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="42 18"/></svg>',

  _enqueueWasm: function(fn) {
    var next = this._wasmOpChain.then(fn, fn);
    this._wasmOpChain = next.catch(function() {});
    return next;
  },

  init: function(onReady) {
    var self = this;
    if (this.ready) {
      if (onReady) onReady();
      return;
    }
    if (this.initializing) {
      if (onReady) (this._readyQueue = this._readyQueue || []).push(onReady);
      return;
    }
    this.initializing = true;
    this._readyQueue = onReady ? [onReady] : [];

    function fireReady() {
      self.ready = true;
      self.initializing = false;
      var dot = document.getElementById('wasmStatusDot');
      if (dot) dot.classList.add('ready');
      self.updateBadgeStatus(false);
      var q = self._readyQueue || [];
      self._readyQueue = [];
      for (var i = 0; i < q.length; i++) {
        try {
          q[i]();
        } catch (cbErr) {
          console.error('Typst onReady callback error:', cbErr);
        }
      }
      if (self.onUpdateCallback) self.onUpdateCallback();
    }

    (async function() {
      try {
        if (!self._initOptionsApplied) {
          if (typeof $typst.use === 'function' && TypstSnippet && typeof TypstSnippet.fetchPackageRegistry === 'function') {
            $typst.use(TypstSnippet.fetchPackageRegistry());
          }
          $typst.setCompilerInitOptions({
            getModule: function() { return compilerWasmUrl; },
          });
          $typst.setRendererInitOptions({
            getModule: function() { return rendererWasmUrl; },
          });
          self._initOptionsApplied = true;
        }

        await $typst.svg({ mainContent: '$x$' });
        try {
          var compiler = await $typst.getCompiler();
          if (compiler && typeof compiler.version === 'function') {
            self.compilerVersion = compiler.version();
          }
        } catch (vErr) {
          console.warn('Could not read Typst compiler version:', vErr);
        }
        await self._initIncrementalPipeline();
        fireReady();
      } catch (err) {
        self.initializing = false;
        var errList = normalizeDiagnosticError(err, '', TypstVFS.activeFile);
        console.error('Typst WASM initialization failed:', err);
        self.diagnostics = errList.length ? errList : [{
          severity: 'error',
          source: 'typst-wasm',
          file: TypstVFS.activeFile || EditorConfig.files.defaultMain,
          line: 0,
          character: 0,
          offset: 0,
          endOffset: 0,
          message: 'Compiler failed to initialize',
          hint: explainDiagnostic('failed to load'),
        }];
        self.updateBadgeStatus(false);
        showToast('Typst compiler initialization failed');
      }
    })();
  },

  // Create the long-lived IncrementalServer + RenderSession once. Both SDK
  // entry points (withIncrementalServer / runWithSession) destroy their handle
  // when the callback's promise settles, so the callbacks below deliberately
  // never settle; the handles stay valid for the page's lifetime and are
  // reachable via self._incrServer / self._renderSession. Failing here is not
  // fatal: compile/render fall back to per-compile handles (the old pipeline).
  _initIncrementalPipeline: async function() {
    var self = this;
    if (!this.incrementalEnabled || !this._incrSupported) return;

    if (!this._incrServer) {
      try {
        var compiler = await $typst.getCompiler();
        if (compiler && typeof compiler.withIncrementalServer === 'function') {
          await new Promise(function(resolveReady) {
            compiler.withIncrementalServer(async function(srv) {
              self._incrServer = srv;
              resolveReady();
              await new Promise(function() {});
            });
          });
        }
      } catch (incrErr) {
        console.warn('Persistent IncrementalServer unavailable, falling back to per-compile servers:', incrErr);
        self._incrServer = null;
      }
    }

    if (!this._renderSession && this._renderSessionSupported) {
      try {
        var renderer = await $typst.getRenderer();
        if (renderer && typeof renderer.runWithSession === 'function') {
          await new Promise(function(resolveReady) {
            renderer.runWithSession(async function(session) {
              self._renderSession = session;
              resolveReady();
              await new Promise(function() {});
            });
          });
          this._renderSessionFresh = true;
        }
      } catch (sessErr) {
        console.warn('Persistent RenderSession unavailable, falling back to per-compile sessions:', sessErr);
        self._renderSession = null;
        this._renderSessionFresh = true;
      }
    }
  },

  // A rejected compile does not necessarily mean damaged incremental state:
  // ordinary source errors reject without changing the server. Rebase both
  // ends instead of disabling the pipeline; only give up if the reset itself
  // fails.
  _resynchronizeIncrementalState: function() {
    try {
      if (this._incrServer && typeof this._incrServer.reset === 'function') {
        this._incrServer.reset();
      } else {
        throw new Error('Incremental server cannot be reset.');
      }
      this._renderSessionFresh = true;
      this._mergedDeltaCount = 0;
    } catch (stateErr) {
      console.warn('Persistent IncrementalServer disabled after state reset failed:', stateErr);
      this._incrServer = null;
      this._incrSupported = false;
      this._renderSessionFresh = true;
      this._mergedDeltaCount = 0;
    }
  },

  resetForFileSwitch: function() {
    var self = this;
    clearTimeout(this._compileTimer);
    clearTimeout(this._fullDiagTimer);
    clearTimeout(this._spinnerTimer);
    this.isCompiling = false;
    this.lastGoodSlotSvg = {};
    this.slotErrors = {};
    this.pageSvgs = [];
    this.pageCount = 1;
    this.fullSvg = '';
    this.naturalPageBreakOffsets = [];
    this.pageStartOffsets = [0];
    this.svgAnchorPoints = [];
    this._probeCacheKey = null;
    this._probeCacheVal = null;
    this.diagnostics = [];
    this._lastCompiledSource = null;
    this._lastCompiledFile = null;
    // A parked pending compile belongs to the previous file; drop it so an
    // in-flight run (which cannot be cancelled) does not resurrect it. The
    // persistent incremental pipeline also tracks the previous file's
    // document; rebuild it full: next compile packs a whole document again
    // and the render session reloads it (see _renderVectorToSvg).
    this._pendingCompileReq = null;
    this._renderSessionFresh = true;
    this._mergedDeltaCount = 0;
    this.updateBadgeStatus(false);
    if (this.ready) {
      this._enqueueWasm(async function() {
        try {
          var compiler = await $typst.getCompiler();
          if (compiler && typeof compiler.reset === 'function') {
            await compiler.reset();
            if (self._incrServer && typeof self._incrServer.reset === 'function') {
              self._incrServer.reset();
            }
            TypstVFS._syncedSignatures = {};
          }
        } catch (e) {
          console.warn('Compiler reset on file switch skipped:', e);
        }
      });
    }
  },

  setFastCompileMode: function(enabled) {
    this.fastCompileMode = Boolean(enabled);
  },

  setLspDiagnostics: function(diags) {
    var active = TypstVFS.activeFile || EditorConfig.files.defaultMain;
    var list = Array.isArray(diags) ? diags : [];
    this.lspDiagnostics = list.map(function(d) {
      var parsed = normalizeDiagnosticItem(d, TypstVFS.getFile(active)?.content || '', active);
      return parsed;
    }).filter(Boolean);
    this.updateBadgeStatus(this.isCompiling);
    if (this.onDiagnosticsChangeCallback) this.onDiagnosticsChangeCallback();
  },

  getAllDiagnostics: function() {
    var active = TypstVFS.activeFile || EditorConfig.files.defaultMain;
    var combined = [];
    var seen = new Set();

    var pushUnique = function(d) {
      if (!d || !d.message) return;
      var k = (d.file || active) + ':' + d.line + ':' + d.character + ':' + d.message;
      if (!seen.has(k)) {
        seen.add(k);
        combined.push(d);
      }
    };

    for (var i = 0; i < this.diagnostics.length; i++) pushUnique(this.diagnostics[i]);

    var slotKeys = Object.keys(this.slotErrors);
    for (var s = 0; s < slotKeys.length; s++) {
      var sErr = this.slotErrors[slotKeys[s]];
      if (sErr) pushUnique(sErr);
    }

    if (this.diagnostics.length === 0) {
      for (var j = 0; j < this.lspDiagnostics.length; j++) pushUnique(this.lspDiagnostics[j]);
    }

    return combined;
  },

  getPageSvgs: function() {
    if (this.pageSvgs && this.pageSvgs.length > 0) return this.pageSvgs;
    return this.fullSvg ? [this.fullSvg] : [];
  },

  extractPreambleLines: function(rawSource, snippetCode, mode) {
    var statements = [];
    var i = 0;
    var len = rawSource.length;
    while (i < len) {
      var nl = rawSource.indexOf('\n', i);
      var lineEnd = nl === -1 ? len : nl;
      var line = rawSource.slice(i, lineEnd);
      var trimmed = line.trim();
      if (/^#(let|import|set|show)\b/.test(trimmed)) {
        var dp = 0;
        var db = 0;
        var dbr = 0;
        var inQ = null;
        var k = i;
        while (k < len) {
          var ch = rawSource[k];
          if (inQ) {
            if (ch === '\\') { k += 2; continue; }
            if (ch === inQ) inQ = null;
          } else {
            if (ch === '/' && rawSource[k + 1] === '/') {
              var cnl = rawSource.indexOf('\n', k + 2);
              k = cnl === -1 ? len : cnl;
              continue;
            }
            if (ch === '"' || ch === "'") inQ = ch;
            else if (ch === '(') dp++;
            else if (ch === ')') dp = Math.max(0, dp - 1);
            else if (ch === '[') db++;
            else if (ch === ']') db = Math.max(0, db - 1);
            else if (ch === '{') dbr++;
            else if (ch === '}') dbr = Math.max(0, dbr - 1);
            else if (ch === '\n' && dp === 0 && db === 0 && dbr === 0) break;
          }
          k++;
        }
        var stmt = rawSource.slice(i, k).trim();
        if (!/^#set\s+page\b/.test(stmt)) {
          statements.push(stmt);
        }
        i = k + 1;
      } else {
        i = lineEnd + 1;
      }
    }

    if (mode !== 'block-typst' && mode !== 'inline-typst' && snippetCode) {
      var nonImportText = statements
        .filter(function(s) { return !/^#import\b/.test(s); })
        .join('\n') + '\n' + snippetCode;
      statements = statements.filter(function(s) {
        if (!/^#import\b/.test(s)) return true;
        var aliasM = s.match(/\bas\s+([a-zA-Z_][a-zA-Z0-9_-]*)/);
        if (aliasM && nonImportText.indexOf(aliasM[1]) !== -1) return true;
        var colonIdx = s.indexOf(':');
        if (colonIdx !== -1) {
          var spec = s.slice(colonIdx + 1).trim();
          if (spec === '*') return false;
          var names = spec.split(',').map(function(x) { return x.trim(); }).filter(Boolean);
          for (var ni = 0; ni < names.length; ni++) {
            if (nonImportText.indexOf(names[ni]) !== -1) return true;
          }
          return false;
        }
        return false;
      });
    }

    return statements.join('\n');
  },

  normalizeSnippetSvg: function(svgStr, kind) {
    if (!svgStr) return svgStr;
    var scaleFactor = (kind === 'block-math' || kind === 'inline-math')
      ? 1.42
      : (1 / EditorConfig.page.ptPerPx);
    return svgStr.replace(/<svg\b([^>]*)>/, function(full, attrs) {
      var wMatch = attrs.match(/\bwidth="([\d.]+)(pt|px)?"/);
      var hMatch = attrs.match(/\bheight="([\d.]+)(pt|px)?"/);
      var vbMatch = attrs.match(/\bviewBox="0\s+0\s+([\d.]+)\s+([\d.]+)"/);
      var wPt = wMatch ? parseFloat(wMatch[1]) : (vbMatch ? parseFloat(vbMatch[1]) : null);
      var hPt = hMatch ? parseFloat(hMatch[1]) : (vbMatch ? parseFloat(vbMatch[2]) : null);
      if (wPt && hPt && !isNaN(wPt) && !isNaN(hPt)) {
        var wPx = (wPt * scaleFactor).toFixed(2);
        var hPx = (hPt * scaleFactor).toFixed(2);
        var newAttrs = attrs
          .replace(/\bwidth="[^"]*"/, 'width="' + wPx + 'px"')
          .replace(/\bheight="[^"]*"/, 'height="' + hPx + 'px"');
        if (newAttrs.indexOf('width=') === -1) newAttrs += ' width="' + wPx + 'px"';
        if (newAttrs.indexOf('height=') === -1) newAttrs += ' height="' + hPx + 'px"';
        return '<svg' + newAttrs + '>';
      }
      return full;
    });
  },

  getSnippetRenderState: function(snippetCode, rawSource, kind, slotKey, fnName, blockStartOffset) {
    var mode = kind || 'inline-math';
    var activeFile = TypstVFS.activeFile || EditorConfig.files.defaultMain;
    var preamble = this.extractPreambleLines(rawSource, snippetCode, mode);
    var cacheKey = activeFile + ':' + mode + ':' + preamble + '\n---\n' + snippetCode;
    var sKey = activeFile + ':' + (slotKey || (mode + ':' + (fnName || 'snippet')));
    var fKey = activeFile + ':' + mode + ':' + (fnName || '');

    if (this.snippetSvgCache[cacheKey]) {
      var goodSvg = this.snippetSvgCache[cacheKey];
      this.lastGoodSlotSvg[sKey] = goodSvg;
      if (fnName) this.lastGoodFnSvg[fKey] = goodSvg;
      delete this.slotErrors[sKey];
      return { svg: goodSvg, error: null };
    }

    var fallbackSvg = this.lastGoodSlotSvg[sKey] || (fnName && this.lastGoodFnSvg[fKey]) || null;

    if (this.snippetErrorCache[cacheKey]) {
      var cachedErr = this.snippetErrorCache[cacheKey];
      this.slotErrors[sKey] = cachedErr;
      return { svg: fallbackSvg, error: cachedErr };
    }

    if (!this.ready) {
      return { svg: fallbackSvg, error: null };
    }
    if (this.pendingSnippets[cacheKey]) {
      return { svg: fallbackSvg, error: this.slotErrors[sKey] || null };
    }

    this.pendingSnippets[cacheKey] = true;
    this._snippetQueue.push({
      cacheKey: cacheKey,
      sKey: sKey,
      fKey: fKey,
      fnName: fnName,
      mode: mode,
      preamble: preamble,
      snippetCode: snippetCode,
      activeFile: activeFile,
      blockStartOffset: typeof blockStartOffset === 'number' ? blockStartOffset : 0,
    });
    this._scheduleSnippetFlush();

    return { svg: fallbackSvg, error: this.slotErrors[sKey] || null };
  },

  _scheduleSnippetFlush: function() {
    var self = this;
    if (this._snippetFlushScheduled) return;
    this._snippetFlushScheduled = true;
    setTimeout(function() {
      self._snippetFlushScheduled = false;
      var batch = self._snippetQueue.splice(0, self._snippetQueue.length);
      if (batch.length === 0) return;

      self._enqueueWasm(async function() {
        await TypstVFS.syncToTypstWasm($typst);
        var contentWidthPt = Math.max(
          260,
          (EditorConfig.page.widthPx - EditorConfig.page.paddingH * 2) * EditorConfig.page.ptPerPx,
        ).toFixed(1);

        var anyUpdated = false;
        for (var i = 0; i < batch.length; i++) {
          var item = batch[i];
          var pageSetup;
          if (item.mode === 'block-typst') {
            pageSetup =
              '#set page(width: ' + contentWidthPt + 'pt, height: auto, margin: (x: 0pt, y: 2pt), fill: none)\n#set text(size: 11pt)\n';
          } else if (item.mode === 'inline-typst') {
            pageSetup =
              '#set page(width: auto, height: auto, margin: (x: 0.5pt, y: 1.5pt), fill: none)\n#set text(size: 11pt)\n';
          } else if (item.mode === 'block-math') {
            pageSetup =
              '#set page(width: auto, height: auto, margin: (x: 4pt, y: 4pt), fill: none)\n#set text(size: 11.5pt)\n';
          } else {
            pageSetup =
              '#set page(width: auto, height: auto, margin: (x: 1.5pt, y: 1.5pt), fill: none)\n#set text(size: 11pt)\n';
          }

          var headerPrefix = pageSetup + item.preamble + '\n';
          var fullSnippet = headerPrefix + item.snippetCode;
          try {
            var svgStr = await $typst.svg({ mainContent: fullSnippet });
            delete self.pendingSnippets[item.cacheKey];
            if (svgStr && svgStr.indexOf('<svg') !== -1) {
              var norm = self.normalizeSnippetSvg(svgStr, item.mode);
              self.snippetSvgCache[item.cacheKey] = norm;
              delete self.snippetErrorCache[item.cacheKey];
              self.lastGoodSlotSvg[item.sKey] = norm;
              if (item.fnName) self.lastGoodFnSvg[item.fKey] = norm;
              delete self.slotErrors[item.sKey];
              anyUpdated = true;
            }
          } catch (err) {
            delete self.pendingSnippets[item.cacheKey];
            var parsedList = normalizeDiagnosticError(err, fullSnippet, item.activeFile);
            var parsedErr = parsedList[0] || {
              severity: 'error',
              source: 'typst',
              file: item.activeFile,
              line: 0,
              character: 0,
              offset: item.blockStartOffset,
              endOffset: item.blockStartOffset,
              message: 'Render error in #' + (item.fnName || 'snippet'),
              hint: explainDiagnostic(''),
            };
            var headerLen = headerPrefix.length;
            var docOffset = item.blockStartOffset;
            if (parsedErr.offset >= headerLen) {
              docOffset = item.blockStartOffset + (parsedErr.offset - headerLen);
            }
            var docEntry = TypstVFS.getFile(item.activeFile);
            var docText = docEntry ? docEntry.content : '';
            var docLinesBefore = docText ? docText.slice(0, docOffset).split('\n') : [''];
            parsedErr.offset = docOffset;
            parsedErr.endOffset = docOffset;
            parsedErr.line = Math.max(0, docLinesBefore.length - 1);
            parsedErr.character = docLinesBefore[docLinesBefore.length - 1].length;

            self.snippetErrorCache[item.cacheKey] = parsedErr;
            self.slotErrors[item.sKey] = parsedErr;
            anyUpdated = true;
          }
        }
        if (anyUpdated) {
          self.updateBadgeStatus(self.isCompiling);
          if (self.onDiagnosticsChangeCallback) self.onDiagnosticsChangeCallback();
          if (self.onUpdateCallback) self.onUpdateCallback();
        }
      });
    }, EditorConfig.timing.snippetBatchMs);
  },

  getSnippetSvg: function(snippetCode, rawSource, kind, slotKey, fnName, blockStartOffset) {
    return this.getSnippetRenderState(snippetCode, rawSource, kind, slotKey, fnName, blockStartOffset).svg;
  },

  // Split a full-document SVG into per-page SVGs by string scanning instead of
  // DOMParser + XMLSerializer. Parsing a 1.5 MB document into DOM and
  // re-serializing every page dominated steady-state keystroke latency
  // (about 80 ms on a 7-page letter document); index arithmetic over the
  // same string keeps extraction in the single-digit milliseconds. The
  // renderer emits pages as flat sibling <g class="typst-page"> groups, so
  // the approach only needs matching <g>…</g> boundaries — no entity-aware
  // HTML parsing. Any structure we cannot carve up that way falls back to
  // the DOM implementation below, which stays authoritative for odd shapes.
  extractPagesFromFullSvg: function(svgStr) {
    if (!svgStr || svgStr.indexOf('<svg') === -1) return svgStr ? [svgStr] : [];
    try {
      var carved = this._carvePagesFromString(svgStr);
      if (carved) return carved;
    } catch (e) {
      console.warn('String page carving failed, falling back to DOM path:', e);
    }
    return this._extractPagesFromFullSvgDom(svgStr);
  },

  _carvePagesFromString: function(svgStr) {
    var defaultW = pxToPt(EditorConfig.page.widthPx);
    var defaultH = pxToPt(EditorConfig.page.heightPx);

    var rootOpenEnd = svgStr.indexOf('>', svgStr.indexOf('<svg'));
    var rootOpen = svgStr.slice(svgStr.indexOf('<svg'), rootOpenEnd + 1);
    if (!rootOpenEnd || rootOpen.indexOf('typst-doc') === -1) return null;

    var rootClose = svgStr.lastIndexOf('</svg>');
    if (rootClose < rootOpenEnd) return null;

    var vbMatch = rootOpen.match(/viewBox="([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)"/);
    var rootVbW = vbMatch ? parseFloat(vbMatch[3]) : defaultW;
    var rootVbH = vbMatch ? parseFloat(vbMatch[4]) : defaultH;

    var topLevel = [];
    var sharedStyles = [];
    var tagRe = /<(\/?)([a-zA-Z][\w:.-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;
    var depth = 0;
    var m;
    while ((m = tagRe.exec(svgStr)) !== null) {
      if (m.index >= rootClose) break;
      if (m[2] === 'svg') continue;
      // Raw-text script and style contents can confuse tag-boundary tracking;
      // skip them while retaining top-level styles as shared document prolog.
      // Scripts are intentionally excluded, matching the DOM extractor.
      if (m[1] !== '/' && m[4] !== '/' && (m[2] === 'script' || m[2] === 'style')) {
        var rawClose = svgStr.indexOf('</' + m[2] + '>', m.index + m[0].length);
        if (rawClose === -1) return null;
        if (depth === 0 && m[2] === 'style') {
          sharedStyles.push(svgStr.slice(m.index, rawClose + m[2].length + 3));
        }
        tagRe.lastIndex = rawClose + m[2].length + 3;
        continue;
      }
      if (m[1] === '/' && (m[2] === 'script' || m[2] === 'style')) {
        tagRe.lastIndex = m.index + m[0].length;
        continue;
      }
      var isClose = m[1] === '/';
      var isSelfClose = m[4] === '/';
      if (isClose) {
        depth--;
        if (depth === 0) {
          var node = topLevel[topLevel.length - 1];
          if (node) node.end = m.index + m[0].length;
        }
        if (depth < 0) depth = 0;
      } else if (!isSelfClose) {
        if (depth === 0) topLevel.push({ start: m.index, end: -1, openTag: m[0] });
        depth++;
      }
    }
    if (topLevel.length === 0) return null;
    for (var t = 0; t < topLevel.length; t++) {
      if (topLevel[t].end === -1) return null;
    }

    var ensuredSvg = svgStr.indexOf('xmlns:xlink') === -1
      ? svgStr.replace('<svg ', '<svg xmlns:xlink="http://www.w3.org/1999/xlink" ')
      : svgStr;

    var pageNodes = [];
    var shared = sharedStyles.slice();
    for (var i = 0; i < topLevel.length; i++) {
      var nd = topLevel[i];
      if (/^<g[\s>]/.test(nd.openTag) && nd.openTag.indexOf('typst-page') !== -1) pageNodes.push(nd);
      else shared.push(svgStr.slice(nd.start, nd.end));
    }

    if (pageNodes.length === 0) {
      if (!isNaN(rootVbW) && rootVbW > 50) this.pageWidthPt = rootVbW;
      if (!isNaN(rootVbH) && rootVbH > 50) this.pageHeightPt = rootVbH;
      return [ensuredSvg];
    }

    var xlink = rootOpen.indexOf('xmlns:xlink') === -1
      ? ' xmlns:xlink="http://www.w3.org/1999/xlink"'
      : '';

    if (pageNodes.length === 1) {
      var pg0 = pageNodes[0];
      var m0 = pg0.openTag.match(/data-page-width="([\d.]+)"/);
      var m1 = pg0.openTag.match(/data-page-height="([\d.]+)"/);
      var pw0 = m0 ? parseFloat(m0[1]) : rootVbW;
      var ph0 = m1 ? parseFloat(m1[1]) : rootVbH;
      if (!isNaN(pw0) && pw0 > 50) this.pageWidthPt = pw0;
      if (!isNaN(ph0) && ph0 > 50) this.pageHeightPt = ph0;
      return [ensuredSvg];
    }

    var yOffsets = [];
    for (var p = 0; p < pageNodes.length; p++) {
      var trMatch = pageNodes[p].openTag.match(/translate\(\s*([-\d.]+)(?:[\s,]+([-\d.]+))?\s*\)/);
      yOffsets.push(trMatch && trMatch[2] !== undefined ? parseFloat(trMatch[2]) : p * defaultH);
    }

    var sharedPrefix = shared.join('');
    var pages = [];
    for (var k = 0; k < pageNodes.length; k++) {
      var pn = pageNodes[k];
      var wMatch = pn.openTag.match(/data-page-width="([\d.]+)"/);
      var hMatch = pn.openTag.match(/data-page-height="([\d.]+)"/);
      var pw = (wMatch ? parseFloat(wMatch[1]) : 0) || rootVbW || this.pageWidthPt || defaultW;
      var inferredH = (k + 1 < yOffsets.length && yOffsets[k + 1] > yOffsets[k])
        ? yOffsets[k + 1] - yOffsets[k]
        : (rootVbH - yOffsets[k] > 50 ? rootVbH - yOffsets[k] : defaultH);
      var ph = (hMatch ? parseFloat(hMatch[1]) : 0) || inferredH || this.pageHeightPt || defaultH;
      if (k === 0) {
        this.pageWidthPt = pw;
        this.pageHeightPt = ph;
      }
      // body = full original <g (attrs)>open tag…</g>. Replace only the
      // transform attribute inside the open tag, keep every other attribute.
      var body = svgStr.slice(pn.start, pn.end);
      var openTagEnd = body.indexOf('>') + 1;
      var openTag = body.slice(0, openTagEnd);
      var openNoTransform = openTag.replace(/\s+transform="[^"]*"/, '');
      pages.push(
        '<svg class="typst-doc" viewBox="0 0 ' + pw + ' ' + ph + '" width="' + pw + 'pt" height="' + ph + 'pt" xmlns="http://www.w3.org/2000/svg"' + xlink + '>' +
          sharedPrefix +
          openNoTransform.replace('<g', '<g transform="translate(0, 0)"') +
          body.slice(openTagEnd) +
          '</svg>'
      );
    }
    return pages;
  },

  _extractPagesFromFullSvgDom: function(svgStr) {
    var defaultW = pxToPt(EditorConfig.page.widthPx);
    var defaultH = pxToPt(EditorConfig.page.heightPx);
    try {
      var ensuredSvg = svgStr;
      if (ensuredSvg.indexOf('xmlns:xlink') === -1) {
        ensuredSvg = ensuredSvg.replace('<svg ', '<svg xmlns:xlink="http://www.w3.org/1999/xlink" ');
      }
      var parser = new DOMParser();
      // Parse as HTML first: renderer SVG bytes with an unbound prefix or a
      // stray byte make the XML parser log "XML Parsing Error" to the console
      // on every keystroke, even though we recover. The HTML parser recovers
      // silently, and the structure queries below only need elements and
      // attributes, which it preserves.
      var doc = parser.parseFromString(ensuredSvg, 'text/html');
      var rootSvg = doc.querySelector('svg');
      if (!rootSvg) return [svgStr];

      var vbAttr = rootSvg.getAttribute('viewBox') || '';
      var vbParts = vbAttr.trim().split(/\s+/);
      var rootVbW = vbParts.length === 4 ? parseFloat(vbParts[2]) : defaultW;
      var rootVbH = vbParts.length === 4 ? parseFloat(vbParts[3]) : defaultH;

      var pageGroups = rootSvg.querySelectorAll('g.typst-page');
      if (!pageGroups || pageGroups.length === 0) {
        if (!isNaN(rootVbW) && rootVbW > 50) this.pageWidthPt = rootVbW;
        if (!isNaN(rootVbH) && rootVbH > 50) this.pageHeightPt = rootVbH;
        return [ensuredSvg];
      }

      if (pageGroups.length === 1) {
        var pg0 = pageGroups[0];
        var pw0 = parseFloat(pg0.getAttribute('data-page-width')) || rootVbW;
        var ph0 = parseFloat(pg0.getAttribute('data-page-height')) || rootVbH;
        if (!isNaN(pw0) && pw0 > 50) this.pageWidthPt = pw0;
        if (!isNaN(ph0) && ph0 > 50) this.pageHeightPt = ph0;
        return [ensuredSvg];
      }

      var serializer = new XMLSerializer();
      var defs = [];
      var sharedNodes = rootSvg.querySelectorAll('defs, style');
      for (var d = 0; d < sharedNodes.length; d++) {
        if (!sharedNodes[d].closest('g.typst-page')) {
          defs.push(serializer.serializeToString(sharedNodes[d]));
        }
      }

      var yOffsets = [];
      for (var pIdx = 0; pIdx < pageGroups.length; pIdx++) {
        var tr = pageGroups[pIdx].getAttribute('transform') || '';
        var trMatch = tr.match(/translate\(\s*([-\d.]+)(?:[\s,]+([-\d.]+))?\s*\)/);
        yOffsets.push(trMatch && trMatch[2] !== undefined ? parseFloat(trMatch[2]) : pIdx * defaultH);
      }

      var pages = [];
      for (var i = 0; i < pageGroups.length; i++) {
        var pg = pageGroups[i];
        var pw = parseFloat(pg.getAttribute('data-page-width')) || rootVbW || this.pageWidthPt || defaultW;
        var inferredH = (i + 1 < yOffsets.length && yOffsets[i + 1] > yOffsets[i])
          ? yOffsets[i + 1] - yOffsets[i]
          : (rootVbH - yOffsets[i] > 50 ? rootVbH - yOffsets[i] : defaultH);
        var ph = parseFloat(pg.getAttribute('data-page-height')) || inferredH || this.pageHeightPt || defaultH;
        if (i === 0) {
          this.pageWidthPt = pw;
          this.pageHeightPt = ph;
        }
        var clone = pg.cloneNode(true);
        clone.setAttribute('transform', 'translate(0, 0)');
        var pageSvg =
          '<svg class="typst-doc" viewBox="0 0 ' + pw + ' ' + ph + '" width="' + pw + 'pt" height="' + ph + 'pt" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">' +
          defs.join('') +
          serializer.serializeToString(clone) +
          '</svg>';
        pages.push(pageSvg);
      }
      return pages;
    } catch (e) {
      console.error('extractPagesFromFullSvg failed:', e);
      return [svgStr];
    }
  },

  detectNaturalPageBreaks: async function(rawSource, astNodes) {
    if (!astNodes || astNodes.length === 0) {
      return { naturalBreaks: [], pageStarts: [0], anchors: [] };
    }
    var cacheKey = (TypstVFS.activeFile || '') + ':' + rawSource;
    if (this._probeCacheKey === cacheKey && this._probeCacheVal) {
      return this._probeCacheVal;
    }

    var explicitBreaks = [];
    var probeOffsets = [];

    var addParagraphProbes = function(pStart, pEnd) {
      probeOffsets.push(pStart);
      if (pEnd - pStart > 48) {
        var step = 32;
        var cursor = pStart + step;
        while (cursor < pEnd - 12) {
          var sp = rawSource.indexOf(' ', cursor);
          if (sp === -1 || sp >= pEnd - 6) break;
          var nextPos = sp + 1;
          var prefixSlice = rawSource.slice(pStart, nextPos);
          var dollarCount = (prefixSlice.match(/\$/g) || []).length;
          var openBrk = (prefixSlice.match(/\[/g) || []).length - (prefixSlice.match(/\]/g) || []).length;
          var openPar = (prefixSlice.match(/\(/g) || []).length - (prefixSlice.match(/\)/g) || []).length;
          if (dollarCount % 2 === 0 && openBrk <= 0 && openPar <= 0 && /[a-zA-Z0-9]/.test(rawSource[nextPos] || '')) {
            probeOffsets.push(nextPos);
          }
          cursor = sp + step;
        }
      }
      if (pEnd > pStart) probeOffsets.push(pEnd);
    };

    var collectProbes = function(nodeList) {
      for (var i = 0; i < nodeList.length; i++) {
        var n = nodeList[i];
        if (n.type === 'pagebreak') {
          explicitBreaks.push(n.end);
          continue;
        }
        if (
          n.type === 'empty-line' ||
          n.type === 'directive' ||
          n.type === 'comment-line' ||
          n.type === 'code-group' ||
          n.type === 'vspace'
        ) {
          continue;
        }
        if (n.type === 'container-block' && Array.isArray(n.children)) {
          collectProbes(n.children);
          continue;
        }
        if (n.type === 'table-block' && Array.isArray(n.cells)) {
          for (var c = 0; c < n.cells.length; c++) {
            var cell = n.cells[c];
            if (cell && cell.bodyStart < cell.bodyEnd) {
              probeOffsets.push(cell.bodyStart);
            }
          }
          continue;
        }
        if (n.type === 'typst-wasm-block' && (n.fnName === 'pseudocode-list' || n.fnName === 'pseudocode')) {
          var brkOpen = rawSource.indexOf('[', n.callStart);
          if (brkOpen !== -1 && brkOpen < n.end) {
            var bodySlice = rawSource.slice(brkOpen + 1, n.end - 1);
            var lineRe = /^(\s*[+-]\s+)/gm;
            var lm;
            while ((lm = lineRe.exec(bodySlice)) !== null) {
              probeOffsets.push(brkOpen + 1 + lm.index + lm[0].length);
            }
          }
          continue;
        }
        if (n.type === 'heading' || n.type === 'list-item') {
          if (n.markerEnd !== undefined && n.markerEnd <= n.end) {
            addParagraphProbes(n.markerEnd, n.end);
          }
          continue;
        }
        if (n.type === 'func-quoted-block' && n.textStart !== undefined && n.textEnd !== undefined && n.textStart < n.textEnd) {
          probeOffsets.push(n.textStart);
          continue;
        }
        if (n.type === 'paragraph') {
          addParagraphProbes(n.start, n.end);
          continue;
        }
        probeOffsets.push(n.callStart !== undefined ? n.callStart : n.start);
      }
    };

    collectProbes(astNodes);

    probeOffsets = Array.from(new Set(probeOffsets)).sort(function(a, b) { return a - b; });

    var probeParts = [];
    var lastPos = 0;
    for (var pIdx = 0; pIdx < probeOffsets.length; pIdx++) {
      var off = probeOffsets[pIdx];
      if (off < lastPos || off > rawSource.length) continue;
      probeParts.push(rawSource.slice(lastPos, off));
      probeParts.push('#context metadata((o: ' + off + ', p: here().page(), x: here().position().x.pt(), y: here().position().y.pt())) <__pb>');
      lastPos = off;
    }
    probeParts.push(rawSource.slice(lastPos));
    var probeDoc = probeParts.join('');

    try {
      var compiler = await $typst.getCompiler();
      var probePath = '/__pagebreak_probe.typ';
      await compiler.addSource(probePath, probeDoc);
      var queried = await compiler.query({
        mainFilePath: probePath,
        selector: '<__pb>',
        field: 'value',
      });
      var results = Array.isArray(queried) ? queried : (queried ? [queried] : []);
      var naturalBreaks = [];
      var pageStarts = [0];
      var anchors = [];
      var lastPage = 1;

      for (var r = 0; r < results.length; r++) {
        var entry = results[r];
        var val = entry && entry.value !== undefined ? entry.value : entry;
        var p = Number(val?.p || val?.page);
        var o = Number(val?.o ?? val?.offset);
        var xPt = Number(val?.x ?? 0);
        var yPt = Number(val?.y ?? 0);
        if (!p || isNaN(o)) continue;
        anchors.push({ o: o, p: p, x: xPt, y: yPt });
        if (p > lastPage) {
          var prevPageStart = pageStarts[pageStarts.length - 1] || 0;
          var isExplicit = explicitBreaks.some(function(eb) { return eb <= o && eb >= prevPageStart; });
          if (!isExplicit) {
            naturalBreaks.push(o);
          }
          pageStarts.push(o);
          lastPage = p;
        }
      }
      var resVal = { naturalBreaks: naturalBreaks, pageStarts: pageStarts, anchors: anchors };
      this._probeCacheKey = cacheKey;
      this._probeCacheVal = resVal;
      return resVal;
    } catch (err) {
      console.warn('Typst natural page-break introspection failed:', err);
      return { naturalBreaks: [], pageStarts: [0], anchors: [] };
    }
  },

  _compileVector: async function(compiler, mainPath, diagMode, useIncremental) {
    // The persistent incremental server and the render session must advance
    // together: each rendered delta assumes the previously merged document.
    // Deferred diagnostic-only compiles produce unrendered intermediate
    // artifacts, so they must not consume that shared state. Callers pass
    // useIncremental=false when diagnostics are needed but the artifact will
    // not be merged into the persistent render session.
    var incremental = useIncremental !== false;
    // Preferred path: the persistent IncrementalServer (created once in
    // _initIncrementalPipeline). It remembers the previous document, so edit
    // compiles produce a compact bincode delta instead of a full artifact.
    // Feeding that delta into the persistent render session with
    // action:'merge' also reuses the renderer's module and glyph state
    // instead of redecoding the unchanged document bytes.
    if (incremental && this._incrServer && this._renderSession) {
      try {
        return await compiler.compile({
          mainFilePath: mainPath,
          format: 'vector',
          diagnostics: diagMode,
          incrementalServer: this._incrServer,
        });
      } catch (incrErr) {
        if (incrErr && (Array.isArray(incrErr) || incrErr.diagnostics)) {
          throw incrErr;
        }
        console.warn('Persistent IncrementalServer compile failed; resynchronizing:', incrErr);
        this._resynchronizeIncrementalState();
        throw incrErr;
      }
    }
    if (incremental && this.incrementalEnabled && this._incrSupported && typeof compiler.withIncrementalServer === 'function') {
      try {
        return await compiler.withIncrementalServer(async function(incrServer) {
          return await compiler.compile({
            mainFilePath: mainPath,
            format: 'vector',
            diagnostics: diagMode,
            incrementalServer: incrServer,
          });
        });
      } catch (incrErr) {
        if (incrErr && (Array.isArray(incrErr) || incrErr.diagnostics)) {
          throw incrErr;
        }
        console.warn('IncrementalServer fallback to standard compile:', incrErr);
        this._incrSupported = false;
      }
    }
    return await compiler.compile({
      mainFilePath: mainPath,
      format: 'vector',
      diagnostics: diagMode,
    });
  },

  // Load vector data into the renderer session and produce the full-document
  // SVG. The persistent session (created in _initIncrementalPipeline) is fed
  // bincode deltas via action:'merge' per keystroke: the Rust side keeps its
  // glyph/module state, so this stays O(delta) instead of O(document). A
  // 'reset' (full reload) happens when the session is fresh, after a merge
  // failure or file switch, or after a bounded run of merges keeps stale
  // renderer-side glyphs from accumulating.
  _renderVectorToSvg: async function(vectorData, mainPath) {
    var self = this;
    if (vectorData && this._renderSession && this._renderSessionSupported) {
      try {
        var session = this._renderSession;
        var action = this._renderSessionFresh ? 'reset' : 'merge';
        if (typeof session.manipulateData === 'function') {
          await session.manipulateData({ action: action, data: vectorData });
        } else if (typeof $typst.manipulateData === 'function') {
          await $typst.manipulateData(session, action, vectorData);
        } else {
          throw new Error('Render session cannot accept vector data.');
        }
        self._renderSessionFresh = false;
        // Note: never renderSvgDiff here — it emits a patch document (empty
        // page groups with data-reuse-from markers, meant for DOM patching),
        // not a standalone SVG. fullSvg consumers need the complete document,
        // so always serialize the full session state via renderSvg below. The
        // merge above still keeps glyph/module state alive on the Rust side.
        if (typeof session.renderSvg === 'function') {
          var svgOut = await session.renderSvg({ format: 'vector', renderSession: session });
          if (svgOut && svgOut.indexOf('<svg') !== -1) {
            if (action === 'reset') {
              self._mergedDeltaCount = 0;
            } else {
              self._mergedDeltaCount++;
              if (self._mergedDeltaCount >= 20) {
                // Rebase both ends of the incremental sequence after a bounded
                // run of merges. This keeps stale renderer-side glyphs from
                // accumulating indefinitely; the next compile produces a full
                // document for a freshly reset session.
                try {
                  if (self._incrServer && typeof self._incrServer.reset === 'function') {
                    self._incrServer.reset();
                  }
                  if (typeof session.reset === 'function') {
                    session.reset();
                  }
                } catch (rebaseErr) {
                  console.warn('Incremental state rebase failed:', rebaseErr);
                }
                self._renderSessionFresh = true;
                self._mergedDeltaCount = 0;
              }
            }
            return svgOut;
          }
        } else {
          throw new Error('Render session cannot render SVG.');
        }
      } catch (sessErr) {
        console.warn('Persistent RenderSession fallback to $typst.svg:', sessErr);
        // A failed merge leaves both sides in an unknown state: the session
        // relative to the current document, and the incremental server
        // relative to whoever consumes its output. Reset the increment
        // server too so the next compile packs a full document that the
        // replacement session can load with 'reset'.
        this._renderSession = null;
        this._renderSessionFresh = true;
        this._mergedDeltaCount = 0;
        try {
          if (self._incrServer && typeof self._incrServer.reset === 'function') {
            self._incrServer.reset();
          }
        } catch (resetErr) {
          console.warn('IncrementalServer reset after merge failure failed:', resetErr);
        }
        await this._initIncrementalPipeline().catch(function() {});
      }
    }
    if (vectorData && this._renderSessionSupported && typeof $typst.getRenderer === 'function') {
      try {
        var renderer = await $typst.getRenderer();
        if (renderer && typeof renderer.runWithSession === 'function') {
          var svgOut2 = await renderer.runWithSession(async function(session) {
            if (typeof session.manipulateData === 'function') {
              await session.manipulateData({ action: 'reset', data: vectorData });
            } else if (typeof renderer.manipulateData === 'function') {
              await renderer.manipulateData(session, 'reset', vectorData);
            }
            if (typeof session.renderSvg === 'function') {
              return await session.renderSvg({ format: 'vector', renderSession: session });
            }
            return null;
          });
          if (svgOut2 && svgOut2.indexOf('<svg') !== -1) {
            return svgOut2;
          }
        }
      } catch (sessErr) {
        console.warn('Incremental RenderSession fallback to $typst.svg:', sessErr);
        this._renderSessionSupported = false;
      }
    }
    if (vectorData) {
      try {
        return await $typst.svg({ vectorData: vectorData });
      } catch (vecSvgErr) {
        console.warn('vectorData SVG render fallback to mainFilePath:', vecSvgErr);
      }
    }
    return await $typst.svg({ mainFilePath: mainPath });
  },

  compileDocumentFull: function(rawSource, astNodes, cb, opts) {
    var self = this;
    if (!this.ready) return;
    var activeFile = TypstVFS.activeFile || EditorConfig.files.defaultMain;
    var force = Boolean(opts && opts.force);

    if (!force && this._lastCompiledSource === rawSource && this._lastCompiledFile === activeFile) {
      if (cb) cb(null, this.fullSvg);
      return;
    }

    clearTimeout(this._compileTimer);
    clearTimeout(this._fullDiagTimer);

    // A compile is already running for an older revision of the document.
    // Scheduling a parallel compile would defeat the debounce AND serialize a
    // doomed full-document run ahead of the latest source. Instead remember
    // only the newest request (older pending ones are obsolete) and continue
    // without debounce as soon as the in-flight run finishes — an edit made
    // while compiling costs zero extra wait beyond the compile itself.
    if (this._compileInFlight) {
      this._pendingCompileReq = {
        rawSource: rawSource,
        astNodes: astNodes,
        activeFile: activeFile,
        cb: cb,
        force: force,
      };
      return;
    }

    this._scheduleCompileRun(rawSource, astNodes, activeFile, cb, force, EditorConfig.timing.wasmCompileDebounceMs);
  },

  _scheduleCompileRun: function(rawSource, astNodes, activeFile, cb, force, delay) {
    var self = this;
    this._compileTimer = setTimeout(function() {
      clearTimeout(self._spinnerTimer);
      self._spinnerTimer = setTimeout(function() {
        self.isCompiling = true;
        self.updateBadgeStatus(true);
      }, EditorConfig.timing.spinnerShowDelayMs);

      self._compileInFlight = true;
      self._enqueueWasm(async function() {
        try {
          await TypstVFS.syncToTypstWasm($typst);
          var mainPath = '/' + TypstVFS.normalizePath(activeFile);
          var compiler = await $typst.getCompiler();
          if (compiler && typeof compiler.addSource === 'function') {
            await compiler.addSource(mainPath, rawSource);
          }

          var immediateDiagMode = self.fastCompileMode ? 'none' : 'full';
          var tCompile0 = performance.now();
          var compiled = compiler && typeof compiler.compile === 'function'
            ? await self._compileVector(compiler, mainPath, immediateDiagMode)
            : null;
          self.lastCompileMs = +(performance.now() - tCompile0).toFixed(1);
          self._compileCount++;

          if (self._compileCount % 25 === 0 && compiler && typeof compiler.evictCache === 'function') {
            try {
              await compiler.evictCache(30000);
            } catch (_) {}
          }

          var vectorData = compiled && compiled.result
            ? compiled.result
            : (compiled instanceof Uint8Array ? compiled : null);

          if (!self.fastCompileMode) {
            var rawDiags = compiled && Array.isArray(compiled.diagnostics) ? compiled.diagnostics : [];
            self.diagnostics = rawDiags
              .map(function(d) { return normalizeDiagnosticItem(d, rawSource, activeFile); })
              .filter(Boolean);
          }

          var svgStr = null;
          if (vectorData || (!self.fastCompileMode && self.diagnostics.length === 0)) {
            svgStr = await self._renderVectorToSvg(vectorData, mainPath);
          }

          clearTimeout(self._spinnerTimer);
          self.isCompiling = false;

          if (svgStr && svgStr.indexOf('<svg') !== -1) {
            self._lastCompiledSource = rawSource;
            self._lastCompiledFile = activeFile;
            self.fullSvg = svgStr;
            var extractedPages = self.extractPagesFromFullSvg(svgStr);
            self.pageSvgs = extractedPages;
            self.pageCount = extractedPages.length;

            if (self.pageWidthPt > 100) {
              EditorConfig.page.widthPx = +(self.pageWidthPt / EditorConfig.page.ptPerPx).toFixed(1);
            }
            if (self.pageHeightPt > 100) {
              EditorConfig.page.heightPx = +(self.pageHeightPt / EditorConfig.page.ptPerPx).toFixed(1);
            }

            if (!self.fastCompileMode && astNodes) {
              var breakInfo = await self.detectNaturalPageBreaks(rawSource, astNodes);
              self.naturalPageBreakOffsets = breakInfo.naturalBreaks;
              self.pageStartOffsets = breakInfo.pageStarts;
              self.svgAnchorPoints = breakInfo.anchors || [];
            }
          }

          self.updateBadgeStatus(false);
          if (self.onDiagnosticsChangeCallback) self.onDiagnosticsChangeCallback();
          if (cb) cb(null, svgStr);

          if (self.fastCompileMode) {
            self._scheduleDeferredDiagnosticsAndProbes(rawSource, astNodes, activeFile, cb);
          }
        } catch (err) {
          clearTimeout(self._spinnerTimer);
          self.isCompiling = false;
          self.diagnostics = normalizeDiagnosticError(err, rawSource, activeFile);
          self.updateBadgeStatus(false);
          if (self.onDiagnosticsChangeCallback) self.onDiagnosticsChangeCallback();
          if (cb) cb(err, null);
        } finally {
          // Hand over to whatever newer source arrived while this compile was
          // running (captured by compileDocumentFull). Zero delay: it has
          // already waited out the in-flight compile.
          self._compileInFlight = false;
          var next = self._pendingCompileReq;
          self._pendingCompileReq = null;
          if (next) {
            self._scheduleCompileRun(
              next.rawSource,
              next.astNodes,
              next.activeFile,
              next.cb,
              next.force,
              0,
            );
          }
        }
      });
    }, delay);
  },

  _scheduleDeferredDiagnosticsAndProbes: function(rawSource, astNodes, activeFile, cb) {
    var self = this;
    clearTimeout(this._fullDiagTimer);
    this._fullDiagTimer = setTimeout(function() {
      if ((TypstVFS.activeFile || EditorConfig.files.defaultMain) !== activeFile) return;
      self._enqueueWasm(async function() {
        try {
          var mainPath = '/' + TypstVFS.normalizePath(activeFile);
          var compiler = await $typst.getCompiler();
          if (!compiler || typeof compiler.compile !== 'function') return;

          var compiledFull = await self._compileVector(compiler, mainPath, 'full', false);
          var rawDiags = compiledFull && Array.isArray(compiledFull.diagnostics) ? compiledFull.diagnostics : [];
          self.diagnostics = rawDiags
            .map(function(d) { return normalizeDiagnosticItem(d, rawSource, activeFile); })
            .filter(Boolean);

          if (astNodes) {
            var breakInfo = await self.detectNaturalPageBreaks(rawSource, astNodes);
            self.naturalPageBreakOffsets = breakInfo.naturalBreaks;
            self.pageStartOffsets = breakInfo.pageStarts;
            self.svgAnchorPoints = breakInfo.anchors || [];
          }

          self.updateBadgeStatus(false);
          if (self.onDiagnosticsChangeCallback) self.onDiagnosticsChangeCallback();
          if (cb) cb(null, self.fullSvg);
        } catch (err) {
          self.diagnostics = normalizeDiagnosticError(err, rawSource, activeFile);
          self.updateBadgeStatus(false);
          if (self.onDiagnosticsChangeCallback) self.onDiagnosticsChangeCallback();
          if (cb) cb(err, null);
        }
      });
    }, EditorConfig.timing.fastDiagDebounceMs);
  },

  compilePdf: async function(rawSource) {
    if (!this.ready) {
      throw new Error('Typst WASM compiler is still initializing.');
    }
    return await this._enqueueWasm(async function() {
      await TypstVFS.syncToTypstWasm($typst);
      var mainPath = '/' + TypstVFS.normalizePath(TypstVFS.activeFile || EditorConfig.files.defaultMain);
      var compiler = await $typst.getCompiler();
      if (compiler && typeof compiler.addSource === 'function') {
        await compiler.addSource(mainPath, rawSource);
        return await $typst.pdf({ mainFilePath: mainPath });
      }
      return await $typst.pdf({ mainContent: rawSource });
    });
  },

  exportSelectedPagesPdf: async function(pageIndices) {
    if (!this.ready) {
      throw new Error('Typst WASM compiler is still initializing.');
    }
    var pages = this.getPageSvgs();
    var sorted = Array.from(new Set(pageIndices)).sort(function(a, b) { return a - b; });
    var selected = sorted.filter(function(idx) { return idx >= 0 && idx < pages.length; });
    if (selected.length === 0) {
      throw new Error('No compiled pages available for selected export.');
    }

    var self = this;
    return await this._enqueueWasm(async function() {
      var enc = new TextEncoder();
      var docLines = [];
      for (var i = 0; i < selected.length; i++) {
        var svgStr = pages[selected[i]];
        var path = '/__sel_export_page_' + i + '.svg';
        if (typeof $typst.mapShadow === 'function') {
          await $typst.mapShadow(path, enc.encode(svgStr));
        }
        var vb = svgStr.match(/viewBox="0\s+0\s+([\d.]+)\s+([\d.]+)"/);
        var wPt = vb ? vb[1] : String(self.pageWidthPt);
        var hPt = vb ? vb[2] : String(self.pageHeightPt);
        if (i > 0) docLines.push('#pagebreak()');
        docLines.push('#set page(width: ' + wPt + 'pt, height: ' + hPt + 'pt, margin: 0pt)');
        docLines.push('#image("' + path + '", width: 100%, height: 100%)');
      }
      var exportPath = '/__selected_pages_export.typ';
      if (typeof $typst.addSource === 'function') {
        await $typst.addSource(exportPath, docLines.join('\n'));
        return await $typst.pdf({ mainFilePath: exportPath });
      }
      return await $typst.pdf({ mainContent: docLines.join('\n') });
    });
  },

  exportSelectedPagesSvg: function(pageIndices) {
    var pages = this.getPageSvgs();
    var sorted = Array.from(new Set(pageIndices)).sort(function(a, b) { return a - b; });
    var selected = sorted.filter(function(idx) { return idx >= 0 && idx < pages.length; });
    if (selected.length === 0) {
      throw new Error('No compiled pages available for selected export.');
    }
    if (selected.length === 1) return pages[selected[0]];

    var gapPt = 18;
    var maxW = 0;
    var totalH = 0;
    var innerGroups = [];

    for (var i = 0; i < selected.length; i++) {
      var rawSvg = pages[selected[i]];
      var vb = rawSvg.match(/viewBox="0\s+0\s+([\d.]+)\s+([\d.]+)"/);
      var wPt = vb ? parseFloat(vb[1]) : this.pageWidthPt;
      var hPt = vb ? parseFloat(vb[2]) : this.pageHeightPt;
      if (wPt > maxW) maxW = wPt;
      var innerBody = rawSvg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
      innerGroups.push(
        '<g transform="translate(0, ' + totalH.toFixed(2) + ')">' +
          '<rect x="0" y="0" width="' + wPt + '" height="' + hPt + '" fill="#ffffff" />' +
          innerBody +
        '</g>',
      );
      totalH += hPt + (i + 1 < selected.length ? gapPt : 0);
    }

    return (
      '<svg class="typst-doc" viewBox="0 0 ' + maxW.toFixed(2) + ' ' + totalH.toFixed(2) + '" width="' + maxW.toFixed(2) + 'pt" height="' + totalH.toFixed(2) + 'pt" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">' +
      innerGroups.join('') +
      '</svg>'
    );
  },

  updateBadgeStatus: function(showSpinner) {
    var badge = document.getElementById('compilerBadge');
    var allDiags = this.getAllDiagnostics();
    var errCount = allDiags.filter(function(d) { return d.severity === 'error'; }).length;
    var warnCount = allDiags.filter(function(d) { return d.severity !== 'error'; }).length;

    if (badge) {
      if (showSpinner) {
        badge.innerHTML = this.spinnerSvg;
        badge.classList.remove('has-err', 'wasm-idle', 'wasm-live');
        badge.classList.add('wasm-loading');
      } else {
        badge.classList.remove('wasm-loading');
        if (errCount > 0) {
          badge.textContent = errCount + ' Error' + (errCount > 1 ? 's' : '');
          badge.classList.remove('wasm-live', 'wasm-idle');
          badge.classList.add('has-err');
        } else if (warnCount > 0) {
          badge.textContent = warnCount + ' Warning' + (warnCount > 1 ? 's' : '');
          badge.classList.remove('wasm-live', 'wasm-idle');
          badge.classList.add('has-err');
        } else {
          badge.innerHTML = '';
          badge.classList.remove('has-err', 'wasm-idle');
          badge.classList.add('wasm-live');
        }
      }
    }

    var errTabBadge = document.getElementById('errorsCountTabBadge');
    if (errTabBadge) {
      errTabBadge.textContent = allDiags.length > 0 ? String(allDiags.length) : '';
      errTabBadge.classList.toggle('visible', allDiags.length > 0);
    }

    var footerCompile = document.getElementById('footerCompileInfo');
    if (footerCompile) {
      footerCompile.textContent = showSpinner
        ? 'Compiling…'
        : (this.lastCompileMs > 0 ? (this.lastCompileMs + ' ms') : 'Ready');
    }
  },
};

export { TypstWasmBridge, normalizeDiagnosticItem, normalizeDiagnosticError, explainDiagnostic };
```

```vite.config.js
import { defineConfig } from 'vite';

export default defineConfig({
  server: { host: '127.0.0.1', port: 8092 },
  preview: { host: '127.0.0.1', port: 8092 },
  define: {
    global: 'globalThis',
  },
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    exclude: [
      '@myriaddreamin/typst.ts',
      '@myriaddreamin/typst-ts-web-compiler',
      '@myriaddreamin/typst-ts-renderer',
    ],
  },
  assetsInclude: ['**/*.wasm'],
});
```
