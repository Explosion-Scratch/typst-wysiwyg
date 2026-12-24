import { $typst, TypstSnippet, preloadRemoteFonts } from '@myriaddreamin/typst.ts/dist/esm/contrib/all-in-one-lite.mjs';
import compilerWasmUrl from '@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm?url';
import rendererWasmUrl from '@myriaddreamin/typst-ts-renderer/pkg/typst_ts_renderer_bg.wasm?url';
import { EditorConfig, showToast } from './config.js';
import { TypstVFS } from './vfs.js';
import { positionToOffset } from './tinymist/client.js';
import { typstFontUrls, collectFontFamilies, loadPageFonts, resolveSystemFontUrls } from './fonts.js';
import { TypstPackageCache } from './package-cache.js';
import { extractPreambleLines, leadingStatements } from './preamble.js';
import { figureParts, markCaptions } from './figure-source.js';
import { checkState, citationContext, isCheckbox, projectBibliographyCall, projectRoot, templatePreamble } from './doc-context.js';
import { columnAt, columnWidthPt, pageGeometry, regionKey } from './page-geometry.js';
import { refHealing } from './ref-healing.js';
import { setCompiledLabels } from './references.js';
import { carvePages, joinPages } from './svg-pages.js';
import { normalizeSnippetSvg, stripSvgFileUris } from './wasm-svg-utils.js';

if (typeof window !== 'undefined') {
  window.$typst = $typst;
}

