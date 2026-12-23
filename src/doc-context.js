import { TypstVFS } from './vfs.js';
import { TypstBidirectionalTranspiler } from './transpiler.js';
import { topLevelStatements } from './preamble.js';

// Block previews compile in isolation, but outlines, bibliographies and
// citation numbers depend on the whole document. This module collects that
// context from the project so it can be added, invisibly, to a snippet.

var CITE_OR_INCLUDE = /#include\s*\(?\s*"([^"\n]+)"|(?<!\\)@([A-Za-z0-9_](?:[A-Za-z0-9_:.-]*[A-Za-z0-9_])?)|\bcite\(\s*(?:<([^>\s]+)>|label\("([^"\n]+)"\))/g;
var NO_CONTEXT = { before: '', after: '' };

// Same-length copy with comments and raw text blanked out, so offsets match.
export function blankInert(src) {
  return src.replace(/```[\s\S]*?```|`[^`\n]*`|\/\*[\s\S]*?\*\/|(?<!:)\/\/[^\n]*/g, function(m) {
    return m.replace(/[^\n]/g, ' ');
  });
}

function resolvePath(rel, fromFile) {
  var dir = fromFile.slice(0, fromFile.lastIndexOf('/') + 1);
  return TypstVFS.normalizePath(rel.charAt(0) === '/' ? rel : dir + rel);
}

function absolutizePaths(code, fromFile) {
  return code.replace(/"([^"\n:@]+\.(?:typ|bib|ya?ml|csl|png|jpe?g|gif|svg|webp|pdf|csv|json|toml|xml|txt))"/gi, function(_m, rel) {
    return '"/' + resolvePath(rel, fromFile) + '"';
  });
}

// The files `source` includes, in order: [{ path, at }]. Kept per source, as
// every edit asks about every file of the project.
var includeCache = new Map();
function includesOf(source, file) {
  var key = file + '\n' + source;
  var list = includeCache.get(key);
  if (list) return list;
  list = [];
  if (source.indexOf('include') !== -1) {
    var blank = blankInert(source);
    var re = /(?:^|[^\w.-])include\s*\(?\s*"([^"\n]+)"/g;
    var m;
    while ((m = re.exec(blank))) list.push({ path: resolvePath(m[1], file), at: m.index + m[0].indexOf('include') });
  }
  if (includeCache.size > 500) includeCache.clear();
  includeCache.set(key, list);
  return list;
}

// How `file` gets into the document: the files from the outermost one down to
// its parent, each with where it includes the next. Empty when nothing does.
function includeChain(sources, file) {
  var seen = new Set([file]);
  var names = Object.keys(sources);
  var chain = [];
  var current = file;
  for (;;) {
    var at = -1;
    var parent = names.find(function(name) {
      if (seen.has(name)) return false;
      var hit = includesOf(sources[name], name).find(function(inc) { return inc.path === current; });
      if (hit) at = hit.at;
      return Boolean(hit);
    });
    if (!parent) return chain;
    seen.add(parent);
    chain.unshift({ file: parent, at: at });
    current = parent;
  }
}

function findBibliography(sources, order) {
  for (var i = 0; i < order.length; i++) {
    var path = order[i];
    var calls = String(sources[path] || '').matchAll(/^[^\/\n]*?(?<![\w-])bibliography\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/gm);
    var m = Array.from(calls).find(function(call) { return /\.(?:bib|ya?ml)"/i.test(call[1]); });
    if (!m) continue;
    var args = absolutizePaths(m[1], path);
    var keys = new Set();
    var pathRe = /"\/([^"\n]+\.(?:bib|ya?ml))"/gi;
    var pm;
    while ((pm = pathRe.exec(args))) {
      var entry = TypstVFS.files[pm[1]];
      var text = entry && typeof entry.content === 'string' ? entry.content : '';
      var keyRe = /\.bib$/i.test(pm[1]) ? /@[A-Za-z]+\s*\{\s*([^,\s]+)\s*,/g : /^([A-Za-z0-9_][^:\s]*)\s*:/gm;
      var km;
      while ((km = keyRe.exec(text))) if (!/["\\]/.test(km[1])) keys.add(km[1]);
    }
    return { call: '#bibliography(' + args + ')', keys: keys };
  }
  return null;
}

// Follow `text` and everything it includes in document order, recording cited
// keys (first use first) and whether a bibliography is printed.
function scanCitations(sources, bib, file, text, out, stack) {
  var blank = blankInert(text);
  if (/\bbibliography\s*\(/.test(blank)) out.hasBibliography = true;
  if (/#set\s+page\b|\bpagebreak\s*\(/.test(blank)) out.hasPageRules = true;
  var re = new RegExp(CITE_OR_INCLUDE.source, 'gm');
  var m;
  while ((m = re.exec(blank))) {
    if (m[1]) {
      var target = resolvePath(m[1], file);
      if (sources[target] !== undefined && stack.indexOf(target) === -1) {
        scanCitations(sources, bib, target, sources[target], out, stack.concat(target));
      }
      continue;
    }
    var key = m[2] || m[3] || m[4];
    if (bib && bib.keys.has(key)) out.keys.add(key);
  }
  return out;
}

function newScan() {
  return { keys: new Set(), hasBibliography: false, hasPageRules: false };
}

// Every citation asks for the same project state on every render, so it is
// kept until a file's text changes (unchanged strings compare by reference).
var projectCache = null;
function getProject(rawSource) {
  var activeFile = TypstVFS.activeFile;
  var stamp = [activeFile, rawSource];
  var sources = {};
  Object.keys(TypstVFS.files).forEach(function(name) {
    var content = TypstVFS.files[name].content;
    if (typeof content !== 'string' || !/\.(?:typ|bib|ya?ml)$/i.test(name)) return;
    if (name === activeFile) content = rawSource;
    stamp.push(name, content);
    if (/\.typ$/i.test(name)) sources[name] = content;
  });
  if (projectCache && projectCache.stamp.length === stamp.length &&
      projectCache.stamp.every(function(v, i) { return v === stamp[i]; })) {
    return projectCache;
  }
  sources[activeFile] = rawSource;
  var chain = includeChain(sources, activeFile);
  var root = chain.length ? chain[0].file : activeFile;
  // A bibliography of this document, wherever its files put it, comes before
  // those of other documents in the folder.
  var own = [activeFile, root].concat(chain.map(function(link) { return link.file; }));
  own.forEach(function(file) {
    var re = /#import\s+"([^"@\n]+)"/g;
    var m;
    while ((m = re.exec(sources[file] || ''))) own.push(resolvePath(m[1], file));
    if (own.length > 200) own.length = 200;
  });
  var bib = findBibliography(sources, Array.from(new Set(own.concat(Object.keys(sources)))));
  var cited = bib ? scanCitations(sources, bib, root, sources[root], newScan(), [root]).keys : new Set();
  projectCache = { stamp: stamp, activeFile: activeFile, sources: sources, root: root, chain: chain, bib: bib, cited: Array.from(cited) };
  projectCache.citeSig = bib ? [activeFile, bib.call, Array.from(bib.keys).join(' '), projectCache.cited.join(' ')].join('\n') : '';
  return projectCache;
}

// The document the active file belongs to: itself, or the file that includes it.
export function projectRoot(rawSource) {
  return getProject(rawSource).root;
}

// The file that includes the active one, or null.
export function parentFile(rawSource) {
  var chain = getProject(rawSource).chain;
  return chain.length ? chain[chain.length - 1].file : null;
}

// The files the document is made of: those whose text is part of it, and the
// ones they import code from.
var filesCache = { project: null, files: null };
export function documentFiles(rawSource) {
  var project = getProject(rawSource);
  if (filesCache.project === project) return filesCache.files;
  var parts = [];
  var others = [];
  var visit = function(file, list) {
    if (project.sources[file] === undefined || parts.indexOf(file) !== -1 || others.indexOf(file) !== -1) return;
    list.push(file);
    var text = project.sources[file];
    includesOf(text, file).forEach(function(inc) { visit(inc.path, list); });
    Array.from(blankInert(text).matchAll(/\bimport\s*\(?\s*"([^"\n@]+\.typ)"/g)).forEach(function(m) { visit(resolvePath(m[1], file), others); });
  };
  visit(project.root, parts);
  visit(TypstVFS.activeFile, parts);
  filesCache = { project: project, files: { parts: parts, others: others } };
  return filesCache.files;
}

// Whether the document turns `- [ ]` into checkboxes, as the cheq package does.
// Any show rule may, so without that package it is 'maybe' until a sample has
// been drawn (see checklist.js).
export function usesChecklist(rawSource) {
  var files = documentFiles(rawSource);
  if (files.checklist === undefined) {
    var code = files.parts.concat(files.others).map(function(name) { return blankInert(getProject(rawSource).sources[name] || ''); }).join('\n');
    files.checklist = /@(?:preview|local)\/cheq:/.test(code) || (/\bshow\b/.test(code) && 'maybe');
  }
  return files.checklist;
}

// Whether `[state]` becomes a checkbox: what its drawing says, or else a guess.
export function isCheckbox(rawSource, state) {
  var drawn = documentFiles(rawSource).checkboxes;
  return drawn && state in drawn ? drawn[state] : usesChecklist(rawSource) === true;
}
export function noteCheckbox(rawSource, state, isDrawn) {
  var files = documentFiles(rawSource);
  files.checkboxes = files.checkboxes || {};
  files.checkboxes[state] = isDrawn;
}

// The character in the `[x]` a list item starts with, or null when nothing in
// the document could make a checkbox of it.
export function checkState(rawSource, item) {
  if (item.listKind !== 'bullet') return null;
  var m = /^\[([^\[\]\n\\])\] (?=\S)/.exec(rawSource.slice(item.markerEnd, item.markerEnd + 6));
  return m && usesChecklist(rawSource) ? m[1] : null;
}

// All code in effect at `offset` of the active file, from the top of the
// document down through the files that include it, when a template styles the
// document. Null without one. Page settings are left out.
var templateCache = { chain: null, text: '' };
export function templatePreamble(rawSource, offset) {
  var project = getProject(rawSource);
  var usable = function(entry) { return !/^#set\s+page\b/.test(entry.text); };
  if (templateCache.chain !== project.chain) {
    templateCache = {
      chain: project.chain,
      text: project.chain.map(function(link) {
        return topLevelStatements(project.sources[link.file])
          .filter(function(entry) { return entry.start < link.at && usable(entry); })
          .map(function(entry) { return absolutizePaths(entry.text, link.file); }).join('\n');
      }).join('\n'),
    };
  }
  var own = topLevelStatements(rawSource)
    .filter(function(entry) { return entry.start < offset && usable(entry); })
    .map(function(entry) { return entry.text; }).join('\n');
  var text = templateCache.text + '\n' + own;
  return /^#show\s*:/m.test(text) ? text : null;
}

export function isBibliographyKey(key, rawSource) {
  var bib = getProject(rawSource).bib;
  return Boolean(bib && bib.keys.has(key));
}

// Hidden markup to put around a snippet that cites sources or prints the
// bibliography. Typst lists only cited works and numbers them by first use,
// so the document's other citations have to be present too.
var contextCache = { sig: null, byCode: new Map() };
export function citationContext(code, rawSource, inline) {
  if (!/@|\bcite\s*\(|\bbibliography\s*\(|#include\b/.test(code)) return NO_CONTEXT;
  var project = getProject(rawSource);
  if (!project.bib) return NO_CONTEXT;
  // What follows depends on the bibliography and the order of citations, which
  // most edits leave alone, and on nothing else unless files are included.
  if (/#include\b/.test(code)) return buildCitationContext(code, project, inline);
  if (contextCache.sig !== project.citeSig) contextCache = { sig: project.citeSig, byCode: new Map() };
  var key = (inline ? 'i' : 'b') + code;
  var context = contextCache.byCode.get(key);
  if (!context) contextCache.byCode.set(key, (context = buildCitationContext(code, project, inline)));
  return context;
}

function buildCitationContext(code, project, inline) {
  var used = scanCitations(project.sources, project.bib, project.activeFile, code, newScan(), [project.activeFile]);
  if (!used.hasBibliography && !used.keys.size) return NO_CONTEXT;

  // A citation's number only depends on the ones before it. Leaving out later
  // ones keeps existing previews cached when a citation is added further down.
  var cited = project.cited;
  if (!used.hasBibliography) {
    var last = -1;
    used.keys.forEach(function(key) { last = Math.max(last, cited.indexOf(key)); });
    cited = cited.slice(0, last + 1);
  }
  var cites = cited.map(function(key) { return '#cite(label("' + key + '"), form: none)'; }).join('');
  var bib = used.hasBibliography ? '' : '#show bibliography: none\n' + project.bib.call;
  if (inline) {
    return {
      before: cites && '#box(width: 0pt, height: 0pt)[' + cites + ']',
      after: bib && '#box(width: 0pt, height: 0pt, clip: true, hide[' + bib + '])',
    };
  }
  var hiddenCites = cites && '#place(hide[' + cites + '])';
  var hiddenBib = bib && '\n#place(hide[' + bib + '])';
  // Content ahead of `#set page` or a page break would add an empty page.
  return used.hasPageRules
    ? { before: '', after: '\n' + hiddenCites + hiddenBib }
    : { before: hiddenCites && hiddenCites + '\n', after: hiddenBib };
}

