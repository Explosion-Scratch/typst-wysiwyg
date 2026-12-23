// The home page: every project as its first page, and a blank page to start on.
import logo from './logo.svg?raw';
import { EditorConfig, EditorDefaults, escapeHtml, showToast } from '../config.js';
import { icon } from '../icons.js';
import { formatRelativeSaveTime } from '../save-status.js';
import { STORAGE_CHARS } from './projects.js';
import { exportAll, exportProject, fileName, importFiles } from './transfer.js';

function download(bytes, name) {
  var url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
  var a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(function() { URL.revokeObjectURL(url); }, EditorConfig.overlays.urlRevokeDelayMs);
}

function starter(name) {
  return '#set document(title: ' + JSON.stringify(name) + ')\n#set page(paper: "a4", margin: 1in)\n#set text(font: "Libertinus Serif", size: 11pt)\n\n= ' +
    name.replace(/[\\#$*_`<>@\[\]~/]/g, '\\$&') + '\n\n';
}

export function showHome(store) {
  document.title = 'Typst Playground';
  document.body.classList.add('at-home');
  var home = document.createElement('main');
  home.className = 'home';
  home.innerHTML =
    '<header class="home-head">' +
      '<h1 class="home-brand">' + logo + '<span>Typst Playground</span></h1>' +
      '<div class="home-actions">' +
        '<button class="home-btn" data-do="import">' + icon('upload') + 'Import</button>' +
        '<button class="home-btn" data-do="export-all">' + icon('download') + 'Export all</button>' +
      '</div>' +
    '</header>' +
    '<ul class="sheets"></ul>' +
    '<footer class="home-foot"><span class="home-space"></span></footer>' +
    '<input type="file" class="home-file" multiple hidden />' +
    '<dialog class="home-dialog" aria-labelledby="homeDialogTitle"><form method="dialog">' +
      '<h2 id="homeDialogTitle"></h2><p></p><input class="modal-input" aria-labelledby="homeDialogTitle" maxlength="120" autocomplete="off" spellcheck="false" />' +
      '<div class="modal-actions"><button class="side-btn" type="button" data-cancel>Cancel</button><button class="side-btn modal-primary-btn" value="ok"></button></div>' +
    '</form></dialog>';
  document.body.append(home);

  var list = home.querySelector('.sheets');
  var picker = home.querySelector('.home-file');
  var dialog = home.querySelector('dialog');

  // Resolves to the text typed, true for a plain question, or null.
  function ask(options) {
    var input = dialog.querySelector('input');
    var isText = options.value !== undefined;
    dialog.querySelector('h2').textContent = options.title;
    dialog.querySelector('p').textContent = options.text || '';
    dialog.querySelector('p').hidden = !options.text;
    dialog.querySelector('[value="ok"]').textContent = options.action;
    dialog.querySelector('[value="ok"]').classList.toggle('danger', Boolean(options.danger));
    input.hidden = !isText;
    input.value = options.value || '';
    input.placeholder = options.placeholder || '';
    dialog.returnValue = '';
    dialog.showModal();
    if (isText) input.select();
    return new Promise(function(resolve) {
      dialog.onclose = function() {
        resolve(dialog.returnValue !== 'ok' ? null : isText ? input.value.trim() : true);
      };
    });
  }
  dialog.querySelector('[data-cancel]').addEventListener('click', function() { dialog.close(); });

  function sheet(project) {
    var name = escapeHtml(project.name);
    var thumb = store.thumb(project.id);
    var menu = 'sheet-menu-' + project.id;
    var item = function(action, iconName, label) {
      return '<button class="menu-item" data-do="' + action + '">' + icon(iconName, 'mi') + '<span class="menu-label">' + label + '</span></button>';
    };
    return '<li class="sheet" data-id="' + project.id + '">' +
      '<a class="sheet-link" href="#' + project.id + '">' +
        '<span class="sheet-page">' + (thumb ? '<img src="' + escapeHtml(thumb) + '" alt="" />' : '<span class="sheet-title" aria-hidden="true">' + name + '</span>') + '</span>' +
        '<span class="sheet-name">' + name + '</span>' +
      '</a>' +
      '<span class="sheet-time">Edited ' + formatRelativeSaveTime(project.updatedAt) + '</span>' +
      '<button class="sheet-more" popovertarget="' + menu + '" aria-label="Options for ' + name + '">' + icon('more') + '</button>' +
      '<div class="sheet-menu" id="' + menu + '" popover>' +
        item('rename', 'rename', 'Rename…') + item('duplicate', 'files', 'Duplicate') + item('export', 'zip', 'Download ZIP') +
        '<div class="menu-divider"></div>' + item('delete', 'close', 'Delete…') +
      '</div></li>';
  }

  function draw() {
    var projects = store.list();
    list.innerHTML =
      '<li class="sheet"><button class="sheet-link" data-do="new"><span class="sheet-page is-blank"><span class="sheet-caret"></span></span><span class="sheet-name">New project</span></button></li>' +
      (projects.length ? projects.map(sheet).join('')
        : '<li class="sheets-empty"><p>Start on the blank page, or see what a finished document looks like. You can also drop a ZIP or .typ files here.</p><button class="home-btn" data-do="sample">Open the sample</button></li>');
    home.querySelector('[data-do="export-all"]').disabled = !projects.length;
    var used = store.usedChars();
    var percent = Math.round(100 * used / STORAGE_CHARS);
    home.querySelector('.home-space').textContent = 'Projects are stored only in this browser, using ' +
      (used && percent < 1 ? 'less than 1' : Math.min(100, percent)) + '% of the space it allows. Export them to keep a copy.';
  }

  async function add(files) {
    if (!files.length) return;
    try {
      var added = await importFiles(store, files);
      showToast(added.length === 1 ? 'Imported ' + added[0].name : 'Imported ' + added.length + ' projects');
    } catch (err) {
      console.warn('Import failed:', err);
      showToast('Could not import: ' + (err.message || err));
    }
    draw();
  }

  var actions = {
    new: async function() {
      var name = await ask({ title: 'New project', value: '', placeholder: 'Untitled', action: 'Create' });
      if (name === null) return;
      name = store.freeName(name);
      location.hash = store.create(name, [{ path: EditorConfig.files.defaultMain, data: starter(name) }], { active: EditorConfig.files.defaultMain }).id;
    },
    sample: function() {
      location.hash = store.create('Sample', [{ path: EditorConfig.files.defaultMain, data: EditorDefaults.initialSource }], { active: EditorConfig.files.defaultMain }).id;
    },
    import: function() { picker.click(); },
    'export-all': async function() {
      download(await exportAll(store), 'typst-playground-' + new Date().toLocaleDateString('sv') + '.zip');
    },
    rename: async function(project) {
      var name = await ask({ title: 'Rename project', value: project.name, action: 'Rename' });
      if (!name || name === project.name) return;
      store.update(project.id, { name: store.freeName(name) });
      draw();
    },
    duplicate: function(project) {
      store.duplicate(project.id);
      draw();
    },
    export: async function(project) {
      download(await exportProject(store, project.id), fileName(project.name) + '.zip');
    },
    delete: async function(project) {
      var sure = await ask({ title: 'Delete “' + project.name + '”?', text: 'Its files and version history are removed from this browser. This cannot be undone.', action: 'Delete', danger: true });
      if (!sure) return;
      store.remove(project.id);
      draw();
    },
  };

  home.addEventListener('click', async function(e) {
    var button = e.target.closest('[data-do]');
    if (!button) return;
    var owner = button.closest('[data-id]');
    button.closest('[popover]')?.hidePopover();
    try {
      await actions[button.getAttribute('data-do')](owner && store.get(owner.getAttribute('data-id')));
    } catch (err) {
      console.warn(err);
      showToast(err.message || String(err));
    }
  });

  // The menu opens below its button; the top layer is placed by hand.
  home.addEventListener('toggle', function(e) {
    if (e.newState !== 'open' || !e.target.matches('.sheet-menu')) return;
    var at = e.target.previousElementSibling.getBoundingClientRect();
    e.target.style.left = Math.max(8, Math.min(innerWidth - e.target.offsetWidth - 8, at.right - e.target.offsetWidth)) + 'px';
    e.target.style.top = Math.max(8, Math.min(innerHeight - e.target.offsetHeight - 8, at.bottom + 4)) + 'px';
  }, true);
  home.addEventListener('scroll', function() { home.querySelector('.sheet-menu:popover-open')?.hidePopover(); }, { passive: true });

  picker.addEventListener('change', function() {
    var files = Array.from(picker.files);
    picker.value = '';
    add(files);
  });
  window.addEventListener('dragover', function(e) {
    e.preventDefault();
    home.classList.add('is-dropping');
  });
  window.addEventListener('dragleave', function(e) { if (!e.relatedTarget) home.classList.remove('is-dropping'); });
  window.addEventListener('drop', function(e) {
    e.preventDefault();
    home.classList.remove('is-dropping');
    add(Array.from(e.dataTransfer.files));
  });
  // Projects changed in another tab.
  window.addEventListener('storage', function() { if (!home.querySelector('dialog[open], :popover-open')) draw(); });
  draw();
}
