import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { StreamLanguage, HighlightStyle, syntaxHighlighting, bracketMatching } from '@codemirror/language';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { tags } from '@lezer/highlight';
import { EditorConfig, escapeHtml } from './config.js';
import { TypstVFS } from './vfs.js';
import { TypstWasmBridge } from './wasm-bridge.js';
import { themedChrome } from './code-editor.js';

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
  { tag: tags.keyword, color: 'light-dark(#7c3aed, #b08cf5)', fontWeight: '600' },
  { tag: tags.labelName, color: 'light-dark(#0f766e, #5cc4b8)', fontWeight: '600' },
  { tag: tags.propertyName, color: 'light-dark(#2563eb, #7fb0ff)' },
  { tag: tags.string, color: 'light-dark(#b45309, #e0a45c)' },
  { tag: tags.number, color: 'light-dark(#0891b2, #5cc3dc)' },
  { tag: tags.comment, color: 'light-dark(#94a3b8, #7d8794)', fontStyle: 'italic' },
  { tag: tags.operator, color: 'light-dark(#64748b, #98a2b0)' },
  { tag: tags.punctuation, color: 'light-dark(#64748b, #98a2b0)' },
  { tag: tags.bracket, color: 'light-dark(#64748b, #98a2b0)' },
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

// The viewer takes the main editor's place (like opening a file in VS Code),
// rather than floating over it. "Back" or Esc returns to the Typst document.
function ensureDialog() {
  if (dialogEl) return dialogEl;
  dialogEl = document.createElement('section');
  dialogEl.className = 'file-viewer';
  dialogEl.hidden = true;
  dialogEl.setAttribute('aria-label', 'File viewer');
  dialogEl.innerHTML =
    '<div class="file-viewer-head">' +
      '<button type="button" class="file-viewer-back" data-tooltip="Back to document" data-kbd="Esc" aria-label="Back to document">' +
        '<svg class="ui-icon" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M224,128a8,8,0,0,1-8,8H59.31l58.35,58.34a8,8,0,0,1-11.32,11.32l-72-72a8,8,0,0,1,0-11.32l72-72a8,8,0,0,1,11.32,11.32L59.31,120H216A8,8,0,0,1,224,128Z"/></svg>' +
        '<span class="file-viewer-back-label"></span>' +
      '</button>' +
      '<span class="file-viewer-sep">/</span>' +
      '<span class="file-viewer-name"></span>' +
      '<div class="file-viewer-tools"></div>' +
    '</div>' +
    '<div class="file-viewer-body"></div>';
  const workspace = document.getElementById('workspaceWrap') || document.getElementById('workspace');
  workspace.parentNode.insertBefore(dialogEl, workspace.nextSibling);
  dialogEl.querySelector('.file-viewer-back').addEventListener('click', () => closeFileViewer());
  dialogEl.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.cm-panels .cm-search')) {
      e.preventDefault();
      closeFileViewer();
    }
  });
  return dialogEl;
}

export function isFileViewerOpen() {
  return Boolean(dialogEl && !dialogEl.hidden);
}

// Keep in step with the body.file-viewer-open menu rules in styles.css.
const VIEWER_ACTIONS = /^(new-file|new-folder|open-file|open-folder|save-typ|toggle-sidebar|toggle-menus|theme-.+|show-errors|show-packages|show-files|typst-docs|menu-search)$/;

export function isActionAllowed(action) {
  return !isFileViewerOpen() || VIEWER_ACTIONS.test(action);
}

export function closeFileViewer() {
  if (!isFileViewerOpen()) return;
  cleanup();
  dialogEl.hidden = true;
  document.body.classList.remove('file-viewer-open');
  window.dispatchEvent(new Event('resize'));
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
  dlg.querySelector('.file-viewer-back-label').textContent = (TypstVFS.activeFile || 'Document').split('/').pop();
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
  dlg.hidden = false;
  document.body.classList.add('file-viewer-open');
  if (activeView) activeView.focus();
  else dlg.querySelector('.file-viewer-back').focus();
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
          '.cm-gutters': { background: 'transparent', border: 'none', color: 'light-dark(#a1a1aa, #6f757d)' },
          '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--text-main)' },
          '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'light-dark(#cceeff44, rgba(255, 255, 255, 0.045))' },
          ...themedChrome,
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
    closeFileViewer();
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