// A heading's source line without anything that would close or leave open the
// brackets of the hidden block it is copied into. Null when it cannot be used.
function headingLine(raw, blank) {
  var depth = 0;
  for (var i = 0; i < blank.length; i++) {
    if (blank[i] === '\\') { i++; continue; }
    if (blank[i] === '[') depth++;
    else if (blank[i] === ']' && --depth < 0) return raw.slice(0, i);
  }
  return depth === 0 ? raw : null;
}

// Hidden copy of everything an `#outline(...)` can list. `blockStart` and
// `blockEnd` delimit the outline's own block in the active file; `pageStarts`
// holds the source offset at which each page begins.
export function outlineContext(code, rawSource, blockStart, blockEnd, pageStarts) {
  if (!/(?:^|[^\w.-])outline\s*\(/.test(blankInert(code))) return '';
  var project = getProject(rawSource);
  var withFigures = /\bfigure\b/.test(code);
  var out = [];
  var page = 1;       // physical page of the current position
  var pageShift = 0;  // from `#counter(page).update(n)`
  var shownPage = 1;  // what the snippet's page counter currently holds

  var pushEntry = function(markup) {
    if (page + pageShift !== shownPage) {
      shownPage = page + pageShift;
      out.push('#counter(page).update(' + shownPage + ')');
    }
    out.push(markup);
  };

  var walk = function(file, stack) {
    var src = project.sources[file];
    var blank = blankInert(src);
    var isActive = file === project.activeFile;
    var statements = topLevelStatements(src);
    var si = 0;
    // Statements, includes, counter updates, heading lines and function calls.
    var re = /^[ \t]*=+[ \t][^\n]*|#(?:let|import|set|show)(?=[\s(])|#include\s*\(?\s*"([^"\n]+)"|#counter\((heading|page)\)\.(?:update|step)\([^()\n]*\)|#(?:heading|figure|bibliography)(?=[(\[])/gm;
    var m;
    while ((m = re.exec(blank))) {
      var at = m.index;
      var token = m[0];
      if (isActive && at >= blockStart && at < blockEnd) { re.lastIndex = blockEnd; continue; }

      while (si < statements.length && statements[si].start < at) si++;
      if (si < statements.length && statements[si].start === at) {
        var text = statements[si].text;
        // Earlier statements of the active file are already in the preamble.
        if ((!isActive || at >= blockEnd) && /^#(?:let|import)\b|^#set\s+heading\b/.test(text)) {
          out.push(isActive ? text : absolutizePaths(text, file));
        }
        re.lastIndex = at + text.length;
        continue;
      }
      if (/^#(?:let|import|set|show)$/.test(token)) continue;

      if (isActive) {
        page = 1;
        for (var p = 1; p < pageStarts.length && pageStarts[p] <= at + token.search(/\S/); p++) page = p + 1;
      }

      if (m[1]) {
        var target = resolvePath(m[1], file);
        if (project.sources[target] !== undefined && stack.indexOf(target) === -1) {
          out.push('#[');
          walk(target, stack.concat(target));
          out.push(']');
        }
      } else if (m[2] === 'heading') {
        out.push(token);
      } else if (m[2] === 'page') {
        var set = /update\(\s*(\d+)\s*\)/.exec(token);
        if (set) pageShift = Number(set[1]) - page;
      } else if (token.charAt(0) === '#') {
        var call = TypstBidirectionalTranspiler.matchFunctionCallAt(src, at, src.length, false);
        if (!call || call.healed) continue;
        if (token === '#bibliography') {
          // Its title is a heading too.
          var title = /\btitle\s*:\s*("(?:\\.|[^"\\])*"|\[[^\]]*\]|none\b)/.exec(src.slice(at, call.callEnd));
          if (!title || title[1] !== 'none') pushEntry('#heading(level: 1, numbering: none, ' + (title ? title[1] : '[Bibliography]') + ')');
          re.lastIndex = call.callEnd;
          continue;
        }
        if (token === '#heading' || withFigures) {
          var callText = src.slice(at, call.callEnd);
          pushEntry(isActive ? callText : absolutizePaths(callText, file));
          re.lastIndex = call.callEnd;
        }
      } else {
        var line = headingLine(src.slice(at, at + token.length), token);
        if (line && /=[ \t]+\S/.test(line)) pushEntry(line);
      }
    }
  };
  walk(project.root, [project.root]);

  // The show rules stop the document's own heading styles from running here;
  // a rule that inserts a page break is an error inside a container.
  return out.length
    ? '\n#place(hide[\n#show heading: none\n#show figure: none\n' + out.join('\n') + '\n])'
    : '';
}

export function projectBibliographyCall() {
  var active = TypstVFS.getFile(TypstVFS.activeFile);
  var bib = getProject(active && typeof active.content === 'string' ? active.content : '').bib;
  return bib ? bib.call : null;
}
