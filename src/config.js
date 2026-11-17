// *************************************************************************/
// Extracted from new.html lines 2168-2311.

/*************************************************************************
 * 1. CENTRALIZED CONFIGURATION & DEFAULTS (EditorConfig & EditorDefaults)
 *************************************************************************/
var EditorConfig = {
  cdn: {
    universeIndexUrl: 'https://packages.typst.org/preview/index.json'
  },
  page: {
    widthPx: 793.7,   // A4 width at 96dpi (210mm) — updated dynamically from Typst SVG viewBox
    heightPx: 1122.5, // A4 height at 96dpi (297mm)
    ptPerPx: 72 / 96,
    paddingV: 72,
    paddingH: 84,
    minScale: 0.25,
    zoomMin: 0.35,
    zoomMax: 2.0,
    zoomStep: 0.1,
    workspaceGutter: 32,
    sidebarWidthPx: 184,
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
    headingPrefixes: ['=== ', '== ', '= '],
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
    '== Divide-and-Conquer Pseudocode (`lovelace`)',
    '- Toggle `#let double-space = true` in the preamble above to dynamically update document paragraph spacing.',
    '- Double-click inside any code block or paragraph to select a word; use `Option+Arrow` and `Cmd+Arrow` to navigate.',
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
    '== Responsive State Transition Graph (`fletcher`)',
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
    '  *Real Typst Rendering*: Equations, `#layout(...)` diagrams, `#pseudocode-list`, and document layout rules compile directly through the Typst WASM engine.',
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
