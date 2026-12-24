// The home page: every project as its first page, and a blank page to start on.
import logo from './logo.svg?raw';
import { EditorConfig, escapeHtml, showToast } from '../config.js';
import { attachGlass } from '../glass.js';
import { icon } from '../icons.js';
import { formatRelativeSaveTime } from '../save-status.js';
import sampleSource from './sample.typ?raw';
import { STORAGE_CHARS } from './projects.js';
import { exportAll, exportProject, fileName, importFiles, isClutter } from './transfer.js';

function download(bytes, name) {
  var url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
  var a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(function() { URL.revokeObjectURL(url); }, EditorConfig.overlays.urlRevokeDelayMs);
}

function menuItem(action, iconName, label) {
  return '<button class="menu-item" data-do="' + action + '">' + icon(iconName, 'mi') + '<span class="menu-label">' + label + '</span></button>';
}

function starter(name) {
  return '#set document(title: ' + JSON.stringify(name) + ')\n#set page(paper: "a4", margin: 1in)\n#set text(font: "Libertinus Serif", size: 11pt)\n\n= ' +
    name.replace(/[\\#$*_`<>@\[\]~/]/g, '\\$&') + '\n\n';
}

// Everything in a drop. A folder is only a name here until it is walked, and
// all of them have to be asked for before the first wait.
async function droppedFiles(transfer) {
  var entries = Array.from(transfer.items).map(function(item) { return item.webkitGetAsEntry && item.webkitGetAsEntry(); }).filter(Boolean);
  if (!entries.length) return Array.from(transfer.files);
  var out = [];
  var walk = async function(entry, path) {
    if (entry.isFile) {
      out.push({ path: path, file: await new Promise(function(resolve, reject) { entry.file(resolve, reject); }) });
      return;
    }
    var reader = entry.createReader();
    // It answers in batches.
    for (;;) {
      var batch = await new Promise(function(resolve, reject) { reader.readEntries(resolve, reject); });
      if (!batch.length) return;
      for (var inner of batch) if (!isClutter(inner.name)) await walk(inner, path + '/' + inner.name);
    }
  };
  for (var entry of entries) await walk(entry, entry.name);
  return out;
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
        '<button class="home-btn" popovertarget="home-import">' + icon('upload') + 'Import</button>' +
        '<button class="home-btn" data-do="export-all">' + icon('download') + 'Export all</button>' +
        '<button class="home-btn home-info" popovertarget="home-about" aria-label="How it works">' + icon('info') + '</button>' +
      '</div>' +
    '</header>' +
    '<div class="sheet-menu" id="home-import" popover>' +
      menuItem('import-folder', 'folderOpen', 'Folder…') + menuItem('import-files', 'file', 'Typst document or ZIP…') +
    '</div>' +
    '<div class="sheet-menu home-about" id="home-about" popover>' +
      '<p><b>New project</b> Type a title anywhere on this page, then press Enter.</p>' +
      '<p><b>Open files</b> Drop a folder, a Typst document or a ZIP on this page, or use Import.</p>' +
      '<p><b>Storage</b> Projects are kept only in this browser. Export them to keep a copy. <span class="home-space"></span></p>' +
    '</div>' +
    '<ul class="sheets"><li class="sheet sheet-new"><form class="sheet-page is-blank">' +
      '<label class="sheet-start">' +
        '<textarea class="sheet-input" aria-label="Title of the new project" rows="1" maxlength="120" placeholder="Type a title" autocomplete="off" spellcheck="false" enterkeyhint="go"></textarea></label>' +
      '<div class="sheet-caption"><span class="sheet-name">New project</span><button class="sheet-create">Create <kbd aria-hidden="true">↵</kbd></button></div>' +
    '</form></li></ul>' +
    '<footer class="home-foot">Saved only in this browser</footer>' +
    '<input type="file" class="home-file" multiple hidden />' +
    '<input type="file" class="home-folder" webkitdirectory hidden />' +
    '<div class="home-drop" aria-hidden="true"><span>' + icon('upload') + 'Drop a folder, Typst document or ZIP to open it</span></div>' +
    '<dialog class="home-dialog" aria-labelledby="homeDialogTitle"><form method="dialog">' +
      '<h2 id="homeDialogTitle"></h2><p></p><input class="modal-input" aria-labelledby="homeDialogTitle" maxlength="120" autocomplete="off" spellcheck="false" />' +
      '<div class="modal-actions"><button class="side-btn" type="button" data-cancel>Cancel</button><button class="side-btn modal-primary-btn" value="ok"></button></div>' +
    '</form></dialog>';
  document.body.append(home);

  var list = home.querySelector('.sheets');
  var newSheet = list.querySelector('.sheet-new');
  var title = newSheet.querySelector('textarea');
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
    return '<li class="sheet" data-id="' + project.id + '">' +
      '<a class="sheet-link" href="#' + project.id + '">' +
        '<span class="sheet-page">' + (thumb ? '<img src="' + escapeHtml(thumb) + '" alt="" draggable="false" />' : '<span class="sheet-title" aria-hidden="true">' + name + '</span>') +
          '<span class="sheet-caption"><span class="sheet-name">' + name + '</span>' +
          '<span class="sheet-time">Edited ' + formatRelativeSaveTime(project.updatedAt) + '</span></span></span>' +
      '</a>' +
      '<button class="sheet-more" popovertarget="' + menu + '" aria-label="Options for ' + name + '">' + icon('more') + '</button>' +
      '<div class="sheet-menu" id="' + menu + '" popover>' +
        menuItem('rename', 'rename', 'Rename…') + menuItem('duplicate', 'files', 'Duplicate') + menuItem('export', 'zip', 'Download ZIP') +
        '<div class="menu-divider"></div>' + menuItem('delete', 'close', 'Delete…') +
      '</div></li>';
  }

  function draw() {
    var projects = store.list();
    // The new sheet stays, with what has been typed on it.
    while (newSheet.nextSibling) newSheet.nextSibling.remove();
    newSheet.insertAdjacentHTML('afterend',
      (projects.length ? projects.map(sheet).join('')
        : '<li class="sheets-empty"><p>Type a title to start, or look around the sample first.</p><button class="home-btn" data-do="sample">Open the sample</button></li>'));
    attachGlass(list);
    home.querySelector('[data-do="export-all"]').disabled = !projects.length;
    var used = store.usedChars();
    var percent = Math.round(100 * used / STORAGE_CHARS);
    home.querySelector('.home-space').textContent = (used && percent < 1 ? 'Less than 1' : Math.min(100, percent)) + '% of the space is used.';
  }

  async function add(files) {
    if (!files.length) return;
    try {
      var added = await importFiles(store, files);
      if (added.length === 1) {
        location.hash = added[0].id;
        return;
      }
      showToast('Imported ' + added.length + ' projects');
    } catch (err) {
      console.warn('Import failed:', err);
      showToast('Could not import: ' + (err.message || err));
    }
    draw();
  }

  var actions = {
    sample: function() {
      location.hash = store.create('Sample', [{ path: EditorConfig.files.defaultMain, data: sampleSource }], { active: EditorConfig.files.defaultMain }).id;
    },
    'import-files': function() { home.querySelector('.home-file').click(); },
    'import-folder': function() { home.querySelector('.home-folder').click(); },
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

  function create() {
    try {
      var name = store.freeName(title.value.replace(/\s+/g, ' '));
      location.hash = store.create(name, [{ path: EditorConfig.files.defaultMain, data: starter(name) }], { active: EditorConfig.files.defaultMain }).id;
    } catch (err) {
      console.warn(err);
      showToast(err.message || String(err));
    }
  }
  newSheet.querySelector('form').addEventListener('submit', function(e) {
    e.preventDefault();
    create();
  });
  title.addEventListener('keydown', function(e) {
    if (e.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) create();
    } else if (e.key === 'Escape') {
      title.value = '';
      title.blur();
    }
  });
  // Typing anywhere on the page writes the title: the key goes to whatever has
  // the focus once this is done.
  window.addEventListener('keydown', function(e) {
    var isLetter = (e.key.length === 1 && e.key !== ' ') || e.key === 'Dead' || e.key === 'Process';
    if (!isLetter || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
    if (e.target.closest?.('input, textarea') || home.querySelector('dialog[open], :popover-open')) return;
    title.focus();
  });

  // The menu opens below its button; the top layer is placed by hand.
  home.addEventListener('toggle', function(e) {
    if (e.newState !== 'open' || !e.target.matches('.sheet-menu')) return;
    var at = home.querySelector('[popovertarget="' + e.target.id + '"]').getBoundingClientRect();
    e.target.style.left = Math.max(8, Math.min(innerWidth - e.target.offsetWidth - 8, at.right - e.target.offsetWidth)) + 'px';
    e.target.style.top = Math.max(8, Math.min(innerHeight - e.target.offsetHeight - 8, at.bottom + 6)) + 'px';
    e.target.setAttribute('data-placed', '');
  }, true);
  home.addEventListener('scroll', function() { home.querySelector('.sheet-menu:popover-open')?.hidePopover(); }, { passive: true });

  home.querySelectorAll('.home-file, .home-folder').forEach(function(picker) {
    picker.addEventListener('change', function() {
      var files = Array.from(picker.files);
      picker.value = '';
      add(files);
    });
  });
  window.addEventListener('dragover', function(e) {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    home.classList.add('is-dropping');
  });
  window.addEventListener('dragleave', function(e) { if (!e.relatedTarget) home.classList.remove('is-dropping'); });
  window.addEventListener('drop', async function(e) {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    home.classList.remove('is-dropping');
    try {
      add(await droppedFiles(e.dataTransfer));
    } catch (err) {
      console.warn('Could not read what was dropped:', err);
      showToast('Could not read what was dropped');
    }
  });
  // Projects changed in another tab.
  window.addEventListener('storage', function() { if (!home.querySelector('dialog[open], :popover-open')) draw(); });
  draw();
  attachGlass(home);
}
