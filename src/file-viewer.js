import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { StreamLanguage, HighlightStyle, syntaxHighlighting, bracketMatching } from '@codemirror/language';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { tags } from '@lezer/highlight';
import { EditorConfig, escapeHtml } from './config.js';
import { TypstVFS } from './vfs.js';
import { TypstWasmBridge } from './wasm-bridge.js';

// Minimal viewer/editor for workspace files that are not Typst sources:
// plain text and data files (with BibTeX / YAML highlighting) open in a small
// CodeMirror editor that writes back through the VFS, images open in a
// zoomable viewer, and PDFs open in the browser's own PDF viewer.

const bibtexLanguage = StreamLanguage.define({
  startState() {
    return { depth: 0, inEntryHead: false, expectValue: false };
  },
  token(stream, state) {
    if (stream.eatSpace()) return null;
    if (state.depth === 0) {
      if (stream.peek() === '%') { stream.skipToEnd(); return 'comment'; }
      if (stream.match(/^@[A-Za-z]+/)) { state.inEntryHead = true; return 'keyword'; }
      if (stream.eat('{') || stream.eat('(')) { state.depth = 1; return 'bracket'; }
      stream.next();
      return 'comment';
    }
    if (state.inEntryHead && state.depth === 1) {
      if (stream.match(/^[^,\s}]+/)) return 'labelName';
      if (stream.eat(',')) { state.inEntryHead = false; return 'punctuation'; }
    }
    if (state.depth === 1 && !state.expectValue && stream.match(/^[A-Za-z][\w-]*(?=\s*=)/)) return 'propertyName';
    if (stream.eat('=')) { state.expectValue = true; return 'operator'; }
    if (stream.eat(',')) { state.expectValue = false; return 'punctuation'; }
    if (stream.peek() === '"') {
      stream.next();
      while (!stream.eol()) {
        const ch = stream.next();
        if (ch === '\\') { stream.next(); continue; }
        if (ch === '"') break;
      }
      return 'string';
    }
    if (stream.eat('{')) { state.depth++; return 'bracket'; }
    if (stream.eat('}') || stream.eat(')')) {
      state.depth = Math.max(0, state.depth - 1);
      if (state.depth <= 1) state.expectValue = false;
      if (state.depth === 0) state.inEntryHead = false;
      return 'bracket';
    }
    if (stream.match(/^\d+/)) return 'number';
    stream.next();
    return state.depth > 1 || state.expectValue ? 'string' : null;
  },
});

