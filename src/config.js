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
    minScale: 0.15,
    zoomMin: 0.35,
    zoomMax: 2.0,
    zoomStep: 0.1,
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
    workerProbeDebounceMs: 120,
    repeatCompileDebounceMs: 120,
    spinnerShowDelayMs: 1000,
    snippetBatchMs: 16,
    lspSyncDebounceMs: 120,
    lspReadyTimeoutMs: 60000,
    lspRequestTimeoutMs: 15000,
    autosaveDebounceMs: 800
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
    '#set page(paper: "a4", margin: 1in)',
    '#set text(font: "Libertinus Serif", size: 11pt)',
    '#set par(justify: true, leading: 0.65em, spacing: 1.1em)',
    '',
    '#let author = "Jane Doe"',
    '#let col = rgb("#1D5942")',
    '#let optv(value) = $"OPT"_V (#value)$',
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
    '+ $"OPT"(i, w)$:',
    '  + if $i = 0$ or $w = 0$: return $0$',
    '  + skip item $i$: candidate $A = "OPT"(i - 1, w)$',
    '  + take item $i$: candidate $B = v_i + "OPT"(i - 1, w - w_i)$',
    '  + return $max(A, B)$',
    '',
    '== State Transition Graph',
    '#align(center)[',
    '  #grid(',
    '    columns: (1fr, auto, 1fr),',
    '    rows: (auto, auto, auto),',
    '    align: center,',
    '    inset: 8pt,',
    '    [Start], [→], [$i - 1$],',
    '    [↓], [$i, w$], [→],',
    '    [$w_i$], [←], [Skip / Take],',
    '  )',
    ']',
    '',
    '== Summary Comparison Table',
    '#table(',
    '  columns: 3,',
    '  [Algorithm], [Recurrence], [Time Bound],',
    '  [Divide & Conquer], [$T(n) = 2 T(n / 2) + O(n)$], [$O(n log n)$],',
    '  [Knapsack DP], [$optv(1) = v_1$], [$O(n W)$],',
    ')',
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

function parsePastedLinkUrl(text) {
  var url = String(text || '').trim();
  if (!url || url.length > 8000 || /[\s\u0000-\u001f\u007f]/.test(url)) return null;
  if (!/^(?:https?:\/\/|mailto:|tel:)/i.test(url)) return null;
  try {
    var parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      if (!parsed.hostname) return null;
    } else if (!parsed.pathname) {
      return null;
    }
  } catch (e) {
    return null;
  }
  return url;
}

// Where the web address that starts at `start` ends, by the rules Typst has for
// addresses in plain text, or -1 when none starts there.
function bareUrlEnd(src, start, limit) {
  var prefix = /^https?:\/\//.exec(src.slice(start, start + 8));
  if (!prefix) return -1;
  var first = start + prefix[0].length;
  var open = [];
  var i = first;
  for (; i < limit; i++) {
    var ch = src[i];
    if (ch === '[' || ch === '(') open.push(ch);
    else if (ch === ']' || ch === ')') {
      if (open.pop() !== (ch === ']' ? '[' : '(')) break;
    } else if (!/[0-9A-Za-z!#$%&*+,\-.\/:;=?@_~']/.test(ch)) break;
  }
  while (i > first && /[!,.:;?']/.test(src[i - 1])) i--;
  return first > limit ? -1 : i;
}

// Whether the `//` at `at` belongs to a web address and starts no comment.
function isUrlSlashes(src, at) {
  return /https?:$/.test(src.slice(Math.max(0, at - 6), at));
}

// What was typed as a link's destination, as Typst needs it.
function normalizeLinkUrl(text) {
  var url = String(text || '').trim();
  if (!url || /^(?:[a-z][a-z0-9+.-]*:\/\/|mailto:|tel:)/i.test(url)) return url;
  return (/^[^\s@\/:]+@[^\s@\/:]+\.[^\s@\/:]+$/.test(url) ? 'mailto:' : 'https://') + url;
}

function createTypstLink(url, content) {
  return '#link(' + JSON.stringify(url) + ')[' + content + ']';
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

export { EditorConfig, EditorDefaults, escapeHtml, parsePastedLinkUrl, bareUrlEnd, isUrlSlashes, normalizeLinkUrl, createTypstLink, showToast };