// Snippets compile in isolation, so references (including ones inside
// #include'd files) cannot see the rest of the document. This finds the
// missing context to append, hidden, before retrying.
function missingContextFor(message, source) {
  var labels = Array.from(message.matchAll(/label\s+`?<([^>`\s]+)>`?\s+does not exist/g), function(m) { return m[1]; });
  if (!labels.length && !/does not contain a bibliography|does not exist in the bibliography/.test(message)) return null;
  if (source.indexOf('bibliography(') === -1) {
    var bib = projectBibliographyCall();
    if (bib) return '\n#place(hide[\n#show bibliography: none\n' + bib + '\n])';
  }
  // Stand in for labels defined elsewhere in the project. A label that exists
  // nowhere stays an error.
  var stubs = Array.from(new Set(labels)).filter(function(label) {
    var tag = '<' + label + '>';
    return source.indexOf('[])' + tag + '])') === -1 && Object.keys(TypstVFS.files).some(function(p) {
      var content = TypstVFS.files[p].content;
      return /\.typ$/i.test(p) && typeof content === 'string' && content.indexOf(tag) !== -1;
    });
  });
  return stubs.map(function(label) {
    return '\n#place(hide[#figure(kind: "stub", supplement: [Ref], [])<' + label + '>])';
  }).join('') || null;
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
  var startChar = Math.max(0, parseInt(m[2], 10));
  var endLine = m[3] !== undefined ? Math.max(0, parseInt(m[3], 10)) : startLine;
  var endChar = m[4] !== undefined ? Math.max(0, parseInt(m[4], 10)) : startChar;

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

function snippetKey(file, mode, head, cites, code) {
  return file + ':' + mode + ':' + (head.template ? head.template.before : head.preamble) + '\n---\n' + cites.before + code + cites.after;
}

function pickFallbackSvg(entry, code, offset) {
  if (!entry || !entry.svg) return null;
  if (typeof offset === 'number' && entry.offset === offset) return entry.svg;
  var a = String(entry.code || '');
  var b = String(code || '');
  var longest = Math.max(a.length, b.length);
  if (!longest) return entry.svg;
  var pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  var suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  return (pre + suf) / longest >= 0.6 ? entry.svg : null;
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
    var embeddedHintsIdx = !rawHint ? cleanMsg.indexOf(', hints: ') : -1;
    if (embeddedHintsIdx !== -1) {
      rawHint = cleanMsg.slice(embeddedHintsIdx + 9).trim();
      cleanMsg = cleanMsg.slice(0, embeddedHintsIdx).trim();
    }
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

function formatCompileErrorMessage(err, rawSource, activeFile) {
  if (!err) return 'Unknown compilation error';
  if (err instanceof Error && err.message && !/SourceDiagnostic\s*\{|^\[object Object\]$/.test(err.message)) {
    return err.message;
  }
  var diags = normalizeDiagnosticError(err, rawSource, activeFile);
  if (diags.length > 0) {
    return diags.slice(0, 2).map(function(d) {
      var loc = d.line > 0 ? ('Line ' + (d.line + 1) + ': ') : '';
      var msg = d.message || 'Compilation error';
      var hint = d.hint && !msg.includes(d.hint) ? (' — ' + d.hint) : '';
      return loc + msg + hint;
    }).join(' | ');
  }
  if (typeof err === 'object') {
    if (typeof err.message === 'string' && err.message) return err.message;
    try {
      var s = JSON.stringify(err);
      if (s && s !== '{}') return s;
    } catch (_) {}
  }
  return String(err);
}

// The text and paragraph settings in effect where a paragraph starts.
// A heading can be printed again, in an outline or the header of a page. Its
// place is the last one within the margins.
function withoutReprints(results) {
  var valueOf = function(entry) { return entry && entry.value !== undefined ? entry.value : entry; };
  var seen = new Map();
  results.forEach(function(entry, i) {
    var val = valueOf(entry);
    if (!val || val.o === undefined || !val.g) return;
    var list = seen.get(val.o);
    if (list) list.push(i);
    else seen.set(val.o, [i]);
  });
  var drop = new Set();
  seen.forEach(function(list) {
    if (list.length < 2) return;
    var inside = list.filter(function(i) {
      var val = valueOf(results[i]);
      var geo = pageGeometry(val.g);
      return val.y >= geo.top - 1 && val.y <= geo.height - geo.bottom + 1;
    });
    var keep = inside.length ? inside[inside.length - 1] : list[list.length - 1];
    list.forEach(function(i) { if (i !== keep) drop.add(i); });
  });
  return drop.size ? results.filter(function(_entry, i) { return !drop.has(i); }) : results;
}

var STYLE_PROBE = ', s: (size: text.size.to-absolute().pt(), font: text.font, lang: text.lang, hyphenate: repr(text.hyphenate), ' +
  'lead: par.leading.to-absolute().pt(), space: par.spacing.to-absolute().pt(), justify: par.justify, ' +
  'indent: repr(par.first-line-indent), align: repr(align.alignment), cap: measure([H]).height.pt(), ' +
  'fill: repr(text.fill), weight: text.weight, style: text.style, track: text.tracking.to-absolute().pt())';

// What a heading prints that its source does not say: its number, and whether
// a rule turns it into capitals (as wide as "SS" is what "ß" becomes then).
var HEADING_PROBE = ', h: (upper: measure([ß]).width == measure([SS]).width, ' +
  'number: repr(if heading.numbering != none { numbering(heading.numbering, ..counter(heading).get()) }))';

// The page a marker is on, in points where Typst has absolute lengths.
var PAGE_PROBE = ', g: (w: repr(page.width), h: repr(page.height), cols: page.columns, gutter: repr(columns.gutter), margin: repr(page.margin)), ' +
  'fn: counter(footnote).get().first(), eq: counter(math.equation).get().first()';

// Figures report where they ended up themselves: floating ones move away from
// their source. In the probed copy, `#figure(...)` calls `__pbfig(offset)`.
var FIGURE_PROBE = `#let __pbfig(o) = (..a) => {
  let named = a.named()
  let cap = named.at("caption", default: none)
  if cap != none and not (type(cap) == content and cap.func() == figure.caption) {
    named.caption = [#context [#metadata((fo: o, part: "text", x: here().position().x.pt()${STYLE_PROBE})) <__pb>]#cap#metadata((pbo: o))]
  }
  let mark = context {
    let at = here().position()
    [#metadata((fo: o, part: "body", p: at.page, x: at.x.pt(), y: at.y.pt(), scope: named.at("scope", default: figure.scope), placement: repr(named.at("placement", default: figure.placement)))) <__pb>]
  }
  let pos = a.pos()
  figure(..(if pos.len() > 0 { ([#mark#pos.first()],) } else { () }), ..named)
}
#show figure.caption: it => {
  let own = it.body.at("children", default: ()).filter(c => c.func() == metadata and type(c.value) == dictionary and "pbo" in c.value)
  if own.len() > 0 {
    place(start + top, layout(size => [#metadata((fo: own.first().value.pbo, part: "box", x: here().position().x.pt(), w: size.width.pt())) <__pb>]))
    context {
      let at = here().position()
      [#metadata((fo: own.first().value.pbo, part: "caption", p: at.page, x: at.x.pt(), y: at.y.pt(), kind: repr(it.kind), n: it.counter.get().first(), before: (it.supplement, if it.numbering != none { numbering(it.numbering, ..it.counter.get()) }, it.separator).map(repr))) <__pb>]
    }
  }
  it
}
`;

// The words Typst prints for each `@label` that points at a numbered element.
var REF_PROBE = `
#context {
  let plain(c) = if type(c) == str { c } else if type(c) == content and c.has("text") { c.text } else { "" }
  for r in query(ref) {
    let found = query(r.target)
    if found.len() != 1 { continue }
    let el = found.first()
    let f = el.func()
    if f not in (heading, figure, math.equation) or el.numbering == none { continue }
    let count = if f == figure { el.counter } else { counter(f) }
    let number = plain(numbering(el.numbering, ..count.at(el.location())))
    [#metadata((ref: str(r.target), supplement: plain(el.supplement), number: number, whole: type(el.numbering) != str)) <__pb>]
  }
}`;

// Every label `@` can point at, with the words of what it names.
var LABEL_PROBE = `
#context {
  let words(c) = if type(c) == str { c } else if type(c) != content { "" }
    else if c.has("text") { words(c.text) }
    else if c.has("children") { c.children.map(words).join("") + "" }
    else if c.has("body") { words(c.body) }
    else if c.has("child") { words(c.child) }
    else if c.func() == smartquote { if c.double { "\\"" } else { "'" } }
    else if c.func() in ([ ].func(), linebreak, parbreak) { " " }
    else { "" }
  for el in query(selector.or(heading, figure, math.equation, footnote)) {
    let label = el.at("label", default: none)
    if label == none { continue }
    let f = el.func()
    [#metadata((
      label: str(label),
      type: if f == math.equation { "equation" } else { repr(f) },
      name: if f == figure { words(el.supplement) } else { "" },
      title: if f == figure { if el.caption != none { words(el.caption.body) } else { "" } } else if f == math.equation { "" } else { words(el.body) },
    )) <__pb>]
  }
}`;

// Where `offset` of `a` lies in `b`, a later or earlier version of the text.
// Every block and snippet of a render asks about the same two texts, so what
// they share at each end is kept for the last pair (it is the same both ways).
var sharedEnds = { a: null, b: null, pre: 0, suf: 0 };
// The pieces two texts have in common, line by line and in order, as [offset in
// a, offset in b]. An edit in one place must not hide what is the same up to
// the next one.
function sharedChunks(a, b) {
  var linesIn = function(text) {
    var at = 0;
    return text.split('\n').map(function(line) {
      var start = at;
      at += line.length + 1;
      return { text: line, start: start };
    });
  };
  if (!a || !b) return [];
  var from = linesIn(a);
  var to = linesIn(b);
  var chunks = [];
  if (from.length === to.length) {
    from.forEach(function(line, i) {
      var other = to[i];
      var max = Math.min(line.text.length, other.text.length);
      var end = 0;
      while (end < max && line.text.charCodeAt(line.text.length - 1 - end) === other.text.charCodeAt(other.text.length - 1 - end)) end++;
      chunks.push([line.start, other.start]);
      if (end < line.text.length || end < other.text.length) chunks.push([line.start + line.text.length - end, other.start + other.text.length - end]);
    });
    return chunks;
  }
  var next = 0;
  from.forEach(function(line) {
    if (line.text.trim().length < 3) return;
    for (var k = next; k < to.length && k < next + 60; k++) {
      if (to[k].text !== line.text) continue;
      chunks.push([line.start, to[k].start]);
      next = k + 1;
      return;
    }
  });
  return chunks;
}

export function mapOffset(offset, a, b) {
  if (a === b) return offset;
  var known = (sharedEnds.a === a && sharedEnds.b === b) || (sharedEnds.a === b && sharedEnds.b === a);
  if (!known) {
    var max = Math.min(a.length, b.length);
    var n = 0;
    while (n < max && a.charCodeAt(n) === b.charCodeAt(n)) n++;
    var m = 0;
    while (m < max - n && a.charCodeAt(a.length - 1 - m) === b.charCodeAt(b.length - 1 - m)) m++;
    sharedEnds = { a: a, b: b, pre: n, suf: m, chunks: sharedChunks(a.slice(n, a.length - m), b.slice(n, b.length - m)) };
  }
  var pre = sharedEnds.pre;
  var suf = sharedEnds.suf;
  if (offset <= pre) return offset;
  if (offset >= a.length - suf) return offset + b.length - a.length;
  // Between two edits: from the closest text above that is in both.
  var isSwapped = sharedEnds.a !== a;
  var from = isSwapped ? 1 : 0;
  var at = offset - pre;
  var to = at;
  var limit = b.length - suf - pre;
  for (var i = 0; i < sharedEnds.chunks.length; i++) {
    var chunk = sharedEnds.chunks[i];
    if (chunk[from] > at) { limit = Math.min(limit, chunk[1 - from]); break; }
    to = chunk[1 - from] + at - chunk[from];
  }
  return pre + Math.min(to, limit);
}

var TypstWasmBridge = {
  ready: false,
  initializing: false,
  compilerVersion: null,
  fastCompileMode: true,
  incrementalEnabled: true,

  snippetSvgCache: {},
  snippetErrorCache: {},
  _snippetEpoch: 0,
  // Counts changes to rendered snippets and their errors.
  _snippetVersion: 0,
  _workspaceEpoch: 0,
  lastGoodSlotSvg: {},
  lastGoodFnSvg: {},
  // The code before a snippet ({ preamble, template }) when it last compiled,
  // by slot and by file and mode; for while that code is broken.
  _goodHeads: {},
  _badPreamble: null,
  _drawnWithOldHead: new Set(),
  slotErrors: {},
  _activeSlotKeysInPass: null,
  pendingSnippets: {},
  _snippetQueue: [],
  _snippetFlushScheduled: false,
  _wasmOpChain: Promise.resolve(),

  pageSvgs: [],
  pageBodies: [],
  pageCount: 1,
  pageWidthPt: pxToPt(EditorConfig.page.widthPx),
  pageHeightPt: pxToPt(EditorConfig.page.heightPx),
  fullSvg: '',
  naturalPageBreakOffsets: [],
  naturalPageBreakPages: [],
  blockStyles: [],
  labelRefs: {},
  floats: {},
  columnBreaks: [],
  fileEnd: null,
  _probeSource: null,
  _probeKey: '',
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
  _lastCleanCompiledSource: null,
  _lastCleanCompiledFile: null,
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
  onFontsLoaded: null,
  onDiagnosticsChangeCallback: null,
  // The page layout is final for now: probed, or not going to be.
  onLayoutSettled: null,
  // Told what the first load is doing: (step, detail, percent).
  onProgress: null,

  _progress: function(step, detail, percent) {
    if (this.onProgress) this.onProgress(step, detail, percent);
  },

  spinnerSvg:
    '<svg class="wasm-spinner" viewBox="0 0 24 24" width="14" height="14"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="42 18"/></svg>',

  _docWorker: null,
  _docChain: Promise.resolve(),
  _docSeq: 0,
  _docPending: {},
  _workerSigs: {},
  _workerPkgKeys: null,

  // Semantic tokens of a whole source, straight from Typst's parser.
  getSemanticTokens: async function(source) {
    if (!this.ready) await new Promise(this.init.bind(this));
    var driver = await $typst.getCompiler();
    var tokenize = function() {
      var compiler = driver.compiler;
      var path = '/__highlight.typ';
      compiler.add_source(path, source);
      return {
        legend: compiler.get_semantic_token_legend(),
        data: compiler.get_semantic_tokens('utf-16', path, undefined).data,
      };
    };
    // Parsing takes a few ms, so skip the snippet queue unless a compile is
    // holding the compiler, in which case the call is refused.
    try {
      return tokenize();
    } catch (_) {
      return await this._enqueueWasm(tokenize);
    }
  },

  // A file that other files include can cite sources and labels it does not
  // define itself. `run(source)` compiles it; when only such context is
  // missing, it is appended, hidden, and the compile repeated.
  _docContext: { file: null, suffix: '' },
  _docRoot: null,
  _docHealing: '',
  _layoutPending: true,
  // Typst typesets nothing when a single `@label` is wrong. When that is all
  // that is wrong, `run(source, healing)` is repeated with a rule that prints
  // those labels as text; the result keeps the errors and has `healing` set.
  _withRefHealing: async function(source, activeFile, run) {
    var out = null;
    var failure = null;
    try {
      out = await run(source, '');
      if (out.svg || out.result) return out;
    } catch (err) {
      failure = err;
    }
    var raw = failure ? (Array.isArray(failure) ? failure : failure.diagnostics || []) : out.diagnostics || [];
    var healing = refHealing(normalizeDiagnosticError(raw, source, activeFile));
    if (healing) {
      try {
        var healed = await run(source, healing);
        if (healed.svg || healed.result) return Object.assign({}, healed, { diagnostics: raw, healing: healing });
      } catch (_) {}
    }
    if (failure) throw failure;
    return out;
  },

  _withDocContext: async function(rawSource, activeFile, run) {
    var suffix = this._docContext.file === activeFile ? this._docContext.suffix : '';
    if (suffix && /\bbibliography\s*\(/.test(rawSource)) suffix = '';
    for (var attempt = 0; ; attempt++) {
      var out = null;
      var failure = null;
      try {
        out = await run(rawSource + suffix);
      } catch (err) {
        failure = err;
      }
      var errors = normalizeDiagnosticError(failure || (out && out.diagnostics) || [], rawSource, activeFile)
        .filter(function(d) { return d.severity === 'error'; });
      var context = errors.length && attempt < 4
        ? missingContextFor(errors.map(function(d) { return d.message; }).join('\n'), rawSource + suffix)
        : null;
      if (context) { suffix += context; continue; }
      this._docContext = { file: activeFile, suffix: errors.length ? '' : suffix };
      if (failure) throw failure;
      return out;
    }
  },

  _enqueueWasm: function(fn) {
    var next = this._wasmOpChain.then(fn, fn);
    this._wasmOpChain = next.catch(function() {});
    return next;
  },

  // Full-document work runs in a dedicated worker when available; it
  // serializes its own requests, so it needs no shared main-thread queue.
  _enqueueDoc: function(fn) {
    if (!this._docWorker) return this._enqueueWasm(fn);
    var next = this._docChain.then(fn, fn);
    this._docChain = next.catch(function() {});
    return next;
  },

  _docCall: function(type, payload) {
    var self = this;
    var worker = this._docWorker;
    if (!worker) return Promise.reject(new Error('Typst document worker unavailable'));
    var id = ++this._docSeq;
    return new Promise(function(resolve, reject) {
      self._docPending[id] = { resolve: resolve, reject: reject };
      worker.postMessage(Object.assign({ id: id, type: type }, payload || {}));
    });
  },

  _startDocWorker: async function(fontUrls) {
    var self = this;
    if (typeof Worker === 'undefined') return;
    var worker;
    try {
      worker = new Worker(new URL('./typst-doc-worker.js', import.meta.url), { type: 'module' });
    } catch (err) {
      console.warn('Typst document worker could not start; compiling on main thread:', err);
      return;
    }
    worker.onmessage = function(event) {
      var msg = event.data || {};
      var pending = self._docPending[msg.id];
      if (!pending) return;
      delete self._docPending[msg.id];
      if (msg.ok) {
        pending.resolve(msg.result);
      } else {
        var err = msg.error || {};
        if (Array.isArray(err.diagnostics) && err.diagnostics.length) pending.reject(err.diagnostics);
        else pending.reject(new Error(err.message || 'Typst document worker error'));
      }
    };
    worker.onerror = function(event) {
      console.warn('Typst document worker failed; compiling on main thread:', event.message || event);
      var pend = self._docPending;
      self._docPending = {};
      self._docWorker = null;
      self._renderSessionFresh = true;
      Object.keys(pend).forEach(function(k) { pend[k].reject(new Error('Typst document worker crashed')); });
    };
    this._docWorker = worker;
    this._workerSigs = {};
    this._workerPkgKeys = new Set();
    try {
      await this._docCall('init', {
        fontUrls: fontUrls,
        localMode: Boolean(TypstVFS.localMode && !TypstVFS.inBrowser),
        packages: this._newPackageEntries(),
      });
    } catch (err) {
      console.warn('Typst document worker init failed; compiling on main thread:', err);
      try { worker.terminate(); } catch (_) {}
      this._docWorker = null;
    }
  },

  _newPackageEntries: function() {
    var out = [];
    var sent = this._workerPkgKeys;
    TypstPackageCache.packageBytes.forEach(function(bytes, key) {
      if (sent.has(key)) return;
      sent.add(key);
      out.push([key, bytes]);
    });
    return out;
  },

  // Compile the document in the worker. `root` is the file it starts from,
  // which may include the active one. `type` 'pdf' makes a PDF instead.
  // Finds the errors of a document that was only compiled with its bad
  // references replaced, once there is time for it.
  _checkHealing: function(cb) {
    var self = this;
    clearTimeout(this._checkTimer);
    var todo = this._unchecked;
    if (!todo) return;
    this._checkTimer = setTimeout(function() {
      var isStale = function() {
        return self._unchecked !== todo || TypstVFS.activeFile !== todo.file || self._requestedSource !== todo.source || self._compileInFlight || self._pendingCompileReq;
      };
      self._enqueueDoc(async function() {
        if (isStale()) return;
        var errors = [];
        try {
          errors = (await todo.call(todo.source, '')).diagnostics || [];
        } catch (err) {
          errors = Array.isArray(err) ? err : err.diagnostics || [];
        }
        if (isStale()) return;
        self._unchecked = null;
        var found = normalizeDiagnosticError(errors, todo.source, todo.file);
        if (refHealing(found) !== self._docHealing) {
          // Something was put right, or went wrong: once more from the start.
          self._knownHealing = null;
          self._scheduleCompileRun(todo.source, self._checkNodes, todo.file, cb, true, 0);
          return;
        }
        self.diagnostics = self._lastCompiledDiags = found;
        self.updateBadgeStatus(false);
        if (self.onDiagnosticsChangeCallback) self.onDiagnosticsChangeCallback();
      });
    }, 2000);
  },

  _compileInWorker: async function(rawSource, activeFile, root, type) {
    var self = this;
    var delta = this._collectWorkerDelta();
    var activePath = '/' + TypstVFS.normalizePath(activeFile);
    var rootPath = '/' + TypstVFS.normalizePath(root);
    var call = function(source, healing) {
      var files = delta;
      delta = { files: [], removed: [], packages: [] };
      return self._docCall(type || 'compile', {
        mainPath: rootPath,
        sources: self._healedSources(activePath, source, rootPath, healing),
        files: files.files,
        removed: files.removed,
        packages: files.packages,
        pageWidthPt: pxToPt(EditorConfig.page.widthPx),
        pageHeightPt: pxToPt(EditorConfig.page.heightPx),
        seq: type ? self._compileCount : ++self._compileCount,
      });
    };
    // The same labels are most likely still wrong: start with what helped the
    // last time. _checkHealing looks at the document as it is later.
    var known = type ? null : this._knownHealing;
    if (known && known.root === root && !(root === activeFile && this._docContext.file === activeFile && this._docContext.suffix)) {
      try {
        var quick = await call(rawSource, known.healing);
        if (quick.svg || quick.result) {
          this._unchecked = { source: rawSource, file: activeFile, call: call };
          return Object.assign({}, quick, { healing: known.healing, unchecked: true });
        }
      } catch (_) {}
    }
    if (root !== activeFile) return await this._withRefHealing(rawSource, activeFile, call);
    var last = null;
    try {
      last = await this._withDocContext(rawSource, activeFile, function(source) { return call(source, ''); });
      if (last.svg || last.result) return last;
    } catch (err) {
      last = err;
    }
    // Labels that exist nowhere in the project.
    return await this._withRefHealing(rawSource, activeFile, async function(source, healing) {
      if (healing) return await call(source, healing);
      if (last.compileMs === undefined) throw last;
      return last;
    });
  },

  // The sources to compile for `source` in the active file: itself and, when
  // the document starts elsewhere, that file, with `healing` in front of it.
  _healedSources: function(activePath, source, rootPath, healing) {
    if (rootPath === activePath) return [{ path: activePath, content: healing + source }];
    var root = TypstVFS.files[TypstVFS.normalizePath(rootPath)];
    return [{ path: activePath, content: source }, { path: rootPath, content: healing + root.content }];
  },

  // Files (and package archives) the worker has not seen in their current
  // version. Bytes are copied, not transferred: the main-thread compiler
  // still needs them for inline snippets.
  _collectWorkerDelta: function() {
    var files = [];
    var seen = {};
    var names = Object.keys(TypstVFS.files);
    for (var i = 0; i < names.length; i++) {
      var entry = TypstVFS.files[names[i]];
      if (TypstVFS.isUnusedAsset(entry)) continue;
      var path = '/' + TypstVFS.normalizePath(names[i]);
      seen[path] = true;
      var sig = TypstVFS.getFileSignature(entry);
      if (this._workerSigs[path] === sig) continue;
      if (entry.kind === 'text' && typeof entry.content === 'string') {
        files.push({ path: path, content: entry.content });
      } else if (entry.kind === 'image' || entry.kind === 'binary') {
        var bytes = entry.bytes || (typeof entry.content === 'string' ? TypstVFS.dataUrlToBytes(entry.content) : null);
        if (!bytes) continue;
        entry.bytes = bytes;
        files.push({ path: path, bytes: bytes });
      } else {
        continue;
      }
      this._workerSigs[path] = sig;
    }
    var removed = Object.keys(this._workerSigs).filter(function(p) { return !seen[p]; });
    for (var r = 0; r < removed.length; r++) delete this._workerSigs[removed[r]];
    return { files: files, removed: removed, packages: this._newPackageEntries() };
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
          if (typeof $typst.use === 'function' && TypstSnippet) {
            if (TypstVFS.localMode) {
              $typst.use(...TypstPackageCache.providers());
            } else if (typeof TypstSnippet.fetchPackageRegistry === 'function') {
              $typst.use(TypstSnippet.fetchPackageRegistry());
            }
          }
          // In desktop mode, also load installed system fonts for every family
          // the workspace names (plus Typst's default families) so layout matches
          // what native Typst produces on this machine.
          var systemFontUrls = [];
          if (TypstVFS.localMode && !TypstVFS.inBrowser) {
            var typSources = Object.keys(TypstVFS.files)
              .filter(function(name) { return /\.typ$/i.test(name); })
              .map(function(name) { return TypstVFS.files[name].content; });
            self._progress('Finding fonts', 'Looking up the fonts this project names', 10);
            systemFontUrls = await resolveSystemFontUrls(collectFontFamilies(typSources));
          }
          $typst.setCompilerInitOptions({
            beforeBuild: [preloadRemoteFonts(typstFontUrls.concat(systemFontUrls), { assets: false })],
            getModule: function() { return compilerWasmUrl; },
          });
          $typst.setRendererInitOptions({
            getModule: function() { return rendererWasmUrl; },
          });
          self._initOptionsApplied = true;
        }

        loadPageFonts(systemFontUrls || []).then(function(loaded) {
          if (loaded && self.onFontsLoaded) self.onFontsLoaded();
        });
        var fontCount = typstFontUrls.length + (systemFontUrls || []).length;
        self._progress('Starting Typst', 'Loading the compiler and ' + fontCount + ' fonts', 20);
        // The worker starts on its own thread while this one starts here.
        var workerStarted = self._startDocWorker(typstFontUrls.concat(systemFontUrls || []));
        await $typst.svg({ mainContent: '$x$' });
        try {
          var compiler = await $typst.getCompiler();
          if (compiler && typeof compiler.version === 'function') {
            self.compilerVersion = compiler.version();
          }
        } catch (vErr) {
          console.warn('Could not read Typst compiler version:', vErr);
        }
        self._progress('Starting Typst', 'Preparing the background compiler', 35);
        await self._initIncrementalPipeline();
        await workerStarted;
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
        if (self.onLayoutSettled) self.onLayoutSettled();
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

  invalidateSnippetCache: function() {
    this._snippetEpoch++;
    this._snippetVersion++;
    this.snippetSvgCache = {};
    this.snippetErrorCache = {};
    this.lastGoodSlotSvg = {};
    this.lastGoodFnSvg = {};
    this.slotErrors = {};
  },

  invalidateDocumentCache: function() {
    this._workspaceEpoch++;
    this._lastCompiledSource = null;
    this._lastCompiledFile = null;
    this._lastCleanCompiledSource = null;
    this._lastCleanCompiledFile = null;
    this._probeCacheKey = null;
    this._probeCacheVal = null;
  },

  // Text of every file: while it is the same, so is every drawn snippet.
  _workspaceText: function() {
    return Object.keys(TypstVFS.files).map(function(name) {
      var content = TypstVFS.files[name].content;
      return name + '\n' + (typeof content === 'string' ? content : '');
    }).join('\n');
  },

  resetForFileSwitch: function() {
    var self = this;
    clearTimeout(this._compileTimer);
    clearTimeout(this._fullDiagTimer);
    clearTimeout(this._spinnerTimer);
    this.isCompiling = false;
    var text = this._workspaceText();
    var drawn = text === this._drawnFrom ? this.snippetSvgCache : {};
    this._drawnFrom = text;
    this.invalidateSnippetCache();
    this.snippetSvgCache = drawn;
    this.invalidateDocumentCache();
    this.pageSvgs = [];
    this.pageBodies = [];
    this.pageCount = 1;
    this.fullSvg = '';
    this._applyProbe({ naturalBreaks: [], breakPages: [], pageStarts: [0], anchors: [], styles: [] }, null);
    this.diagnostics = [];
    this.lspDiagnostics = [];
    this._docContext = { file: null, suffix: '' };
    var lastRoot = this._docRoot;
    this._docRoot = null;
    this._docHealing = '';
    this._layoutPending = true;
    this._lastCleanCompiledSource = null;
    this._lastCleanCompiledFile = null;
    // A parked pending compile belongs to the previous file; drop it so an
    // in-flight run (which cannot be cancelled) does not resurrect it. The
    // persistent incremental pipeline also tracks the previous file's
    // document; rebuild it full: next compile packs a whole document again
    // and the render session reloads it (see _renderVectorToSvg).
    this._pendingCompileReq = null;
    this._renderSessionFresh = true;
    this._mergedDeltaCount = 0;
    this.updateBadgeStatus(false);
    // Another file of the same document: everything compiled so far still counts.
    if (lastRoot && this._docWorker && lastRoot === projectRoot((TypstVFS.files[TypstVFS.activeFile] || {}).content || '')) {
      this._renderSessionFresh = false;
      return;
    }
    if (this._docWorker) {
      // The worker keeps its own incremental state and shadow files.
      this._workerSigs = {};
      this._enqueueDoc(function() {
        return self._docCall('reset').catch(function(e) {
          console.warn('Document worker reset on file switch skipped:', e);
        });
      });
    }
    if (this.ready) {
      this._enqueueWasm(async function() {
        try {
          var compiler = await $typst.getCompiler();
          if (compiler && typeof compiler.reset === 'function') {
            await compiler.reset();
            if (typeof $typst.resetShadow === 'function') {
              try { await $typst.resetShadow(); } catch (shadowErr) { console.warn('Shadow reset on file switch skipped:', shadowErr); }
            }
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
    var activeContent = TypstVFS.getFile(active)?.content || '';
    var list = Array.isArray(diags) ? diags : [];
    var mapped = list.map(function(d) {
      var parsed = normalizeDiagnosticItem(d, activeContent, active);
      return parsed;
    }).filter(Boolean);
    // If WASM already compiled this exact source with zero errors, ignore stale
    // error diagnostics from Tinymist so resolved errors never resurrect.
    if (
      this.diagnostics.length === 0 &&
      this._lastCleanCompiledFile === active &&
      this._lastCleanCompiledSource === activeContent
    ) {
      mapped = mapped.filter(function(d) { return d.severity !== 'error'; });
    }
    this.lspDiagnostics = mapped;
    this.updateBadgeStatus(this.isCompiling);
    if (this.onDiagnosticsChangeCallback) this.onDiagnosticsChangeCallback();
  },

  beginSnippetRenderPass: function() {
    this._activeSlotKeysInPass = new Set();
  },

  endSnippetRenderPass: function() {
    var visited = this._activeSlotKeysInPass;
    this._activeSlotKeysInPass = null;
    if (!visited) return;
    var activeFile = TypstVFS.activeFile || EditorConfig.files.defaultMain;
    var prefix = this._snippetEpoch + ':' + activeFile + ':';
    var changed = false;
    var keys = Object.keys(this.slotErrors);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (!k.startsWith(prefix) || !visited.has(k)) {
        delete this.slotErrors[k];
        changed = true;
      }
    }
    if (changed) {
      this.updateBadgeStatus(this.isCompiling);
      if (this.onDiagnosticsChangeCallback) this.onDiagnosticsChangeCallback();
    }
  },

  // True when the full compile of the newest source had no errors. Snippet and
  // LSP errors are then artifacts of isolation or staleness, not real errors.
  isDocumentClean: function() {
    return this._lastCleanCompiledFile === (TypstVFS.activeFile || EditorConfig.files.defaultMain) &&
      this._lastCleanCompiledSource !== null &&
      this._lastCleanCompiledSource === this._requestedSource &&
      !this.diagnostics.some(function(d) { return d.severity === 'error'; });
  },

  getAllDiagnostics: function() {
    var active = TypstVFS.activeFile || EditorConfig.files.defaultMain;
    var combined = [];
    var seen = new Set();

    var clean = this.isDocumentClean();
    var pushUnique = function(d) {
      if (!d || !d.message) return;
      var k = (d.file || active) + ':' + d.line + ':' + d.character + ':' + d.message;
      if (!seen.has(k)) {
        seen.add(k);
        combined.push(d);
      }
    };

    var fullMessages = new Set();
    for (var i = 0; i < this.diagnostics.length; i++) {
      pushUnique(this.diagnostics[i]);
      if (this.diagnostics[i] && this.diagnostics[i].message) {
        fullMessages.add((this.diagnostics[i].file || active) + ':' + this.diagnostics[i].message);
      }
    }

    // Snippet errors only carry an approximate (block-start) position, so the
    // same failure reported by the full compile would otherwise be counted
    // twice. The full-document diagnostic is authoritative.
    var slotKeys = clean ? [] : Object.keys(this.slotErrors);
    for (var s = 0; s < slotKeys.length; s++) {
      var sErr = this.slotErrors[slotKeys[s]];
      if (!sErr) continue;
      if (fullMessages.has((sErr.file || active) + ':' + sErr.message)) continue;
      pushUnique(sErr);
    }

    if (this.diagnostics.length === 0) {
      for (var j = 0; j < this.lspDiagnostics.length; j++) {
        if (!clean || this.lspDiagnostics[j].severity !== 'error') pushUnique(this.lspDiagnostics[j]);
      }
    }

    return combined;
  },

  getPageSvgs: function() {
    if (this.pageSvgs && this.pageSvgs.length > 0) return this.pageSvgs;
    return this.fullSvg ? [this.fullSvg] : [];
  },

  extractPreambleLines: function(rawSource, snippetCode, mode, beforeOffset) {
    return extractPreambleLines(rawSource, snippetCode, mode, beforeOffset);
  },

  normalizeSnippetSvg: function(svgStr, kind) {
    return normalizeSnippetSvg(svgStr, kind);
  },

  getSnippetRenderState: function(snippetCode, rawSource, kind, slotKey, fnName, blockStartOffset) {
    var mode = kind || 'inline-math';
    var activeFile = TypstVFS.activeFile || EditorConfig.files.defaultMain;
    var preamble = this.extractPreambleLines(rawSource, snippetCode, mode, blockStartOffset) + this._textStyleRule(blockStartOffset, rawSource);
    var template = this._docWorker && typeof blockStartOffset === 'number' ? this._templateSetup(mode, rawSource, blockStartOffset, snippetCode.length) : null;
    var epoch = this._snippetEpoch;
    var cites = citationContext(snippetCode, rawSource, mode === 'inline-typst' || mode === 'inline-math');
    if (mode === 'block-typst' && typeof blockStartOffset === 'number') {
      cites = { before: this._figureCounters(rawSource, blockStartOffset, snippetCode.length) + cites.before, after: cites.after };
    }
    // Formulas in a caption look like the caption around them.
    var cap = this.captionStyle;
    if (cap && mode !== 'block-typst' && blockStartOffset >= cap.start && blockStartOffset <= cap.end) {
      cites = { before: '#set text(size: ' + cap.text.size + 'pt, fill: ' + cap.text.fill + ', style: "' + cap.text.style + '");' + cites.before, after: cites.after };
    }
    var cacheKey = snippetKey(activeFile, mode, { preamble: preamble, template: template }, cites, snippetCode);
    var sKey = epoch + ':' + activeFile + ':' + (slotKey || (mode + ':' + (fnName || 'snippet')));
    var fKey = epoch + ':' + activeFile + ':' + mode + ':' + (fnName || '');
    if (this._activeSlotKeysInPass) {
      this._activeSlotKeysInPass.add(sKey);
    }

    if (this.snippetSvgCache[cacheKey]) {
      var goodSvg = this.snippetSvgCache[cacheKey];
      var goodEntry = { svg: goodSvg, code: snippetCode, offset: blockStartOffset };
      this.lastGoodSlotSvg[sKey] = goodEntry;
      if (fnName) this.lastGoodFnSvg[fKey] = goodEntry;
      if (!this._drawnWithOldHead.has(cacheKey)) this._goodHeads[sKey] = this._goodHeads[activeFile + ':' + mode] = { preamble: preamble, template: template };
      delete this.slotErrors[sKey];
      return { svg: goodSvg, error: null };
    }

    // While a snippet fails to compile, show its last good render, but only
    // when that render came from this same snippet (same start offset or a
    // closely matching source). Slot keys are positional, so without this a
    // freshly wrapped equation would borrow a different equation's output.
    var fallbackSvg = pickFallbackSvg(this.lastGoodSlotSvg[sKey], snippetCode, blockStartOffset) ||
      (fnName ? pickFallbackSvg(this.lastGoodFnSvg[fKey], snippetCode, blockStartOffset) : null);

    if (this.snippetErrorCache[cacheKey]) {
      var cachedErr = this.snippetErrorCache[cacheKey];
      this.slotErrors[sKey] = cachedErr;
      return { svg: fallbackSvg, error: this.isDocumentClean() ? null : cachedErr };
    }

    // Until the document has been laid out, a snippet's font, width and number
    // are not known, and it would have to be drawn twice.
    if (!this.ready || this._layoutPending) {
      return { svg: fallbackSvg, error: null };
    }
    if (this.pendingSnippets[epoch + ':' + cacheKey]) {
      this.pendingSnippets[epoch + ':' + cacheKey].add(blockStartOffset);
      return { svg: fallbackSvg, error: this.isDocumentClean() ? null : this.slotErrors[sKey] || null };
    }

    this.pendingSnippets[epoch + ':' + cacheKey] = new Set([blockStartOffset]);
    this._snippetQueue.push({
      cacheKey: cacheKey,
      pendingKey: epoch + ':' + cacheKey,
      sKey: sKey,
      fKey: fKey,
      fnName: fnName,
      mode: mode,
      preamble: preamble,
      template: template,
      snippetCode: snippetCode,
      cites: cites,
      activeFile: activeFile,
      epoch: epoch,
      blockStartOffset: typeof blockStartOffset === 'number' ? blockStartOffset : 0,
    });
    this._scheduleSnippetFlush();

    return { svg: fallbackSvg, error: this.isDocumentClean() ? null : this.slotErrors[sKey] || null };
  },

  // The document's own styles for a snippet: its template runs, and the snippet
  // goes on a page of its own, as wide as the space it has in the document and
  // with the counters where they are at that point. Null without a template.
  _templateSetup: function(mode, rawSource, offset, length) {
    var preamble = templatePreamble(rawSource, offset);
    if (!preamble) return null;
    var block = mode === 'block-typst' || mode === 'block-math';
    var at = this.toProbe(offset, rawSource);
    var float = block ? this.floatOf(rawSource, offset, offset + length) : null;
    // The last anchor up to here.
    var anchors = this.svgAnchorPoints;
    var lo = 0;
    var hi = anchors.length;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (anchors[mid].o <= at) lo = mid + 1;
      else hi = mid;
    }
    var anchor = anchors[Math.max(0, lo - 1)];
    var width = 'auto';
    if (block && anchor) {
      var geo = pageGeometry(anchor.g);
      width = (float && float.scope === 'parent' && float.placement !== 'none' ? geo.textWidth : columnWidthPt(geo)).toFixed(2) + 'pt';
    }
    var counters = '';
    if (mode === 'block-math' && anchor && anchor.eq) counters += '#counter(math.equation).update(' + anchor.eq + ')';
    var margin = mode === 'inline-math' ? '(x: 0.25pt, y: 1pt)' : (block ? '(x: 0pt, y: 2pt)' : '(x: 0pt, y: 1pt)');
    return {
      before: preamble + '\n#std.page(width: ' + width + ', height: auto, margin: ' + margin + ', flipped: false, columns: 1, fill: none, ' +
        'numbering: none, header: none, footer: none, background: none, foreground: none)[' + counters,
      after: '\n]',
    };
  },

  // Where the block at `offset` floats to: a figure, or what is around one and
  // floats with it, as `#place(float: true, ..)` and `#[#show ..; #figure(..)]`.
  floatOf: function(rawSource, offset, end) {
    var own = this.floats[this.toProbe(offset, rawSource)];
    if (own || rawSource[offset] !== '#') return own;
    var code = rawSource.slice(offset, end);
    var isPlace = /^#place\(/.test(code) && /\bfloat:\s*true\b/.test(code);
    // Only settings may stand around the figure.
    if (!isPlace && !/^#\[\s*(?:#(?:set|show)\b[^\n]*\n\s*)*#figure\(/.test(code)) return undefined;
    var self = this;
    var inner = figureParts(code).figures.map(function(at) { return self.floats[self.toProbe(offset + at, rawSource)]; }).filter(Boolean);
    var first = inner[0];
    if (!first || (!isPlace && (inner.length > 1 || first.placement === 'none'))) return undefined;
    if (!isPlace) return first;
    return Object.assign({}, first, {
      placement: 'auto',
      scope: /\bscope:\s*"parent"/.test(code.slice(0, figureParts(code).figures[0])) ? 'parent' : 'column',
      top: Math.min.apply(null, inner.filter(function(f) { return f.p === first.p; }).map(function(f) { return f.top; })),
    });
  },

  // Has the figures in a snippet numbered as they are in the document.
  _figureCounters: function(rawSource, offset, length) {
    var from = this.toProbe(offset, rawSource);
    var to = this.toProbe(offset + length, rawSource);
    var first = {};
    for (var o in this.floats) {
      var float = this.floats[o];
      if (+o >= from && +o < to && float.kind) first[float.kind] = Math.min(first[float.kind] || Infinity, float.n);
    }
    return Object.keys(first).filter(function(kind) { return first[kind] > 1; }).map(function(kind) {
      return '#counter(figure.where(kind: ' + kind + ')).update(' + (first[kind] - 1) + ')';
    }).join('');
  },

  // Compile `before + ... + after`, adding hidden context for whatever the
  // rest of the project defines. Resolves to the SVG.
  _renderSnippet: async function(item, source, after) {
    var path = TypstVFS.createTempFilePath(item.activeFile, 'typst_snippet');
    for (var attempt = 0; ; attempt++) {
      try {
        if (this._docWorker) {
          var out = await this._docCall('render', { mainPath: path, source: source + after, files: [], removed: [], packages: [], lastPage: true });
          if (out.svg) return out.svg;
          throw out.diagnostics;
        }
        await $typst.mapShadow(path, new TextEncoder().encode(source + after));
        try {
          return await $typst.svg({ mainFilePath: path });
        } finally {
          await $typst.unmapShadow(path);
        }
      } catch (compileErr) {
        var messages = normalizeDiagnosticError(compileErr, source, item.activeFile)
          .map(function(d) { return d.message; }).join('\n');
        var context = attempt < 12 ? missingContextFor(messages, source) : null;
        if (!context) throw compileErr;
        source += context;
      }
    }
  },

  // Snippets have their own queue next to the document's, so that a compile
  // only ever waits for the one being drawn.
  _enqueueSnippets: function(fn) {
    if (!this._docWorker) return this._enqueueWasm(fn);
    var next = (this._snippetChain || Promise.resolve()).then(fn, fn);
    this._snippetChain = next.catch(function() {});
    return next;
  },

  // The part of the source to draw first, while the view waits for it.
  snippetsFirst: null,
  _isSnippetFirst: function(pendingKey) {
    var range = this.snippetsFirst;
    var isHere = range && pendingKey.startsWith(this._snippetEpoch + ':' + TypstVFS.activeFile + ':');
    var places = isHere && this.pendingSnippets[pendingKey];
    return Boolean(places) && Array.from(places).some(function(at) { return at >= range.start && at <= range.end; });
  },
  awaitsSnippets: function() {
    return Object.keys(this.pendingSnippets).some(this._isSnippetFirst, this);
  },

  _scheduleSnippetFlush: function() {
    var self = this;
    if (this._snippetFlushScheduled) return;
    this._snippetFlushScheduled = true;
    setTimeout(function() {
      self._snippetFlushScheduled = false;
      var batch = self._snippetQueue.splice(0, self._snippetQueue.length);
      if (batch.length === 0) return;

      self._enqueueSnippets(async function() {
        if (self._docWorker) await self._docCall('sync', self._collectWorkerDelta());
        else await TypstVFS.syncToTypstWasm($typst);
        var contentWidthPt = Math.max(
          260,
          (EditorConfig.page.widthPx - EditorConfig.page.paddingH - (EditorConfig.page.paddingRight != null ? EditorConfig.page.paddingRight : EditorConfig.page.paddingH)) * EditorConfig.page.ptPerPx,
        ).toFixed(1);

        var anyUpdated = false;
        var shownAt = performance.now();
        var sliceStart = performance.now();
        while (batch.length) {
          // Changing one citation can redraw dozens. Let typing, and the
          // screen, get a turn in between.
          if (performance.now() - sliceStart > 8) {
            await new Promise(function(resolve) { setTimeout(resolve, 0); });
            sliceStart = performance.now();
          }
          var nextFirst = self.snippetsFirst ? batch.findIndex(function(it) { return self._isSnippetFirst(it.pendingKey); }) : -1;
          if (nextFirst < 0 && self.awaitsSnippets()) {
            // What is left of the last file can wait.
            self._snippetQueue.push.apply(self._snippetQueue, batch);
            self._scheduleSnippetFlush();
            break;
          }
          // Show a long batch as it goes along, but what is waited for at once.
          if (self.onUpdateCallback && (self.snippetsFirst ? nextFirst < 0 : anyUpdated && performance.now() - shownAt > 500)) {
            self._snippetVersion++;
            self.snippetsFirst = null;
            self.onUpdateCallback();
            shownAt = performance.now();
          }
          var item = batch.splice(Math.max(0, nextFirst), 1)[0];
          var pageSetup;
          if (item.mode === 'block-typst') {
            pageSetup =
              '#set page(width: ' + contentWidthPt + 'pt, height: auto, margin: (x: 0pt, y: 2pt), fill: none)\n#set text(size: 11pt)\n';
          } else if (item.mode === 'inline-typst') {
            pageSetup =
              '#set page(width: auto, height: auto, margin: (x: 0pt, y: 1pt), fill: none)\n#set text(size: 11pt)\n';
          } else if (item.mode === 'block-math') {
            var hasAnnot = /#?annot(?:-cetz)?\s*\(/.test(item.snippetCode);
            var mathMargin = (hasAnnot && !/#set\s+page\b/.test(item.preamble)) ? '(x: 2.5cm, y: 1.5cm)' : '(x: 4pt, y: 4pt)';
            pageSetup =
              '#set page(width: auto, height: auto, margin: ' + mathMargin + ', fill: none)\n#set text(size: 11pt)\n';
          } else {
            pageSetup =
              '#set page(width: auto, height: auto, margin: (x: 0.25pt, y: 1pt), fill: none)\n#set text(size: 11pt)\n';
          }

          var baselineMarker = (item.mode === 'inline-math' || item.mode === 'inline-typst') && item.snippetCode.trim()
            ? '#box(width: 0pt, height: 0pt, stroke: 0.01pt + rgb(0, 0, 0, 0))[]'
            : '';
          var headerPrefix = pageSetup + item.preamble + '\n' + baselineMarker + item.cites.before;
          var fullSnippet = headerPrefix + item.snippetCode + item.cites.after;
          try {
            var svgStr = null;
            if (item.epoch !== self._snippetEpoch) { delete self.pendingSnippets[item.pendingKey]; continue; }
            var marked = item.mode === 'block-typst' ? markCaptions(item.snippetCode) : item.snippetCode;
            var draw = async function(head) {
              var svg = null;
              var prefix = pageSetup + head.preamble + '\n' + baselineMarker + item.cites.before;
              if (head.template) {
                try {
                  svg = await self._renderSnippet(item, head.template.before + baselineMarker + item.cites.before + marked + item.cites.after, head.template.after);
                } catch (_) {}
              }
              // Without the marks the second time, so that errors are where they are.
              if (!svg && marked !== item.snippetCode) {
                try { svg = await self._renderSnippet(item, prefix + marked + item.cites.after, ''); } catch (_) {}
              }
              return svg || self._renderSnippet(item, prefix + item.snippetCode + item.cites.after, '');
            };
            // A slip in the document's own code, half-typed settings for example,
            // would take every formula with it. Those go by the code as it was
            // when it last worked, until it does again.
            var old = self._goodHeads[item.sKey] || self._goodHeads[item.activeFile + ':' + item.mode];
            if (old && old.preamble === item.preamble) old = null;
            var drawOld = async function() {
              var known = self.snippetSvgCache[snippetKey(item.activeFile, item.mode, old, item.cites, item.snippetCode)];
              var svg = null;
              try { svg = known || await draw(old); } catch (_) {}
              if (svg) { self._drawnWithOldHead.add(item.cacheKey); isNormal = Boolean(known); }
              return svg;
            };
            var isNormal = false;
            if (old && self._badPreamble === item.preamble) svgStr = await drawOld();
            if (!svgStr) {
              try {
                svgStr = await draw(item);
                self._drawnWithOldHead.delete(item.cacheKey);
              } catch (err) {
                if (old && self._badPreamble !== item.preamble) svgStr = await drawOld();
                if (!svgStr) throw err;
                self._badPreamble = item.preamble;
              }
            }
            delete self.pendingSnippets[item.pendingKey];
            if (item.epoch !== self._snippetEpoch) continue;
            if (svgStr && svgStr.indexOf('<svg') !== -1) {
              var norm = isNormal ? svgStr : self.normalizeSnippetSvg(svgStr, item.mode);
              self.snippetSvgCache[item.cacheKey] = norm;
              delete self.snippetErrorCache[item.cacheKey];
              var normEntry = { svg: norm, code: item.snippetCode, offset: item.blockStartOffset };
              self.lastGoodSlotSvg[item.sKey] = normEntry;
              if (item.fnName) self.lastGoodFnSvg[item.fKey] = normEntry;
              delete self.slotErrors[item.sKey];
              anyUpdated = true;
            }
          } catch (err) {
            delete self.pendingSnippets[item.pendingKey];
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
            if (parsedErr) parsedErr.file = item.activeFile;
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
        if (anyUpdated || (self.snippetsFirst && !self.awaitsSnippets())) {
          self.snippetsFirst = null;
          self._snippetVersion++;
          self.updateBadgeStatus(self.isCompiling);
          if (self.onDiagnosticsChangeCallback) self.onDiagnosticsChangeCallback();
          if (self.onUpdateCallback) self.onUpdateCallback();
        }
      });
    }, EditorConfig.timing.snippetBatchMs);
  },

  // Render samples of the paragraph styles as this document would typeset them.
  // They compile together after the document's opening code, each on a page of
  // its own so that a `#show: template` rule styles them without its page size,
  // columns or header. Returns the SVGs, null when they cannot be rendered, or
  // undefined while compiling (`onReady` is then called once it finishes).
  getStylePreviews: function(codes, rawSource, onReady) {
    var self = this;
    var activeFile = TypstVFS.activeFile || EditorConfig.files.defaultMain;
    var statements = leadingStatements(rawSource);
    var key = [this._snippetEpoch, activeFile].concat(statements, codes).join('\n');
    if (this._stylePreviews && this._stylePreviews.key === key) return this._stylePreviews.svgs;
    var entry = this._stylePreviews = { key: key, svgs: undefined };

    // Templates can add pages, so each sample is found by its page width
    // (whole points: the renderer reports page sizes rounded).
    var widthOf = function(i) { return 195 + i; };
    // Defined ahead of the document's code, which may redefine `page`.
    var helper = '#let _style-preview(w, body) = context page(width: w, height: auto, margin: (x: 0pt, y: 2pt), ' +
      'flipped: false, columns: 1, fill: if page.fill == auto { none } else { page.fill }, numbering: none, ' +
      'header: none, footer: none, background: none, foreground: none, body)\n';
    var samples = codes.map(function(code, i) {
      return '\n#_style-preview(' + widthOf(i) + 'pt)[' + code + ']';
    }).join('');

    var compile = async function(preamble) {
      var path = TypstVFS.createTempFilePath(activeFile, 'typst_styles');
      await $typst.mapShadow(path, new TextEncoder().encode(helper + preamble.join('\n') + samples));
      var svg;
      try {
        svg = await $typst.svg({ mainFilePath: path });
      } finally {
        await $typst.unmapShadow(path);
      }
      var parts = carvePages(svg, self.pageWidthPt, self.pageHeightPt);
      var pages = parts ? joinPages(parts) : [];
      return codes.map(function(_code, i) {
        var page = pages.filter(function(p) {
          var m = /viewBox="0 0 ([\d.]+) /.exec(p);
          return m && Math.abs(parseFloat(m[1]) - widthOf(i)) < 0.1;
        }).pop();
        if (!page) throw new Error('No page for style preview ' + i);
        return normalizeSnippetSvg(page, 'block-typst');
      });
    };

    this._enqueueWasm(async function() {
      if (self._stylePreviews !== entry) return;
      var svgs = null;
      try {
        await TypstVFS.syncToTypstWasm($typst);
        try {
          svgs = await compile(statements);
        } catch (err) {
          // A template that puts the body in a container allows no pages in it.
          var plain = statements.filter(function(s) { return !/^#show\s*:/.test(s); });
          if (plain.length === statements.length) throw err;
          svgs = await compile(plain);
        }
      } catch (e) {
        console.warn('Style previews could not be rendered:', e);
      }
      entry.svgs = svgs;
      if (self._stylePreviews === entry) onReady();
    });
    return undefined;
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
  _takePages: function(parts) {
    if (parts.widthPt > 0) this.pageWidthPt = parts.widthPt;
    if (parts.heightPt > 0) this.pageHeightPt = parts.heightPt;
    return joinPages(parts);
  },

  extractPagesFromFullSvg: function(svgStr) {
    if (!svgStr || svgStr.indexOf('<svg') === -1) return svgStr ? [stripSvgFileUris(svgStr)] : [];
    svgStr = stripSvgFileUris(svgStr);
    try {
      var parts = carvePages(svgStr, pxToPt(EditorConfig.page.widthPx), pxToPt(EditorConfig.page.heightPx));
      if (parts) return this._takePages(parts);
    } catch (e) {
      console.warn('String page carving failed, falling back to DOM path:', e);
    }
    return this._extractPagesFromFullSvgDom(svgStr);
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

  // Keep what a probe of `source` found. True when it differs from before.
  _applyProbe: function(info, source) {
    if (!info) return false;
    var key = JSON.stringify([info.naturalBreaks, info.breakPages, info.pageStarts, info.styles, info.refs, info.floats, info.anchors, info.columnBreaks]);
    var changed = key !== this._probeKey;
    this._probeKey = key;
    this._probeSource = source;
    this.naturalPageBreakOffsets = info.naturalBreaks;
    this.naturalPageBreakPages = info.breakPages;
    this.pageStartOffsets = info.pageStarts;
    this.svgAnchorPoints = info.anchors;
    this.blockStyles = info.styles;
    this.labelRefs = info.refs || {};
    setCompiledLabels(info.labels || null);
    this.floats = info.floats || {};
    this.columnBreaks = info.columnBreaks || [];
    this.fileEnd = info.fileEnd || null;
    return changed;
  },

  // Probe results lag behind typing; these carry offsets across the edits.
  fromProbe: function(offset, source) {
    return this._probeSource === null ? offset : mapOffset(offset, this._probeSource, source);
  },
  toProbe: function(offset, source) {
    return this._probeSource === null ? offset : mapOffset(offset, source, this._probeSource);
  },

  // Settings Typst uses at `offset`: those of the text it starts, or of the
  // closest text before it. A heading only ever has its own.
  // A page's drawing without the glyphs it shares with the others.
  pageDrawing: function(number) {
    return this.pageBodies[number - 1] || this.pageSvgs[number - 1] || '';
  },

  styleAt: function(offset, source, kind) {
    var at = this.toProbe(offset, source);
    var found = null;
    for (var i = 0; i < this.blockStyles.length; i++) {
      var style = this.blockStyles[i];
      if (style.kind !== kind) continue;
      if (style.o > at) {
        if (!found && kind === 'text') found = style;
        break;
      }
      found = style;
    }
    return kind === 'heading' && found && found.o !== at ? null : found;
  },

  // The font and size a snippet at `offset` inherits, which can come from a
  // template the snippet does not run.
  _textStyleRule: function(offset, source) {
    if (typeof offset !== 'number') return '';
    var style = this.styleAt(offset, source, 'text');
    if (!style) return '';
    var fonts = [].concat(style.font).map(function(f) { return JSON.stringify(String(f && f.name ? f.name : f)); });
    return '\n#set text(font: (' + fonts.join(', ') + ',), size: ' + style.size + 'pt)';
  },

  detectNaturalPageBreaks: async function(rawSource, astNodes) {
    if (!astNodes || astNodes.length === 0) {
      return { naturalBreaks: [], breakPages: [], pageStarts: [0], anchors: [], styles: [] };
    }
    // Without this, `self` below resolved to `window.self`, so probes never
    // reached the document worker and compiled the whole document
    // synchronously on the main thread (multi-second freezes after typing).
    var self = this;
    var activeFile = TypstVFS.activeFile || EditorConfig.files.defaultMain;
    var workspaceEpoch = this._workspaceEpoch;
    var cacheKey = workspaceEpoch + ':' + activeFile + ':' + rawSource;
    if (this._probeCacheKey === cacheKey && this._probeCacheVal) {
      return this._probeCacheVal;
    }

    var explicitBreaks = [];
    var probeOffsets = [];

    // Paragraph-like ranges whose interior may hold a natural page break.
    // Phase 1 probes only their boundaries; word-level probes are added in
    // phase 2 for the few ranges that actually straddle a page.
    var paraRanges = [];
    var styleKinds = new Map(); // probe offset -> kind of text it starts
    var figures = []; // where each `#figure(` starts
    var nodeStarts = [];
    var nodeStartOf = new Map(); // first probe of a node -> where the node begins
    var addParagraphProbes = function(pStart, pEnd, nodeStart) {
      nodeStarts.push(nodeStart);
      nodeStartOf.set(pStart, nodeStart);
      probeOffsets.push(pStart);
      if (pEnd > pStart) probeOffsets.push(pEnd);
      if (pEnd - pStart > 48) paraRanges.push({ start: pStart, end: pEnd });
    };
    // Every word start, so a break lands on the word Typst moved to the next
    // page rather than somewhere after it.
    var wordProbesFor = function(pStart, pEnd) {
      var out = [];
      var gap = /\s+/g;
      gap.lastIndex = pStart;
      var found;
      while ((found = gap.exec(rawSource)) !== null) {
        var nextPos = found.index + found[0].length;
        if (nextPos >= pEnd) break;
        var prefixSlice = rawSource.slice(pStart, nextPos);
        var dollarCount = (prefixSlice.match(/\$/g) || []).length;
        var tickCount = (prefixSlice.match(/`/g) || []).length;
        var openBrk = (prefixSlice.match(/\[/g) || []).length - (prefixSlice.match(/\]/g) || []).length;
        var openPar = (prefixSlice.match(/\(/g) || []).length - (prefixSlice.match(/\)/g) || []).length;
        var lineStart = rawSource.lastIndexOf('\n', nextPos - 1) + 1;
        var inComment = rawSource.slice(lineStart, nextPos).indexOf('//') !== -1;
        if (dollarCount % 2 === 0 && tickCount % 2 === 0 && !inComment && openBrk <= 0 && openPar <= 0 && /[a-zA-Z0-9@]/.test(rawSource[nextPos] || '')) {
          out.push(nextPos);
        }
      }
      return out;
    };

    var checks = new Set();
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
            styleKinds.set(n.markerEnd, n.type === 'heading' ? 'heading' : 'text');
            // A checkbox is only one when nothing is in front of it.
            var state = n.type === 'list-item' ? checkState(rawSource, n) : null;
            if (state !== null && isCheckbox(rawSource, state)) checks.add(n.markerEnd);
            addParagraphProbes(n.markerEnd, n.end, n.start);
          }
          continue;
        }
        if (n.type === 'func-quoted-block' && n.textStart !== undefined && n.textEnd !== undefined && n.textStart < n.textEnd) {
          probeOffsets.push(n.textStart);
          continue;
        }
        if (n.type === 'paragraph') {
          // Behind the label of the block above, which no marker may come before.
          var label = /^(?:\s*<[a-zA-Z_][\w.:-]*>)+\s*/.exec(rawSource.slice(n.start, n.end));
          var textStart = label && label[0].length < n.end - n.start ? n.start + label[0].length : n.start;
          styleKinds.set(textStart, 'text');
          addParagraphProbes(textStart, n.end, n.start);
          continue;
        }
        nodeStarts.push(n.start);
        probeOffsets.push(n.callStart !== undefined ? n.callStart : n.start);
        if (n.type === 'typst-wasm-block' && !n.incomplete && !n.includePath) {
          figureParts(rawSource.slice(n.callStart, n.end)).figures.forEach(function(at) { figures.push(n.callStart + at); });
        }
      }
    };

    collectProbes(astNodes);

    var runProbes = async function(offsets) {
      // A marker in front of a label would become what it names.
      offsets = Array.from(new Set(offsets)).filter(function(off) {
        return !/^\s*<[a-zA-Z_][\w.:-]*>/.test(rawSource.slice(off, off + 120));
      });
      var inserts = offsets.map(function(off) {
        // The empty box makes a heading's marker part of its line: on the baseline.
        // Behind the backslash of a line break it would be escaped.
        var broken = /(?:^|[^\\])(?:\\\\)*\\$/.test(rawSource.slice(Math.max(0, off - 20), off));
        return { at: broken ? off - 1 : checks.has(off) ? off + 4 : off, code: (styleKinds.get(off) === 'heading' ? '#box();' : '') + '#context [#metadata((o: ' + off + ', p: here().page(), x: here().position().x.pt(), y: here().position().y.pt()' +
          (styleKinds.has(off) ? STYLE_PROBE : '') + (styleKinds.get(off) === 'heading' ? HEADING_PROBE : '') + PAGE_PROBE + ')) <__pb>];' };
      });
      figures.forEach(function(at) { var hash = rawSource[at] === '#' ? '#' : '';
        inserts.push({ at: at, skip: hash.length + 6, code: hash + '__pbfig(' + at + ')', last: true }); });
      inserts.sort(function(a, b) { return a.at - b.at || (a.last ? 1 : 0) - (b.last ? 1 : 0); });
      var probeTail = '\n\n#context [#metadata((end: true, p: here().page(), x: here().position().x.pt(), y: here().position().y.pt())) <__pb>]';
      var probeParts = figures.length ? [FIGURE_PROBE] : [];
      var lastPos = 0;
      for (var pIdx = 0; pIdx < inserts.length; pIdx++) {
        var off = inserts[pIdx].at;
        if (off < lastPos || off > rawSource.length) continue;
        probeParts.push(rawSource.slice(lastPos, off));
        probeParts.push(inserts[pIdx].code);
        lastPos = off + (inserts[pIdx].skip || 0);
      }
      probeParts.push(rawSource.slice(lastPos), probeTail);
      if (self._docContext.file === activeFile) probeParts.push(self._docContext.suffix);
      probeParts.push(REF_PROBE, LABEL_PROBE);
      var probeDoc = probeParts.join('');
      var probePath = TypstVFS.createTempFilePath(activeFile, 'pagebreak_probe');
      if (self._docWorker) {
        var activePath = '/' + TypstVFS.normalizePath(activeFile);
        var rootPath = '/' + TypstVFS.normalizePath(self._docRoot || activeFile);
        var wq = await self._docCall('probe', {
          mainPath: rootPath,
          sources: self._healedSources(activePath, probeDoc, rootPath, self._docHealing),
          after: self._healedSources(activePath, rawSource, rootPath, ''),
        });
        return Array.isArray(wq) ? wq : (wq ? [wq] : []);
      }
      var compiler = await $typst.getCompiler();
      await $typst.mapShadow(probePath, new TextEncoder().encode(probeDoc));
      var queried;
      try {
        if (typeof compiler.runWithWorld === 'function') {
          queried = await compiler.runWithWorld({ mainFilePath: probePath }, async function(world) {
            await world.compile({ diagnostics: 'none' });
            return await world.query({ selector: '<__pb>', field: 'value' });
          });
        } else {
          queried = await compiler.query({
            mainFilePath: probePath,
            selector: '<__pb>',
            field: 'value',
          });
        }
      } finally {
        await $typst.unmapShadow(probePath);
      }
      return Array.isArray(queried) ? queried : (queried ? [queried] : []);
    };
    var pageOf = function(entry) {
      var val = entry && entry.value !== undefined ? entry.value : entry;
      return { o: Number(val?.o ?? val?.offset), p: Number(val?.p || val?.page) };
    };

    // Pages and their columns, in reading order.
    var regionOf = function(entry) {
      var val = entry && entry.value !== undefined ? entry.value : entry;
      return regionKey(Number(val.p), columnAt(val.g, Number(val.x)));
    };

    try {
      var results = await runProbes(probeOffsets);
      // Phase 2: only paragraphs whose start and end land on different pages
      // can contain a natural break worth locating at word precision.
      var pageAt = new Map();
      for (var pr = 0; pr < results.length; pr++) {
        var pe = pageOf(results[pr]);
        if (!isNaN(pe.o) && pe.p) pageAt.set(pe.o, regionOf(results[pr]));
      }
      var extraProbes = [];
      for (var rr = 0; rr < paraRanges.length; rr++) {
        var rng = paraRanges[rr];
        var ps = pageAt.get(rng.start);
        var pend = pageAt.get(rng.end);
        if (ps && pend && pend !== ps) extraProbes = extraProbes.concat(wordProbesFor(rng.start, rng.end));
      }
      if (extraProbes.length) {
        results = await runProbes(probeOffsets.concat(extraProbes));
      }
      // A marker in front of the first word of a line is laid out at the end of
      // the previous line. Inside a paragraph, the last marker still on the old
      // page is therefore the one before the first word of the new page.
      var breakAt = function(prevOffset, offset) {
        var rng = paraRanges.find(function(r) { return offset > r.start && offset <= r.end; });
        if (!rng) return nodeStartOf.has(offset) ? nodeStartOf.get(offset) : offset;
        var inside = prevOffset !== null && prevOffset >= rng.start;
        var at = inside ? prevOffset : offset;
        // Typst never leaves one word alone on a page: only the marker behind
        // the paragraph moved, so the page starts at whatever comes next.
        if (offset === rng.end && !/\s/.test(rawSource.slice(at, offset).trim())) {
          var following = nodeStarts.filter(function(s) { return s >= rng.end; });
          return following.length ? Math.min.apply(null, following) : null;
        }
        return at === rng.start ? nodeStartOf.get(at) : at;
      };
      var naturalBreaks = [];
      var breakPages = [];
      var pageStarts = [0];
      var anchors = [];
      var styles = [];
      var refs = {};
      var labels = [];
      var floats = {};
      var fileEnd = null;
      var firstAnchor = results.map(pageOf).find(function(entry) { return entry.p && !isNaN(entry.o); });
      // An included file can begin on any page of its document.
      var lastPage = self._docRoot && self._docRoot !== activeFile && firstAnchor ? firstAnchor.p : 1;
      while (pageStarts.length < lastPage) pageStarts.push(0);
      var prevOffset = null;

      results = withoutReprints(results);
      for (var r = 0; r < results.length; r++) {
        var entry = results[r];
        var val = entry && entry.value !== undefined ? entry.value : entry;
        var p = Number(val?.p || val?.page);
        var o = Number(val?.o ?? val?.offset);
        // Typst drops the punctuation around a referenced number.
        if (val && val.fo !== undefined) {
          var float = floats[val.fo] || (floats[val.fo] = {});
          if (val.part === 'text') { float.text = val.s; (float.box || (float.box = {})).start = val.x; continue; }
          if (val.part === 'box') { Object.assign(float.box || (float.box = {}), { x: val.x, w: val.w }); continue; }
          if (val.before) float.before = val.before;
          // The caption sits above or below the body.
          float.top = float.top === undefined || val.p < float.p ? val.y : Math.min(float.top, val.y);
          float.p = float.p === undefined ? val.p : Math.min(float.p, val.p);
          float.x = float.x === undefined ? val.x : Math.min(float.x, val.x);
          ['scope', 'placement', 'kind', 'n'].forEach(function(name) { if (val[name] !== undefined) float[name] = val[name]; });
          float.placement = float.placement || 'none';
          continue;
        }
        if (val && val.end) { fileEnd = { p: val.p, x: val.x, y: val.y }; continue; }
        if (val && val.label) { labels.push(val); continue; }
        if (val && val.ref) refs[val.ref] = { supplement: val.supplement, number: val.whole ? val.number : val.number.replace(/^[^\w]+|[^\w]+$/g, ''), whole: val.whole };
        if (!p || isNaN(o)) continue;
        if (val.s) styles.push(Object.assign({ o: nodeStartOf.get(o), kind: styleKinds.get(o), heading: val.h }, val.s));
        anchors.push({ o: o, p: p, x: Number(val?.x ?? 0), y: Number(val?.y ?? 0), g: val.g, fn: val.fn, eq: val.eq });
        if (p > lastPage) {
          var at = breakAt(prevOffset, o);
          if (at !== null) {
            var prevPageStart = pageStarts[pageStarts.length - 1] || 0;
            var isExplicit = explicitBreaks.some(function(eb) { return eb <= at && eb >= prevPageStart; });
            if (!isExplicit) {
              naturalBreaks.push(at);
              breakPages.push(p);
            }
            // One block can span several pages; keep pageStarts indexed by page.
            while (pageStarts.length < p) pageStarts.push(at);
            lastPage = p;
          }
        }
        prevOffset = o;
      }
      // Where the lines of a paragraph go on in another column. As above, the
      // line starts at the last marker that is still in the old one.
      var columnBreaks = [];
      anchors.forEach(function(anchor, i) {
        var before = anchors[i - 1];
        if (!before || regionKey(anchor.p, columnAt(anchor.g, anchor.x)) === regionKey(before.p, columnAt(before.g, before.x))) return;
        var rng = paraRanges.find(function(r) { return before.o > r.start && anchor.o <= r.end; });
        // The end of a paragraph is where what follows it starts.
        if (!rng || anchor.o === rng.end) return;
        columnBreaks.push({ o: before.o, next: anchor.o, p: anchor.p, col: columnAt(anchor.g, anchor.x), y: anchor.y });
      });
      var resVal = { columnBreaks: columnBreaks, fileEnd: fileEnd, naturalBreaks: naturalBreaks, breakPages: breakPages, pageStarts: pageStarts, anchors: anchors, styles: styles, refs: refs, labels: labels, floats: floats };
      var isCurrent = this._workspaceEpoch === workspaceEpoch &&
        activeFile === (TypstVFS.activeFile || EditorConfig.files.defaultMain);
      if (isCurrent) {
        this._probeCacheKey = cacheKey;
        this._probeCacheVal = resVal;
      }
      return isCurrent ? resVal : null;
    } catch (err) {
      console.warn('Page layout could not be probed:', err);
      return null;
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
    this._requestedSource = rawSource;

    // Back at the compiled version, by undoing for example.
    if (!force && !this._compileInFlight && this._lastCompiledSource === rawSource && this._lastCompiledFile === activeFile) {
      clearTimeout(this._compileTimer);
      if (this.diagnostics !== this._lastCompiledDiags) {
        this.diagnostics = this._lastCompiledDiags;
        this.updateBadgeStatus(false);
        if (this.onDiagnosticsChangeCallback) this.onDiagnosticsChangeCallback();
      }
      if (this.fastCompileMode && this._probeSource !== rawSource) {
        this._scheduleDeferredDiagnosticsAndProbes(rawSource, astNodes, activeFile, cb);
      }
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

    // Scale the debounce with the measured compile cost: a 2s document should
    // wait for a pause in typing rather than block the main thread (and the
    // queued inline snippet renders) after every keystroke.
    var baseDelay = EditorConfig.timing.wasmCompileDebounceMs;
    var adaptiveDelay = Math.min(1200, Math.round((this.lastCompileMs || 0) * 0.5));
    this._scheduleCompileRun(rawSource, astNodes, activeFile, cb, force, this._lastCompiledFile === activeFile ? Math.max(baseDelay, adaptiveDelay) : 0);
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
      self._enqueueDoc(async function() {
        try {
          self._progress('Compiling ' + activeFile, Math.max(1, Math.round(rawSource.length / 1024)) + ' KB of source', 50);
          var root = projectRoot(rawSource);
          var mainPath = '/' + TypstVFS.normalizePath(root);
          var svgStr = null;
          var pageParts = null;
          var rawDiags = [];
          if (self._docWorker) {
            // Off-main-thread path: the worker compiles, renders and returns
            // the full SVG; typing and inline snippets stay responsive.
            var out = await self._compileInWorker(rawSource, activeFile, root);
            self._docHealing = out.healing || '';
            self._knownHealing = out.healing ? { root: root, healing: out.healing } : null;
            if (!out.unchecked) self._unchecked = null;
            self._docRoot = root;
            self.lastCompileMs = +out.compileMs.toFixed(1);
            rawDiags = out.diagnostics || [];
            svgStr = out.svg;
            pageParts = out.pages;
          } else {
            await TypstVFS.syncToTypstWasm($typst);
            var compiler = await $typst.getCompiler();
            // Collect diagnostics from the incremental compile itself. A second
            // diagnostics-only compile doubles the per-edit cost, which is
            // seconds on heavy documents (e.g. per-word regex show rules).
            var tCompile0 = performance.now();
            var compiled = compiler && typeof compiler.compile === 'function'
              ? await self._withDocContext(rawSource, activeFile, async function(source) {
                  mainPath = '/' + TypstVFS.normalizePath(activeFile);
                  await compiler.addSource(mainPath, source);
                  return await self._compileVector(compiler, mainPath, 'full');
                })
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

            rawDiags = compiled && Array.isArray(compiled.diagnostics) ? compiled.diagnostics : [];
            if (vectorData || (!self.fastCompileMode && rawDiags.length === 0)) {
              svgStr = await self._renderVectorToSvg(vectorData, mainPath);
            }
          }

          self.diagnostics = self._unchecked ? self.diagnostics || [] : rawDiags
            .map(function(d) { return normalizeDiagnosticItem(d, rawSource, activeFile); })
            .filter(Boolean);
          if (self.diagnostics.length === 0) {
            self.slotErrors = {};
            self.lspDiagnostics = [];
          }
          if (!self.diagnostics.some(function(d) { return d.severity === 'error'; })) {
            self._lastCleanCompiledSource = rawSource;
            self._lastCleanCompiledFile = activeFile;
          }

          clearTimeout(self._spinnerTimer);
          self.isCompiling = false;

          if (svgStr && svgStr.indexOf('<svg') !== -1) {
            self._lastCompiledSource = rawSource;
            self._lastCompiledFile = activeFile;
            self._lastCompiledDiags = self.diagnostics;
            self.fullSvg = svgStr;
            var extractedPages = pageParts ? self._takePages(pageParts) : self.extractPagesFromFullSvg(svgStr);
            self.pageSvgs = extractedPages;
            // Tells which pages changed, without the glyphs all pages share.
            self.pageBodies = pageParts ? pageParts.bodies : extractedPages;
            self.pageCount = extractedPages.length;
            self._progress('Finding page breaks', self.pageCount + (self.pageCount === 1 ? ' page' : ' pages'), 70);

            if (self.pageWidthPt > 100) {
              var nextW = +(self.pageWidthPt / EditorConfig.page.ptPerPx).toFixed(1);
              if (Math.abs(nextW - EditorConfig.page.widthPx) > 0.5) {
                EditorConfig.page.widthPx = nextW;
              }
            }
            if (self.pageHeightPt > 100) {
              var nextH = +(self.pageHeightPt / EditorConfig.page.ptPerPx).toFixed(1);
              if (Math.abs(nextH - EditorConfig.page.heightPx) > 0.5) {
                EditorConfig.page.heightPx = nextH;
              }
            }

            if (!self.fastCompileMode && astNodes) {
              self._applyProbe(await self.detectNaturalPageBreaks(rawSource, astNodes), rawSource);
            }
          }

          self.updateBadgeStatus(false);
          if (self.onDiagnosticsChangeCallback) self.onDiagnosticsChangeCallback();
          if (cb) cb(null, svgStr);

          if (self.fastCompileMode) {
            self._scheduleDeferredDiagnosticsAndProbes(rawSource, astNodes, activeFile, cb);
          }
          // Without a rendered document there is nothing to probe.
          if ((!self.fastCompileMode || self._lastCompiledSource !== rawSource)) self._layoutSettled();
        } catch (err) {
          clearTimeout(self._spinnerTimer);
          self.isCompiling = false;
          self.diagnostics = normalizeDiagnosticError(err, rawSource, activeFile);
          self.updateBadgeStatus(false);
          if (self.onDiagnosticsChangeCallback) self.onDiagnosticsChangeCallback();
          if (cb) cb(err, null);
          self._layoutSettled();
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

  // Called when the page layout is final for now: probed, or not going to be.
  _layoutSettled: function() {
    var first = this._layoutPending;
    this._layoutPending = false;
    if (first && this.onUpdateCallback) this.onUpdateCallback();
    if (this.onLayoutSettled) this.onLayoutSettled();
  },

  _scheduleDeferredDiagnosticsAndProbes: function(rawSource, astNodes, activeFile, cb) {
    var self = this;
    clearTimeout(this._fullDiagTimer);
    this._fullDiagTimer = setTimeout(function() {
      if ((TypstVFS.activeFile || EditorConfig.files.defaultMain) !== activeFile) return;
      self._enqueueDoc(async function() {
        // A newer edit superseded this source while it waited in the queue.
        if (self._compileInFlight || self._pendingCompileReq) return;
        if (self._lastCompiledSource !== rawSource) {
          self._layoutSettled();
          return;
        }
        try {
          // Diagnostics already came from the incremental compile; this
          // deferred pass only refreshes page-break probes.
          var nextDiags = self.diagnostics || [];
          var diagsChanged = false;

          var breaksChanged = false;
          var firstLayout = self._layoutPending;
          if (astNodes && (self._docHealing || !nextDiags.some(function(d) { return d.severity === 'error'; }))) {
            breaksChanged = self._applyProbe(await self.detectNaturalPageBreaks(rawSource, astNodes), rawSource);
          }

          self.updateBadgeStatus(false);
          if (diagsChanged && self.onDiagnosticsChangeCallback) self.onDiagnosticsChangeCallback();
          self._layoutPending = false;
          if (breaksChanged && cb) cb(null, self.fullSvg);
          else if (self.onUpdateCallback && firstLayout) self.onUpdateCallback();
        } catch (err) {
          self.diagnostics = normalizeDiagnosticError(err, rawSource, activeFile);
          self.updateBadgeStatus(false);
          if (self.onDiagnosticsChangeCallback) self.onDiagnosticsChangeCallback();
          if (cb) cb(err, null);
        }
        self._layoutSettled();
        self._checkNodes = astNodes;
        self._checkHealing(cb);
      });
    }, self._layoutPending ? 0 : Math.max(self._docWorker ? EditorConfig.timing.workerProbeDebounceMs : EditorConfig.timing.fastDiagDebounceMs, Math.min(4000, Math.round((self.lastCompileMs || 0) * 0.5))));
  },

  // Compile a source that is not the open document (an earlier version, a
  // diff), as if it sat next to `file` (the active one by default). Leaves the open document's
  // compile state alone. Resolves to { svg, pages, errors }.
  // With `root`, the file is shown inside the document that includes it.
  renderStandalone: async function(rawSource, file, root) {
    if (!this.ready) await new Promise(this.init.bind(this));
    var self = this;
    return await this._enqueueDoc(async function() {
      var mainPath = TypstVFS.createTempFilePath(file || TypstVFS.activeFile, 'history');
      var asPart = Boolean(self._docWorker && root && TypstVFS.normalizePath(root) !== TypstVFS.normalizePath(file) && TypstVFS.files[TypstVFS.normalizePath(root)]);
      if (asPart) mainPath = '/' + TypstVFS.normalizePath(root);
      var fileName = TypstVFS.normalizePath(asPart ? file : mainPath);
      var savedContext = self._docContext;
      self._docContext = { file: null, suffix: '' };
      var svg = null;
      var diagnostics;
      try {
        var delta = self._docWorker ? self._collectWorkerDelta() : null;
        var compile = async function(source, healing) {
          if (self._docWorker) {
            var files = delta || { files: [], removed: [], packages: [] };
            delta = null;
            var sent = asPart ? {
              mainPath: mainPath,
              sources: self._healedSources('/' + fileName, source, mainPath, healing),
              after: [fileName, TypstVFS.normalizePath(root)].map(function(name) { return { path: '/' + name, content: TypstVFS.files[name].content }; }),
            } : { mainPath: mainPath, source: healing + source };
            return await self._docCall('render', Object.assign(sent, files));
          }
          source = healing + source;
          await TypstVFS.syncToTypstWasm($typst);
          var compiler = await $typst.getCompiler();
          await compiler.addSource(mainPath, source);
          try {
            var compiled = await compiler.compile({ mainFilePath: mainPath, format: 'vector', diagnostics: 'full' });
            return {
              svg: compiled && compiled.result ? await $typst.svg({ vectorData: compiled.result }) : null,
              diagnostics: (compiled && compiled.diagnostics) || [],
            };
          } finally {
            try { await $typst.unmapShadow(mainPath); } catch (_) {}
          }
        };
        var out = await self._withRefHealing(rawSource, fileName, function(source, healing) {
          if (asPart) return compile(source, healing);
          return self._withDocContext(source, fileName, function(whole) { return compile(whole, healing); });
        });
        svg = out.svg;
        diagnostics = normalizeDiagnosticError(out.diagnostics, rawSource, fileName);
      } catch (err) {
        diagnostics = normalizeDiagnosticError(err, rawSource, fileName);
      } finally {
        self._docContext = savedContext;
      }

      var pages = [];
      if (svg && svg.indexOf('<svg') !== -1) {
        // Splitting pages records their size, which belongs to the open document.
        var width = self.pageWidthPt;
        var height = self.pageHeightPt;
        pages = self.extractPagesFromFullSvg(svg);
        self.pageWidthPt = width;
        self.pageHeightPt = height;
      } else {
        svg = null;
      }
      // Bad references are put right once nothing else is wrong.
      var errors = diagnostics.filter(function(d) { return d.severity === 'error'; });
      var others = errors.filter(function(d) { return !refHealing([d]); });
      return {
        svg: svg,
        pages: pages,
        errors: (others.length ? others : errors)
          .map(function(d) { return { message: d.message, offset: d.file === fileName && d.endOffset > 0 ? d.offset : -1 }; }),
      };
    });
  },

  compilePdf: async function(rawSource, file) {
    if (!this.ready) {
      throw new Error('Typst WASM compiler is still initializing.');
    }
    var self = this;
    var activeFile = file || TypstVFS.activeFile || EditorConfig.files.defaultMain;
    // The whole document, also when the open file is one part of it.
    if (this._docWorker) {
      return await this._enqueueDoc(async function() {
        var savedContext = self._docContext;
        try {
          var root = activeFile === TypstVFS.activeFile ? projectRoot(rawSource) : activeFile;
          var out = await self._compileInWorker(rawSource, activeFile, root, 'pdf');
          if (out.result) return out.result;
          throw out.diagnostics;
        } catch (err) {
          var wrapped = new Error(formatCompileErrorMessage(err, rawSource, activeFile));
          wrapped.diagnostics = normalizeDiagnosticError(err, rawSource, activeFile);
          throw wrapped;
        } finally {
          self._docContext = savedContext;
        }
      });
    }
    return await this._enqueueWasm(async function() {
      await TypstVFS.syncToTypstWasm($typst);
      var mainPath = '/' + TypstVFS.normalizePath(activeFile);
      try {
        var compiler = await $typst.getCompiler();
        if (compiler && typeof compiler.addSource === 'function') {
          return await self._withDocContext(rawSource, activeFile, async function(source) {
            await compiler.addSource(mainPath, source);
            return await $typst.pdf({ mainFilePath: mainPath });
          });
        }
        return await $typst.pdf({ mainContent: rawSource });
      } catch (err) {
        var wrapped = new Error(formatCompileErrorMessage(err, rawSource, activeFile));
        wrapped.diagnostics = normalizeDiagnosticError(err, rawSource, activeFile);
        throw wrapped;
      }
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
      var exportSrc = docLines.join('\n');
      try {
        if (typeof $typst.addSource === 'function') {
          await $typst.addSource(exportPath, exportSrc);
          return await $typst.pdf({ mainFilePath: exportPath });
        }
        return await $typst.pdf({ mainContent: exportSrc });
      } catch (err) {
        var wrapped = new Error(formatCompileErrorMessage(err, exportSrc, exportPath));
        wrapped.diagnostics = normalizeDiagnosticError(err, exportSrc, exportPath);
        throw wrapped;
      }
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
    if (typeof document === 'undefined') return;
    var badge = document.getElementById('compilerBadge');
    var allDiags = this.getAllDiagnostics();
    var errCount = allDiags.filter(function(d) { return d.severity === 'error'; }).length;
    var warnCount = allDiags.filter(function(d) { return d.severity !== 'error'; }).length;

    var badgeState = (showSpinner ? 'busy' : 'done') + ':' + errCount + ':' + warnCount;
    if (badge && badge._state !== badgeState) {
      badge._state = badgeState;
      if (showSpinner) {
        badge.innerHTML = this.spinnerSvg;
        badge.classList.remove('has-err', 'has-warn', 'wasm-idle', 'wasm-live');
        badge.classList.add('wasm-loading');
        badge.setAttribute('aria-label', 'Compiling Typst');
        badge.setAttribute('data-tooltip', 'Compiling…');
      } else {
        badge.classList.remove('wasm-loading');
        if (errCount > 0 || warnCount > 0) {
          var isErr = errCount > 0;
          var countNum = isErr ? errCount : warnCount;
          var labelText = isErr
            ? (errCount + ' error' + (errCount > 1 ? 's' : '') + '. Click to see details.')
            : (warnCount + ' warning' + (warnCount > 1 ? 's' : '') + '. Click to see details.');
          var badgeIcon = isErr
            ? '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="12"/><circle cx="12" cy="16" r="0.6" fill="currentColor"/></svg>'
            : '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><circle cx="12" cy="17" r="0.6" fill="currentColor"/></svg>';
          badge.innerHTML = badgeIcon + '<span class="compiler-badge-count">' + (countNum > 99 ? '99+' : String(countNum)) + '</span>';
          badge.classList.remove('wasm-live', 'wasm-idle', 'has-err', 'has-warn');
          badge.classList.add(isErr ? 'has-err' : 'has-warn');
          badge.setAttribute('aria-label', labelText);
          badge.setAttribute('data-tooltip', labelText);
        } else {
          badge.innerHTML = '';
          badge.classList.remove('has-err', 'has-warn', 'wasm-idle');
          badge.classList.add('wasm-live');
          badge.setAttribute('aria-label', 'No diagnostics');
          badge.setAttribute('data-tooltip', 'No errors');
        }
      }
    }

    var errTabBadge = document.getElementById('errorsCountTabBadge');
    if (errTabBadge) {
      var count = errCount > 0 ? errCount : warnCount;
      errTabBadge.textContent = count > 99 ? '99+' : String(count);
      errTabBadge.classList.toggle('visible', count > 0);
      errTabBadge.classList.toggle('warning', errCount === 0 && warnCount > 0);
      errTabBadge.setAttribute('aria-label', errCount > 0 ? (errCount + ' errors') : (warnCount + ' warnings'));
    }

    var footerCompile = document.getElementById('footerCompileInfo');
    if (footerCompile) {
      footerCompile.textContent = showSpinner
        ? 'Compiling…'
        : (this.lastCompileMs > 0 ? (this.lastCompileMs + ' ms') : 'Ready');
    }
  },
};

export { TypstWasmBridge, normalizeDiagnosticItem, normalizeDiagnosticError, explainDiagnostic, formatCompileErrorMessage };