const yamlLanguage = StreamLanguage.define({
  token(stream) {
    if (stream.sol() && stream.match(/^\s*#.*/)) return 'comment';
    if (stream.eatSpace()) return null;
    if (stream.peek() === '#') { stream.skipToEnd(); return 'comment'; }
    if (stream.match(/^[\w.-]+(?=\s*:)/)) return 'propertyName';
    if (stream.match(/^"(?:[^"\\]|\\.)*"?/) || stream.match(/^'(?:[^']|'')*'?/)) return 'string';
    if (stream.match(/^-?\d+(\.\d+)?\b/)) return 'number';
    if (stream.match(/^(true|false|null|~)\b/)) return 'keyword';
    if (stream.eat(':') || stream.eat('-')) return 'punctuation';
    stream.next();
    return 'string';
  },
});

const viewerHighlight = HighlightStyle.define([
  { tag: tags.keyword, color: '#7c3aed', fontWeight: '600' },
  { tag: tags.labelName, color: '#0f766e', fontWeight: '600' },
  { tag: tags.propertyName, color: '#2563eb' },
  { tag: tags.string, color: '#b45309' },
  { tag: tags.number, color: '#0891b2' },
  { tag: tags.comment, color: '#94a3b8', fontStyle: 'italic' },
  { tag: tags.operator, color: '#64748b' },
  { tag: tags.punctuation, color: '#64748b' },
  { tag: tags.bracket, color: '#64748b' },
]);

function languageFor(name) {
  if (/\.bib$/i.test(name)) return [bibtexLanguage, syntaxHighlighting(viewerHighlight)];
  if (/\.ya?ml$/i.test(name)) return [yamlLanguage, syntaxHighlighting(viewerHighlight)];
  return [];
}

let dialogEl = null;
let activeView = null;
let activeObjectUrl = null;
let pendingCommit = null;

function ensureDialog() {
  if (dialogEl) return dialogEl;
  dialogEl = document.createElement('dialog');
  dialogEl.className = 'file-viewer';
  dialogEl.innerHTML =
    '<div class="file-viewer-head">' +
      '<span class="file-viewer-name"></span>' +
      '<div class="file-viewer-tools"></div>' +
      '<button type="button" class="file-viewer-close" aria-label="Close" title="Close (Esc)">&times;</button>' +
    '</div>' +
    '<div class="file-viewer-body"></div>';
  document.body.appendChild(dialogEl);
  dialogEl.querySelector('.file-viewer-close').addEventListener('click', () => dialogEl.close());
  dialogEl.addEventListener('click', (e) => {
    if (e.target === dialogEl) dialogEl.close();
  });
  dialogEl.addEventListener('close', cleanup);
  return dialogEl;
}

function cleanup() {
  if (pendingCommit) {
    const run = pendingCommit;
    pendingCommit = null;
    run();
  }
  if (activeView) {
    activeView.destroy();
    activeView = null;
  }
  if (activeObjectUrl) {
    URL.revokeObjectURL(activeObjectUrl);
    activeObjectUrl = null;
  }
  if (dialogEl) {
    dialogEl.querySelector('.file-viewer-body').innerHTML = '';
    dialogEl.querySelector('.file-viewer-tools').innerHTML = '';
  }
}

export function isViewerFile(entry) {
  if (!entry) return false;
  if (entry.kind === 'image' || entry.kind === 'binary') return true;
  return entry.kind === 'text' && !/\.typ$/i.test(entry.name);
}

export function openFileViewer(editor, fileName) {
  const entry = TypstVFS.getFile(fileName, null, false);
  if (!entry) return;
  const dlg = ensureDialog();
  // Switching files while open: remount in place. Closing and reopening
  // would deliver the async 'close' event after the new file mounted.
  cleanup();
  dlg.querySelector('.file-viewer-name').textContent = entry.name;
  const body = dlg.querySelector('.file-viewer-body');
  const tools = dlg.querySelector('.file-viewer-tools');

  if (entry.kind === 'text') {
    dlg.dataset.mode = 'text';
    mountTextEditor(editor, entry, body);
  } else if (entry.kind === 'image' || /\.pdf$/i.test(entry.name)) {
    dlg.dataset.mode = 'image';
    const bytes = entry.bytes || TypstVFS.dataUrlToBytes(entry.content);
    const mime = entry.mime && entry.mime !== 'application/octet-stream'
      ? entry.mime
      : (/\.pdf$/i.test(entry.name) ? 'application/pdf' : /\.svg$/i.test(entry.name) ? 'image/svg+xml' : 'image/png');
    activeObjectUrl = bytes ? URL.createObjectURL(new Blob([bytes], { type: mime })) : null;
    if (!activeObjectUrl) {
      body.innerHTML = '<div class="file-viewer-empty">This file could not be read.</div>';
    } else if (mime === 'application/pdf') {
      dlg.dataset.mode = 'pdf';
      body.innerHTML = '<iframe class="file-viewer-pdf" title="' + escapeHtml(entry.name) + '"></iframe>';
      body.querySelector('iframe').src = activeObjectUrl;
    } else {
      mountImageViewer(entry, body, tools);
      addInsertImageButton(editor, entry, tools);
    }
  } else {
    dlg.dataset.mode = 'binary';
    const size = entry.bytes ? entry.bytes.byteLength : 0;
    body.innerHTML = '<div class="file-viewer-empty">No preview for this file type' + (size ? ' (' + formatBytes(size) + ')' : '') + '.</div>';
  }
  if (!dlg.open) dlg.showModal();
  if (activeView) activeView.focus();
}

function formatBytes(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / (1024 * 1024)).toFixed(1) + ' MB';
}

function mountTextEditor(editor, entry, body) {
  let syncTimer = 0;
  const commit = () => {
    clearTimeout(syncTimer);
    syncTimer = 0;
    const text = view.state.doc.toString();
    if (text === entry.content) return;
    entry.content = text;
    TypstVFS.markFileChanged(entry.name);
    // Sources that read this file (bibliographies, data, includes) must
    // recompile against the new contents.
    TypstWasmBridge.invalidateSnippetCache();
    TypstWasmBridge.invalidateDocumentCache();
    editor.scheduleAutosave();
    editor.render(false);
  };
  const view = new EditorView({
    parent: body,
    state: EditorState.create({
      doc: entry.content || '',
      extensions: [
        lineNumbers(),
        history(),
        drawSelection(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        bracketMatching(),
        EditorView.lineWrapping,
        ...languageFor(entry.name),
        keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap, ...searchKeymap,
          { key: 'Mod-s', run: () => { commit(); editor.flushAutosave(); return true; } }]),
        EditorView.updateListener.of((u) => {
          if (!u.docChanged) return;
          clearTimeout(syncTimer);
          syncTimer = setTimeout(commit, 400);
        }),
        EditorView.theme({
          '&': { height: '100%', fontSize: '12.5px' },
          '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.55' },
          '.cm-content': { padding: '10px 0' },
          '.cm-gutters': { background: 'transparent', border: 'none', color: '#a1a1aa' },
        }),
      ],
    }),
  });
  activeView = view;
  // cleanup() (on close or when another file is opened) flushes edits.
  pendingCommit = commit;
}

