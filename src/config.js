// *************************************************************************/
// Extracted from new.html lines 2168-2311.

/*************************************************************************
 * 1. CENTRALIZED CONFIGURATION & DEFAULTS (EditorConfig & EditorDefaults)
 *************************************************************************/
var EditorConfig = {
  cdn: {
    compilerWasm: 'https://cdn.jsdelivr.net/npm/@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm',
    rendererWasm: 'https://cdn.jsdelivr.net/npm/@myriaddreamin/typst-ts-renderer/pkg/typst_ts_renderer_bg.wasm',
    universeIndexUrl: 'https://packages.typst.org/preview/index.json'
  },
  page: {
    widthPx: 793.7,   // A4 width at 96dpi (210mm) — updated dynamically from Typst SVG viewBox
    heightPx: 1122.5, // A4 height at 96dpi (297mm)
    paddingV: 72,
    paddingH: 84,
    minScale: 0.45,
    workspaceGutter: 40,
    pngExportScale: 2
  },
  overlays: {
    lspPopupMarginX: 280,
    lspPopupMarginY: 230,
    lspPopupOffsetY: 22,
    tableMenuMarginX: 220,
    tableMenuMarginY: 160,
    tableMenuOffsetY: 4,
    toastDurationMs: 2200,
    urlRevokeDelayMs: 4000,
    modalFocusDelayMs: 20,
    printRestoreDelayMs: 300
  },
  hitTest: {
    verticalWeight: 2.5,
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
    dragSelectThresholdPx: 4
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
    defaultPastedImagePrefix: 'figure-',
    defaultPastedImageExt: '.png',
    defaultNewSectionPrefix: 'section-',
    defaultNewSectionExt: '.typ',
    defaultImageWidth: '60%',
    maxUndoHistory: 120
  }
};

var EditorDefaults = {
  snippets: {
    inlineMath: 'x_1',
    blockMath: 'optv(1) = v_1',
    underline: 'text',
    centerBlock: 'Centered content',
    rectBlock: 'Callout content',
    table: '\n#table(columns: 3, [Header 1], [Header 2], [Header 3], [Cell 1], [Cell 2], [Cell 3])\n',
    newSectionContent: '= New Section\n\nWrite Typst here.\n'
  },
  builtinPreamble: [
    '#let comment(body) = text(fill: rgb("#64748b"), style: "italic", size: 0.92em)[#"//" #body]',
    '#let pseudocode-list(body) = block(width: 100%, inset: (x: 8pt, y: 6pt), stroke: (top: 0.6pt + rgb("#cbd5e1"), bottom: 0.6pt + rgb("#cbd5e1")), fill: rgb("#f8fafc"))[#set enum(indent: 10pt, body-indent: 6pt); #body]'
  ].join('\n'),
  initialSource: [
    '// Multiple directive/comment lines compress automatically until clicked',
    '#let author = "Jane Doe"',
    '#let year = 2026',
    '#let col = rgb("#1D5942")',
    '#let optv(value) = $"OPT"_V (#value)$',
    '#block(text(weight: 700, 1.75em, "CS280 Algorithms - Homework 6"))',
    '#align(center)[',
    '  #v(6pt)',
    '  #text(size: 10pt, style: "italic")[#author — #year]',
    '  #v(-3pt)',
    '  #text(size: 22pt)[#underline(stroke: 2pt + col.transparentize(70%), offset: 4pt)[SOCI254 Quiz 2 Review]]',
    '  #v(-5pt)',
    '  #text(size: 13pt, style: "italic")[Marx, Weber, Mosca, Gramsci, Schumpeter, Lipset]',
    '  #v(8pt)',
    '  #line(length: 24%, stroke: 0.6pt)',
    '  #v(14pt)',
    ']',
    '',
    '== Dynamic Programming & Pseudocode Blocks',
    '- Equations and custom blocks compile with the real Typst WASM engine: $optv(1) = v_1$ and $ s / v = (L - V) / V $',
    '',
    '#pseudocode-list[',
    '+ $"bikepath"(M_m, M_e)$:',
    '  + if $|M_m| <= 4$: return the best pair with $f-s>=3$ by brute force#comment[This would be constant work]',
    '  + let $M_m^L$ = first half of $M_m$, $M_m^R$ = second half of $M_m$ #comment[split by mile]',
    '  + filter $M_e$ into $M_e^L$ and $M_e^R$: markers of $M_m^L$ and of $M_m^R$',
    '  + let $A$ = $"bikepath"(M_m^L, M_e^L)$ #comment[first half]',
    '  + let $B$ = $"bikepath"(M_m^R, M_e^R)$ #comment[second half]',
    '  + #comment[Now we need the straddling candidates each spanning >=3 miles]',
    '  + let $C_1, C_2, C_3 = "NULL"$',
    '  + if $|M_m^L| >= 3$:',
    '    + $C_1$ = (the last of $M_e^L$ skipping last two of $M_m^L$, the first of $M_e^R$)',
    '  + if $|M_m^L| >= 2$ and $|M_m^R| >=2$:',
    '    + $C_2$ = (the second to last of $M_m^L$, the first of $M_e^R$ skipping first of $M_m^R$)',
    '  + if $|M_m^R|>=3$:',
    '    + $C_3$ = (the last of $M_m^L$, the first of $M_e^R$ skipping the first two of $M_m^R$)',
    '  + let $C$ = Whichever of $C_1$, $C_2$, $C_3$ has the largest drop (skipping NULLs)',
    '  + return whichever of $A$, $B$, $C$ has the most decline (and is not null)',
    ']',
    '',
    '#table(columns: 3, [Theorist], [Concept], [Formula / Law], [Karl Marx], [Surplus Value], [$s / v = (L - V) / V$], [Max Weber], [Iron Cage], [$optv(1) = v_1$])',
    '',
    '#rect(fill: rgb("#f0fdf4"), stroke: 1pt + col, inset: 10pt, radius: 5pt)[',
    '  *Zero Layout Shift*: Chips are always compact, equations render via real Typst WASM SVG, double-click selects a word, and triple-click selects a paragraph.',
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
