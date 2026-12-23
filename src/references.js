import { TypstVFS } from './vfs.js';
import { escapeHtml } from './config.js';

// Index of everything `@key` can point at: the labels of the compiled document
// and entries in the project's bibliography files (.bib / Hayagriva .yml).
// Used for @-completion and for citation hover cards.

// [{ label, type, name, title }] as the last compile found them. Null until a
// document has compiled; labels are read from the sources meanwhile.
var compiled = null;
var compiledVersion = 0;

export function setCompiledLabels(labels) {
  compiled = labels;
  compiledVersion++;
}

var cache = { sig: '', entries: [], byKey: new Map() };

function stripBibValue(v) {
  return String(v || '')
    .replace(/^[\s{"]+|[\s}",]+$/g, '')
    .replace(/[{}]/g, '')
    .replace(/\\&/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function bibField(body, name) {
  var re = new RegExp('(?:^|[,\\s])' + name + '\\s*=\\s*', 'i');
  var m = re.exec(body);
  if (!m) return '';
  var i = m.index + m[0].length;
  var ch = body[i];
  if (ch === '{') {
    var depth = 0;
    for (var j = i; j < body.length; j++) {
      if (body[j] === '{') depth++;
      else if (body[j] === '}' && --depth === 0) return stripBibValue(body.slice(i + 1, j));
    }
    return stripBibValue(body.slice(i + 1));
  }
  if (ch === '"') {
    var end = body.indexOf('"', i + 1);
    return stripBibValue(body.slice(i + 1, end === -1 ? undefined : end));
  }
  var bare = /^[^,\n}]+/.exec(body.slice(i));
  return bare ? stripBibValue(bare[0]) : '';
}

function shortAuthors(raw) {
  if (!raw) return '';
  var names = raw.split(/\s+and\s+/i).map(function(n) {
    n = n.trim();
    return n.indexOf(',') !== -1 ? n.split(',')[0].trim() : n.split(/\s+/).pop();
  }).filter(Boolean);
  if (names.length === 0) return '';
  if (names.length === 1) return names[0];
  if (names.length === 2) return names[0] + ' & ' + names[1];
  return names[0] + ' et al.';
}

function parseBib(text, file, out) {
  var re = /@([a-zA-Z]+)\s*\{\s*([^,\s]+)\s*,/g;
  var m;
  while ((m = re.exec(text))) {
    var type = m[1].toLowerCase();
    if (type === 'comment' || type === 'string' || type === 'preamble') continue;
    var start = re.lastIndex;
    var next = text.indexOf('\n@', start);
    var body = text.slice(start, next === -1 ? text.length : next);
    out.push({
      key: m[2],
      kind: 'cite',
      type: type,
      title: bibField(body, 'title'),
      author: shortAuthors(bibField(body, 'author')),
      year: bibField(body, 'year') || (bibField(body, 'date').match(/\d{4}/) || [''])[0],
      venue: bibField(body, 'journal') || bibField(body, 'booktitle') || bibField(body, 'publisher'),
      file: file,
    });
  }
}

function parseYaml(text, file, out) {
  var lines = text.split('\n');
  var cur = null;
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    var top = /^([A-Za-z0-9_:.-]+):\s*$/.exec(line);
    if (top) {
      cur = { key: top[1], kind: 'cite', type: '', title: '', author: '', year: '', venue: '', file: file };
      out.push(cur);
      continue;
    }
    if (!cur) continue;
    var f = /^\s+(title|author|date|type|publisher):\s*(.+)$/.exec(line);
    if (!f) continue;
    var val = f[2].replace(/^["']|["']$/g, '').trim();
    if (f[1] === 'title' && !cur.title) cur.title = val;
    else if (f[1] === 'author' && !cur.author) cur.author = val.replace(/^\[|\]$/g, '').split(',')[0];
    else if (f[1] === 'date') cur.year = (val.match(/\d{4}/) || [''])[0];
    else if (f[1] === 'type') cur.type = val;
    else if (f[1] === 'publisher') cur.venue = val;
  }
}

function labelContext(text, idx) {
  // The heading/figure/equation text the label is attached to.
  var lineStart = text.lastIndexOf('\n', idx - 1) + 1;
  var line = text.slice(lineStart, idx).trim();
  var heading = /^=+\s+(.*)$/.exec(line);
  if (heading) return { type: 'heading', title: heading[1].trim() };
  if (/\$\s*$/.test(line)) return { type: 'equation', title: '' };
  var before = text.slice(Math.max(0, idx - 400), idx);
  if (/#figure\s*\([\s\S]*\)\s*$/.test(before) || /\]\s*$/.test(line) && /#figure/.test(before)) {
    var cap = /caption\s*:\s*\[([^\]]*)\]/.exec(before);
    return { type: 'figure', title: cap ? cap[1].trim() : '' };
  }
  return { type: 'label', title: line.slice(-60) };
}

function parseLabels(text, file, out) {
  var re = /<([A-Za-z_][A-Za-z0-9_:.-]*)>/g;
  var m;
  while ((m = re.exec(text))) {
    // Skip `#ref(<x>)` uses and HTML-ish text inside raw blocks loosely.
    var prev = text.slice(Math.max(0, m.index - 6), m.index);
    if (/ref\(\s*$/.test(prev)) continue;
    var ctx = labelContext(text, m.index);
    out.push({ key: m[1], kind: 'label', type: ctx.type, title: ctx.title, author: '', year: '', venue: '', file: file });
  }
}

function signature(activeFile, activeSource) {
  var parts = [compiledVersion, activeFile, activeSource ? activeSource.length : 0];
  var names = Object.keys(TypstVFS.files);
  for (var i = 0; i < names.length; i++) {
    var f = TypstVFS.files[names[i]];
    if (f && typeof f.content === 'string' && /\.(typ|bib|ya?ml)$/i.test(names[i])) parts.push(names[i], f.content.length);
  }
  return parts.join('|');
}

export function getReferenceIndex(activeSource) {
  var activeFile = TypstVFS.activeFile;
  var sig = signature(activeFile, activeSource);
  if (sig === cache.sig) return cache;
  var out = [];
  var names = Object.keys(TypstVFS.files);
  for (var i = 0; i < names.length; i++) {
    var name = names[i];
    var f = TypstVFS.files[name];
    var text = name === activeFile && typeof activeSource === 'string' ? activeSource : (f && f.content);
    if (typeof text !== 'string') continue;
    if (/\.bib$/i.test(name)) parseBib(text, name, out);
    else if (/\.ya?ml$/i.test(name)) parseYaml(text, name, out);
    else if (/\.typ$/i.test(name)) parseLabels(text, name, out);
  }
  if (compiled) {
    // The sources only say which file a label is in.
    var files = new Map();
    out.forEach(function(entry) { if (entry.kind === 'label' && !files.has(entry.key)) files.set(entry.key, entry.file); });
    out = compiled.map(function(l) {
      var title = l.title.replace(/\s+/g, ' ').trim();
      if (title.length > 160) title = title.slice(0, 159) + '…';
      return { key: l.label, kind: 'label', type: l.type, name: l.name, title: title, author: '', year: '', venue: '', file: files.get(l.label) || '' };
    }).concat(out.filter(function(entry) { return entry.kind !== 'label'; }));
  }
  var byKey = new Map();
  for (var j = 0; j < out.length; j++) if (!byKey.has(out[j].key)) byKey.set(out[j].key, out[j]);
  cache = { sig: sig, entries: Array.from(byKey.values()), byKey: byKey };
  return cache;
}

export function lookupReference(key, activeSource) {
  return getReferenceIndex(activeSource).byKey.get(key) || null;
}

export function describeReference(entry) {
  if (!entry) return '';
  if (entry.kind === 'cite') {
    var who = [entry.author, entry.year].filter(Boolean).join(', ');
    return [who, entry.title].filter(Boolean).join(' — ');
  }
  var kind = entry.name || { heading: 'Section', figure: 'Figure', equation: 'Equation', footnote: 'Footnote' }[entry.type] || 'Label';
  return kind + (entry.title ? ': ' + entry.title : '');
}

// The citation or label reference under `offset`: `@key`, `<key>` or
// `label("key")`. Null when it points at nothing the project defines.
export function referenceAt(src, offset) {
  var from = src.lastIndexOf('\n', offset - 1) + 1;
  var to = src.indexOf('\n', offset);
  var line = src.slice(from, to === -1 ? src.length : to);
  var re = /@([A-Za-z0-9_:.-]*[A-Za-z0-9_])|<([^\s<>]+)>|label\("([^"]+)"\)/g;
  var m;
  while ((m = re.exec(line))) {
    var start = from + m.index;
    var end = start + m[0].length;
    if (offset < start || offset > end) continue;
    var ref = lookupReference(m[1] || m[2] || m[3], src);
    return ref ? { ref: ref, start: start, end: end } : null;
  }
  return null;
}

export function referenceCardHtml(ref) {
  if (ref.kind === 'cite') {
    var meta = [ref.author, ref.year].filter(Boolean).join(' · ');
    return '<div class="ref-card">' +
      '<div class="ref-card-kind">Citation · ' + escapeHtml(ref.key) + '</div>' +
      (ref.title ? '<div class="ref-card-title">' + escapeHtml(ref.title) + '</div>' : '') +
      (meta ? '<div class="ref-card-meta">' + escapeHtml(meta) + '</div>' : '') +
      (ref.venue ? '<div class="ref-card-meta">' + escapeHtml(ref.venue) + '</div>' : '') +
      '<div class="ref-card-file">' + escapeHtml(ref.file) + '</div>' +
      '</div>';
  }
  return '<div class="ref-card">' +
    '<div class="ref-card-kind">Reference · ' + escapeHtml(ref.key) + '</div>' +
    '<div class="ref-card-title">' + escapeHtml(describeReference(ref)) + '</div>' +
    (ref.file ? '<div class="ref-card-file">' + escapeHtml(ref.file) + '</div>' : '') +
    '</div>';
}
