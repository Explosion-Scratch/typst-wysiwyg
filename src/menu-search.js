// Command palette (⌘K): one box that finds every file in the workspace and
// every command in the menubar, toolbar, status bar and sidebar. Commands run
// the same control the user would have clicked, so behaviour never diverges.
import { TypstVFS } from './vfs.js';
import { icon } from './icons.js';
import { closeFileViewer, isActionAllowed, isFileViewerOpen, isViewerFile, openFileViewer } from './file-viewer.js';

// The control's own icon, else the one on the submenu that holds it.
function iconFor(el) {
  var own = el.querySelector('.ui-icon:not(.submenu-caret):not(.menu-ext):not(.tb-mini-caret)');
  var parent = !own && el.closest('.has-submenu');
  var svg = own || (parent && parent.querySelector(':scope > .ui-icon.mi'));
  return svg ? svg.outerHTML : '';
}

function collectFiles(editor) {
  return Object.keys(TypstVFS.files).sort().map(function(path) {
    var entry = TypstVFS.files[path];
    return {
      label: path,
      group: 'File',
      kbd: '',
      icon: icon(entry.kind === 'image' ? 'image' : /\.typ$/i.test(path) ? 'file' : 'fileCode'),
      run: function() {
        if (isViewerFile(entry)) return openFileViewer(editor, path);
        closeFileViewer();
        if (path !== TypstVFS.activeFile) editor.switchToFile(path);
      },
    };
  });
}

function text(el) {
  return (el && el.textContent || '').replace(/\s+/g, ' ').trim();
}

function groupPath(el) {
  var parts = [];
  var node = el.parentElement;
  while (node && node !== document.body) {
    if (node.hasAttribute && node.hasAttribute('data-group')) parts.unshift(node.getAttribute('data-group'));
    node = node.parentElement;
  }
  return parts.join(' › ');
}

function collectCommands(editor) {
  var cmds = [];
  var seen = {};
  function add(cmd, key) {
    key = key || (cmd.group + '|' + cmd.label);
    if (!cmd.label || seen[key]) return;
    seen[key] = true;
    cmds.push(cmd);
  }

  // The menubar is the canonical home of every command, so it names and
  // groups them; toolbar and status-bar duplicates are skipped by action.
  document.querySelectorAll('.menubar [data-action], .app-chrome [data-action], .status-footer [data-action]').forEach(function(el) {
    var action = el.getAttribute('data-action');
    if (action === 'menu-search') return;
    var label = text(el.querySelector('.menu-label')) || el.getAttribute('data-label') || el.getAttribute('data-tooltip') || el.getAttribute('aria-label') || text(el);
    var small = el.querySelector('.menu-label small');
    if (small) label = label.replace(text(small), '').trim();
    var group = groupPath(el) || 'Toolbar';
    var kbd = text(el.querySelector('.menu-kbd')) || el.getAttribute('data-kbd') || '';
    if (!isActionAllowed(action)) return;
    add({ label: label, group: group, kbd: kbd, icon: iconFor(el), run: function() { editor.executeAction(action); } }, 'action:' + action);
  });

  if (!isFileViewerOpen()) {
    add({ label: 'Table (3 × 3)', group: 'Insert', icon: icon('table'), run: function() { editor.insertTable(3, 3); } });
    [8, 9, 10, 11, 12, 14, 18, 24, 36].forEach(function(n) {
      add({ label: 'Font size ' + n, group: 'Format', icon: icon('textAa'), run: function() { editor.executeAction('set-font-size', n + 'pt'); } });
    });
  }
  document.querySelectorAll('.sidebar-tab[data-side-tab]').forEach(function(tab) {
    add({ label: text(tab.querySelector('.sidebar-tab-label')), group: 'Sidebar', icon: iconFor(tab), run: function() { editor.openSidebarTab(tab.getAttribute('data-side-tab')); } });
  });

  return collectFiles(editor).concat(cmds);
}

function score(cmd, words) {
  var label = cmd.label.toLowerCase();
  var hay = label + ' ' + cmd.group.toLowerCase();
  for (var i = 0; i < words.length; i++) {
    if (hay.indexOf(words[i]) === -1) return -1;
  }
  var q = words.join(' ');
  if (label.indexOf(q) === 0) return 0;
  if (label.indexOf(q) !== -1) return 1;
  return 2;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, function(c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
  });
}

export function initMenuSearch(editor) {
  var modal = document.getElementById('menuSearchModal');
  var input = document.getElementById('menuSearchInput');
  var list = document.getElementById('menuSearchList');
  var trigger = document.getElementById('btnMenuSearch');
  if (!modal || !input || !list) return { open: function() {} };

  var commands = [];
  var results = [];
  var activeIdx = 0;

  function render() {
    var words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    results = commands
      .map(function(c) { return { c: c, s: words.length ? score(c, words) : 0 }; })
      .filter(function(r) { return r.s >= 0; })
      .sort(function(a, b) { return a.s - b.s; })
      .map(function(r) { return r.c; });
    activeIdx = Math.min(activeIdx, Math.max(0, results.length - 1));
    if (results.length === 0) {
      list.innerHTML = '<div class="palette-empty">No matching files or commands</div>';
      return;
    }
    list.innerHTML = results.map(function(c, i) {
      return '<div class="palette-item' + (i === activeIdx ? ' active' : '') + '" role="option" data-idx="' + i + '" aria-selected="' + (i === activeIdx) + '">' +
        (c.icon || icon('command')) +
        '<span class="palette-label">' + escapeHtml(c.label) + '</span>' +
        '<span class="palette-group">' + escapeHtml(c.group) + '</span>' +
        (c.kbd ? '<span class="menu-kbd">' + escapeHtml(c.kbd) + '</span>' : '') +
        '</div>';
    }).join('');
    var activeEl = list.querySelector('.palette-item.active');
    if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
  }

  function open() {
    commands = collectCommands(editor);
    input.value = '';
    activeIdx = 0;
    render();
    modal.classList.add('open');
    requestAnimationFrame(function() { input.focus(); });
  }

  function close() {
    modal.classList.remove('open');
  }

  function run(idx) {
    var cmd = results[idx];
    close();
    if (!cmd) return;
    cmd.run();
    if (editor.viewMode === 'wysiwyg' && !editor._activeInlineCm && !isFileViewerOpen() && !document.querySelector('.modal-backdrop.open')) {
      editor.hiddenInput.focus();
    }
  }

  if (trigger) trigger.addEventListener('click', open);

  document.addEventListener('keydown', function(e) {
    var mod = /Mac|iP/.test(navigator.platform) ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    var cmdK = mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k';
    if (cmdK || (e.altKey && !e.metaKey && !e.ctrlKey && e.code === 'Slash')) {
      e.preventDefault();
      e.stopPropagation();
      if (modal.classList.contains('open')) close();
      else open();
    }
  }, true);

  input.addEventListener('input', function() {
    activeIdx = 0;
    render();
  });

  input.addEventListener('keydown', function(e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!results.length) return;
      activeIdx = (activeIdx + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length;
      render();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(activeIdx);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  });

  list.addEventListener('mousemove', function(e) {
    var item = e.target.closest('.palette-item');
    if (!item) return;
    var idx = Number(item.getAttribute('data-idx'));
    if (idx === activeIdx) return;
    list.querySelector('.palette-item.active')?.classList.remove('active');
    item.classList.add('active');
    activeIdx = idx;
  });

  list.addEventListener('mousedown', function(e) {
    var item = e.target.closest('.palette-item');
    if (!item) return;
    e.preventDefault();
    run(Number(item.getAttribute('data-idx')));
  });

  return { open: open };
}
