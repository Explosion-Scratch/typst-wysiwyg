// "Search menus": one box that finds every command in the header, its menus,
// the paragraph style and text size lists, and the sidebar. Results run the
// same control the user would have clicked, so behaviour never diverges.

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
  function add(cmd) {
    var key = cmd.group + '|' + cmd.label;
    if (!cmd.label || seen[key]) return;
    seen[key] = true;
    cmds.push(cmd);
  }

  document.querySelectorAll('.app-chrome [data-action], .status-footer [data-action]').forEach(function(el) {
    var label = text(el.querySelector('.menu-label')) || el.getAttribute('data-tooltip') || el.getAttribute('aria-label') || text(el);
    var group = groupPath(el) || (el.closest('.mode-switch') ? 'View' : 'Toolbar');
    var kbd = text(el.querySelector('.menu-kbd')) || el.getAttribute('data-kbd') || '';
    var action = el.getAttribute('data-action');
    add({ label: label, group: group, kbd: kbd, run: function() { editor.executeAction(action); } });
  });

  document.querySelectorAll('#blockStyleSelect option').forEach(function(opt) {
    add({ label: opt.textContent.trim(), group: 'Paragraph style', run: function() { editor.executeAction(opt.value); } });
  });
  document.querySelectorAll('#fontSizeSelect option').forEach(function(opt) {
    if (!opt.value) return;
    add({ label: opt.textContent.trim() + ' pt', group: 'Text size', run: function() { editor.executeAction('set-font-size', opt.value); } });
  });

  add({ label: 'Table', group: 'Insert', run: function() { editor.insertTable(3, 3); } });

  document.querySelectorAll('.sidebar-tab[data-side-tab]').forEach(function(tab) {
    add({ label: text(tab.querySelector('.sidebar-tab-label')), group: 'Sidebar', run: function() { editor.openSidebarTab(tab.getAttribute('data-side-tab')); } });
  });
  add({ label: 'Toggle sidebar', group: 'View', kbd: '⌘\\', run: function() { editor.toggleSidebar(); } });
  add({ label: 'New file', group: 'Files', run: function() { editor.promptNewEntryModal('file'); } });
  add({ label: 'New folder', group: 'Files', run: function() { editor.promptNewEntryModal('folder'); } });
  add({ label: 'Upload from computer', group: 'Files', run: function() { document.getElementById('btnSideUploadFile').click(); } });
  add({ label: 'Show all tools', group: 'View', run: function() { document.getElementById('btnToggleTools').click(); } });

  return cmds;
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
  if (!modal || !input || !list) return;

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
      list.innerHTML = '<div class="palette-empty">No matching commands</div>';
      return;
    }
    list.innerHTML = results.map(function(c, i) {
      return '<div class="palette-item' + (i === activeIdx ? ' active' : '') + '" role="option" data-idx="' + i + '" aria-selected="' + (i === activeIdx) + '">' +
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
    if (editor.viewMode === 'wysiwyg' && !editor._activeInlineCm && !document.querySelector('.modal-backdrop.open')) {
      editor.hiddenInput.focus();
    }
  }

  if (trigger) trigger.addEventListener('click', open);

  document.addEventListener('keydown', function(e) {
    if (e.altKey && !e.metaKey && !e.ctrlKey && e.code === 'Slash') {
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
}
