// Reference targets (labels + bibliography files) taken from the most recent
// full-document compile, for `@`/`<` completion and reference hovers.
//
// tinymist-web never compiles, so it cannot offer these. Instead the regular
// incremental compile runs on a world we keep alive for one extra
// `world.query`, which reads the document that compile just produced (a
// query on an uncompiled world fails with "document is not compiled"), so no
// second compile happens. Used by both the doc worker and the main-thread
// fallback; results must stay structured-clone safe.

// typst.ts keeps its wasm handles behind this registered symbol.
const kObject = Symbol.for('reflexo-obj');

const REF_SELECTOR = 'selector.or(heading, figure, math.equation, footnote, bibliography)';
// Skip the query when nothing in the main source can produce a target.
const MAY_HAVE_TARGETS = /<[A-Za-z_][\w:.-]*>|bibliography|#include|#import/;

const DIAG_ARG = { none: 1, unix: 2, full: 3 };

function contentText(c) {
  if (c == null) return '';
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map(contentText).join('');
  if (typeof c !== 'object') return String(c);
  if (c.func === 'space' || c.func === 'linebreak' || c.func === 'parbreak') return ' ';
  if (typeof c.text === 'string') return c.text;
  if (c.children) return contentText(c.children);
  if (c.body) return contentText(c.body);
  return '';
}

function clip(s, n) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

export function extractReferenceTargets(elements) {
  const labels = [];
  const seen = new Set();
  const bibSources = [];
  for (const el of Array.isArray(elements) ? elements : []) {
    if (!el || typeof el !== 'object') continue;
    if (el.func === 'bibliography') {
      const src = Array.isArray(el.sources) ? el.sources : (el.sources ? [el.sources] : []);
      for (const s of src) if (typeof s === 'string' && !bibSources.includes(s)) bibSources.push(s);
      continue;
    }
    const key = typeof el.label === 'string' ? el.label.replace(/^<|>$/g, '') : '';
    if (!key || seen.has(key)) continue;
    seen.add(key);
    let kind = el.func;
    let text = '';
    if (el.func === 'heading') {
      text = contentText(el.body);
      kind = 'heading';
    } else if (el.func === 'figure') {
      const supplement = contentText(el.supplement) || 'Figure';
      kind = supplement.toLowerCase();
      text = contentText(el.caption && el.caption.body !== undefined ? el.caption.body : el.caption);
    } else if (el.func === 'equation') {
      kind = 'equation';
    } else if (el.func === 'footnote') {
      text = contentText(el.body);
    }
    labels.push({
      key,
      kind,
      text: clip(text, 160),
      level: typeof el.level === 'number' ? el.level : undefined,
    });
  }
  return { labels, bibSources };
}

// Drop-in replacement for `compiler.compile({ incrementalServer, ... })`.
// Returns { compiled, refs }; refs is null when the query was skipped or the
// SDK internals are unavailable (callers then keep the previous targets).
export async function compileWithReferences(compiler, opts, source) {
  const raw = compiler && compiler.compiler;
  const srv = opts.incrementalServer && opts.incrementalServer[kObject];
  if (!raw || typeof raw.snapshot !== 'function' || !srv) {
    return { compiled: await compiler.compile(opts), refs: null };
  }
  const world = raw.snapshot(undefined, opts.mainFilePath, undefined);
  try {
    const compiled = world.incr_compile(srv, DIAG_ARG[opts.diagnostics] || 3);
    let refs = null;
    if (typeof source !== 'string' || MAY_HAVE_TARGETS.test(source)) {
      try {
        refs = extractReferenceTargets(JSON.parse(world.query(0, REF_SELECTOR, null)));
      } catch (_) {
        refs = null;
      }
    } else {
      refs = { labels: [], bibSources: [] };
    }
    return { compiled, refs };
  } finally {
    try { world.free(); } catch (_) {}
  }
}

// Main-thread store: the latest targets per compiled main file.
export const ReferenceTargets = {
  file: null,
  labels: [],
  bibSources: [],
  set(file, refs) {
    if (!refs) return;
    this.file = file;
    this.labels = refs.labels || [];
    this.bibSources = refs.bibSources || [];
  },
  get(file) {
    return this.file && this.file === file ? this : null;
  },
  clear() {
    this.file = null;
    this.labels = [];
    this.bibSources = [];
  },
};
