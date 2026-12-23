// Header document title. The title is the document's own
// `#set document(title: ...)`; editing it rewrites that rule. The file name
// sits beside it as a subtitle and opens a switcher for the project's .typ
// files. With no title yet, the file name takes the title's place until it
// is clicked.
import { topLevelStatements } from './preamble.js';
import { parentFile } from './doc-context.js';
import { TypstVFS } from './vfs.js';
import { icon } from './icons.js';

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
  var chevron = document.getElementById('docFileChevron');
  if (!row || !input || !fileBtn || !menu || !chevron) return { sync: function() {} };

  var editing = false;
  var lastTitle = null;

  var parentBtn = document.getElementById('docParentFile');
  parentBtn.addEventListener('click', function() {
    editor.openIncludeTarget('/' + parentBtn.getAttribute('data-file'));
  });

  function sync() {
    // A file that is included somewhere is shown as part of that file.
    var parent = parentFile(editor.rawSource);
    parentBtn.hidden = !parent;
    if (parent && parentBtn.getAttribute('data-file') !== parent) {
      parentBtn.setAttribute('data-file', parent);
      parentBtn.innerHTML = '<span></span>' + icon('caretRight', 'mi');
      parentBtn.firstChild.textContent = parent.split('/').pop();
    }
    var title = readDocumentTitle(editor.rawSource);
    var file = TypstVFS.activeFile || fileBtn.textContent;
    document.title = (title || file) + ' · Typst';
    if (editing || title === lastTitle) return;
    lastTitle = title;
    input.value = title;
    row.classList.toggle('has-title', !!title);
    fileBtn.setAttribute('data-tooltip', title ? 'Switch file' : 'Name document');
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
      var rule = topLevelStatements(editor.rawSource).find(function(st) { return /^#set\s+document\s*\(/.test(st.text); });
      editor._setSetRuleArgs('document', { title: next ? typstString(next) : null }, rule || null);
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
  // The chevron beside it switches files.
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
    // Only the local server knows the real path on disk.
    if (TypstVFS.localMode && !TypstVFS.inBrowser && TypstVFS.rootPath) appendFolderRow();
  }

  function appendFolderRow() {
    var folder = [TypstVFS.rootPath].concat(TypstVFS.activeFile.split('/').slice(0, -1)).join('/');
    var divider = document.createElement('div');
    divider.className = 'menu-divider';
    var b = document.createElement('button');
    b.className = 'menu-item menu-folder';
    b.setAttribute('role', 'menuitem');
    b.setAttribute('data-reveal-folder', '');
    b.title = 'Reveal in Finder\n' + folder;
    b.innerHTML = icon('folderOpen', 'mi') + '<span class="menu-label"><bdi></bdi></span>';
    b.querySelector('bdi').textContent = folder.replace(/^\/(Users|home)\/[^/]+/, '~');
    menu.append(divider, b);
  }
  fileBtn.addEventListener('pointerdown', fillMenu);
  chevron.addEventListener('pointerdown', fillMenu);
  [fileBtn, chevron].forEach(function(btn) {
    btn.addEventListener('keydown', function(e) { if (e.key === 'Enter' || e.key === ' ') fillMenu(); });
  });
  menu.addEventListener('click', function(e) {
    if (e.target.closest('[data-reveal-folder]')) {
      TypstVFS.localApi.revealFile(TypstVFS.activeFile).catch(function(err) {
        console.warn('Could not reveal folder:', err);
        editor.setSaveStatus('Could not open folder', 'error');
      });
      return;
    }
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