function addInsertImageButton(editor, entry, tools) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'file-viewer-tool file-viewer-primary';
  b.textContent = 'Insert';
  b.title = 'Insert #image at the cursor';
  b.addEventListener('click', () => {
    dialogEl.close();
    editor.insertTextAtCursors('#image("' + entry.name + '", width: ' + EditorConfig.files.defaultImageWidth + ')');
  });
  tools.appendChild(b);
}

function mountImageViewer(entry, body, tools) {
  body.innerHTML =
    '<div class="file-viewer-stage"><img alt="' + escapeHtml(entry.name) + '" draggable="false" /></div>';
  const stage = body.querySelector('.file-viewer-stage');
  const img = body.querySelector('img');
  let zoom = 1;
  let fitZoom = 1;
  const label = document.createElement('span');
  label.className = 'file-viewer-zoom';
  const apply = () => {
    img.style.width = Math.round(img.naturalWidth * zoom) + 'px';
    label.textContent = Math.round(zoom * 100) + '%';
  };
  const setZoom = (z, cx, cy) => {
    const prev = zoom;
    zoom = Math.max(0.05, Math.min(16, z));
    // Keep the point under the pointer (or the centre) fixed while zooming.
    const rect = stage.getBoundingClientRect();
    const px = (cx !== undefined ? cx - rect.left : rect.width / 2) + stage.scrollLeft;
    const py = (cy !== undefined ? cy - rect.top : rect.height / 2) + stage.scrollTop;
    apply();
    const k = zoom / prev;
    stage.scrollLeft = px * k - (cx !== undefined ? cx - rect.left : rect.width / 2);
    stage.scrollTop = py * k - (cy !== undefined ? cy - rect.top : rect.height / 2);
  };
  const mkBtn = (text, title, fn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'file-viewer-tool';
    b.textContent = text;
    b.title = title;
    b.addEventListener('click', fn);
    tools.appendChild(b);
  };
  mkBtn('\u2212', 'Zoom out', () => setZoom(zoom / 1.25));
  tools.appendChild(label);
  mkBtn('+', 'Zoom in', () => setZoom(zoom * 1.25));
  mkBtn('Fit', 'Fit to window', () => { zoom = fitZoom; apply(); });
  mkBtn('1:1', 'Actual size', () => setZoom(1));
  img.addEventListener('load', () => {
    const rect = stage.getBoundingClientRect();
    fitZoom = Math.min(1, (rect.width - 32) / img.naturalWidth, (rect.height - 32) / img.naturalHeight) || 1;
    zoom = fitZoom;
    apply();
  });
  stage.addEventListener('wheel', (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    setZoom(zoom * Math.exp(-e.deltaY * 0.0025), e.clientX, e.clientY);
  }, { passive: false });
  // Drag to pan.
  let drag = null;
  stage.addEventListener('pointerdown', (e) => {
    drag = { x: e.clientX, y: e.clientY, l: stage.scrollLeft, t: stage.scrollTop };
    stage.setPointerCapture(e.pointerId);
    stage.classList.add('dragging');
  });
  stage.addEventListener('pointermove', (e) => {
    if (!drag) return;
    stage.scrollLeft = drag.l - (e.clientX - drag.x);
    stage.scrollTop = drag.t - (e.clientY - drag.y);
  });
  const endDrag = () => { drag = null; stage.classList.remove('dragging'); };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);
  img.src = activeObjectUrl;
}
