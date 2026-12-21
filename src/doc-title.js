// Header document title. The title is the document's own
// `#set document(title: ...)`; editing it rewrites that rule. The file name
// sits beside it as a subtitle and opens a switcher for the project's .typ
// files. With no title yet, the file name takes the title's place until it
// is clicked.
import { TypstVFS } from './vfs.js';

var TITLE_RE = /#set\s+document\s*\(([^)]*?)\btitle\s*:\s*(?:"((?:[^"\\]|\\.)*)"|\[([^\]]*)\])/;

export function readDocumentTitle(src) {
  var m = TITLE_RE.exec(src || '');
  if (!m) return '';
  if (m[2] != null) return m[2].replace(/\\(.)/g, '$1');
  return (m[3] || '').trim();
}

function typstString(s) {
  return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

export function initDocTitle(editor) {
  var row = document.querySelector('.doc-name-row');
  var input = document.getElementById('docTitleInput');
  var fileBtn = document.getElementById('activeFileNameLabel');
  var menu = document.getElementById('menuDocFiles');
  if (!row || !input || !fileBtn || !menu) return { sync: function() {} };

  var editing = false;
  var lastTitle = null;

  function sync() {
    var title = readDocumentTitle(editor.rawSource);
    var file = TypstVFS.activeFile || fileBtn.textContent;
    document.title = (title || file) + ' · Typst';
    if (editing || title === lastTitle) return;
    lastTitle = title;
    input.value = title;
    row.classList.toggle('has-title', !!title);
  }

  function beginEdit() {
    editing = true;
    row.classList.add('has-title', 'editing');
    input.focus();
    input.select();
  }

  function finish(commit) {
    if (!editing) return;
    editing = false;
    row.classList.remove('editing');
    var next = input.value.trim();
    var current = readDocumentTitle(editor.rawSource);
    if (commit && next !== current) {
      editor._setSetRuleArgs('document', { title: next ? typstString(next) : null });
    }
    lastTitle = null;
    sync();
    if (editor.viewMode === 'wysiwyg' && editor.hiddenInput) editor.hiddenInput.focus();
  }

  input.addEventListener('focus', function() { editing = true; row.classList.add('editing'); });
  input.addEventListener('blur', function() { finish(true); });
  input.addEventListener('keydown', function(e) {
    if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
    else if (e.key === 'Escape') {
      e.preventDefault();
      input.value = readDocumentTitle(editor.rawSource);
      finish(false);
    }
  });

  // Untitled: the big file name is the place to click to name the document.
  // Titled: the file-name subtitle opens the file switcher.
  fileBtn.addEventListener('click', function(e) {
    if (!row.classList.contains('has-title')) {
      e.preventDefault();
      e.stopPropagation();
      beginEdit();
    }
  }, true);

  function fillMenu() {
    var names = Object.keys(TypstVFS.files || {})
      .filter(function(n) { return /\.typ$/i.test(n) && TypstVFS.files[n].kind === 'text'; })
      .sort();
    menu.innerHTML = '';
    names.forEach(function(n) {
      var b = document.createElement('button');
      b.className = 'menu-item' + (n === TypstVFS.activeFile ? ' active' : '');
      b.setAttribute('role', 'menuitemradio');
      b.setAttribute('aria-checked', n === TypstVFS.activeFile ? 'true' : 'false');
      b.setAttribute('data-switch-file', n);
      var label = document.createElement('span');
      label.className = 'menu-label';
      label.textContent = n;
      b.appendChild(label);
      menu.appendChild(b);
    });
    if (!names.length) {
      menu.innerHTML = '<div class="menu-empty">No .typ files</div>';
    }
  }
  fileBtn.addEventListener('pointerdown', fillMenu);
  fileBtn.addEventListener('keydown', function(e) { if (e.key === 'Enter' || e.key === ' ') fillMenu(); });
  menu.addEventListener('click', function(e) {
    var item = e.target.closest('[data-switch-file]');
    if (!item) return;
    var name = item.getAttribute('data-switch-file');
    if (name !== TypstVFS.activeFile) editor.switchToFile(name);
    lastTitle = null;
    sync();
  });

  sync();
  return { sync: sync };
}
