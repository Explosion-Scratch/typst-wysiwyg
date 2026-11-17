// *************************************************************************/
// Extracted from new.html lines 6936-7198.

import { EditorConfig, EditorDefaults, showToast } from './config.js';
import { TypstCompletionEngine } from './completion.js';
import { TypstUniverseRegistry } from './universe.js';
import { TypstVFS } from './vfs.js';
import { TypstWYSIWYGEditor } from './editor.js';
import { TypstWasmBridge } from './wasm-bridge.js';
import './editor-input.js';
import './editor-sidebar.js';
import './styles.css';

/*************************************************************************
 * 13. BOOTSTRAP & UI CHROME WIRING
 *************************************************************************/
var editor = new TypstWYSIWYGEditor({
  workspaceEl: document.getElementById('workspace'),
  scaleStageEl: document.getElementById('pageScaleStage'),
  pageEl: document.getElementById('typstPage'),
  contentEl: document.getElementById('pageContent'),
  selectionLayerEl: document.getElementById('selectionLayer'),
  caretLayerEl: document.getElementById('caretLayer'),
  hiddenInput: document.getElementById('hiddenInput')
});

editor.bindEditorEvents();
editor.render();
editor.updateResponsiveScale();

// Initialize Real Typst.ts WASM Compiler, Dynamic LSP Introspection & Universe Registry
TypstCompletionEngine.onAsyncUpdate = function() {
  editor.updateLspPopup();
};
TypstWasmBridge.onUpdateCallback = function() {
  editor.render(true);
};
TypstWasmBridge.init(function() {
  TypstCompletionEngine.bootstrapFromWasm();
  editor.render(false);
});
TypstUniverseRegistry.fetchRegistry(function() {
  editor.renderUniversePackageList();
});

window.addEventListener('resize', function() {
  editor.updateResponsiveScale();
});

// Clicking compiler badge opens Diagnostics tab in Debug Inspector
document.getElementById('compilerBadge').addEventListener('click', function() {
  var dbg = document.getElementById('debugDrawer');
  dbg.classList.add('open');
  var tabs = document.querySelectorAll('.debug-tab');
  var panes = document.querySelectorAll('.debug-pane');
  for (var i = 0; i < tabs.length; i++) {
    tabs[i].classList.toggle('active', tabs[i].getAttribute('data-debug-tab') === 'diagnostics');
  }
  for (var j = 0; j < panes.length; j++) {
    panes[j].classList.toggle('active', panes[j].id === 'dbgPane-diagnostics');
  }
  editor.updateResponsiveScale();
  editor.updateDebugInspector();
});

// Topbar Menu Dropdown Accelerators (With 240ms Hover-Intent Grace Timer for Submenus)
var topMenuWraps = document.querySelectorAll('.menu-wrap[data-top-menu]');
var menuCloseTimer = null;

function openMenuById(targetId) {
  clearTimeout(menuCloseTimer);
  var allMenus = document.querySelectorAll('.dropdown-menu');
  for (var i = 0; i < allMenus.length; i++) {
    allMenus[i].classList.toggle('open', allMenus[i].id === targetId);
  }
}
for (var mw = 0; mw < topMenuWraps.length; mw++) {
  (function(wrapEl) {
    var btn = wrapEl.querySelector('[data-menu-toggle]');
    if (!btn) return;
    var menuId = btn.getAttribute('data-menu-toggle');
    wrapEl.addEventListener('mouseenter', function() {
      clearTimeout(menuCloseTimer);
      openMenuById(menuId);
    });
    wrapEl.addEventListener('mouseleave', function(e) {
      var toEl = e.relatedTarget;
      if (toEl && toEl.closest && toEl.closest('.menu-wrap[data-top-menu]')) {
        return;
      }
      clearTimeout(menuCloseTimer);
      menuCloseTimer = setTimeout(function() {
        var menuEl = document.getElementById(menuId);
        if (menuEl) menuEl.classList.remove('open');
      }, 240);
    });
  })(topMenuWraps[mw]);
}

// Submenu hover-intent tolerance so moving diagonally into a submenu keeps it open
var submenuItems = document.querySelectorAll('.menu-item.has-submenu');
for (var sm = 0; sm < submenuItems.length; sm++) {
  (function(subEl) {
    var subTimer = null;
    subEl.addEventListener('mouseenter', function() {
      clearTimeout(subTimer);
      var siblings = subEl.parentElement ? subEl.parentElement.querySelectorAll('.menu-item.has-submenu') : [];
      for (var s = 0; s < siblings.length; s++) {
        if (siblings[s] !== subEl) siblings[s].classList.remove('submenu-open');
      }
      subEl.classList.add('submenu-open');
    });
    subEl.addEventListener('mouseleave', function() {
      clearTimeout(subTimer);
      subTimer = setTimeout(function() {
        subEl.classList.remove('submenu-open');
      }, 240);
    });
  })(submenuItems[sm]);
}

document.addEventListener('click', function(e) {
  var subTrigger = e.target.closest ? e.target.closest('.has-submenu') : null;
  if (subTrigger && !e.target.closest('[data-action]')) {
    e.stopPropagation();
    return;
  }
  var menuBtn = e.target.closest ? e.target.closest('[data-menu-toggle]') : null;
  var allMenus = document.querySelectorAll('.dropdown-menu');
  if (menuBtn) {
    var targetId = menuBtn.getAttribute('data-menu-toggle');
    for (var i = 0; i < allMenus.length; i++) {
      if (allMenus[i].id === targetId) allMenus[i].classList.toggle('open');
      else allMenus[i].classList.remove('open');
    }
    return;
  }
  for (var j = 0; j < allMenus.length; j++) {
    allMenus[j].classList.remove('open');
  }
});
// Toolbar & Menu Action Buttons
document.addEventListener('click', function(e) {
  var actBtn = e.target.closest ? e.target.closest('[data-action]') : null;
  if (actBtn) {
    var act = actBtn.getAttribute('data-action');
    editor.executeAction(act);
    editor.hiddenInput.focus();
  }
});

// Sidebar Toggle & Tab Switching
document.getElementById('btnToggleSidebar').addEventListener('click', function() {
  editor.toggleSidebar();
});

document.querySelector('.sidebar-tabs').addEventListener('click', function(e) {
  var tabBtn = e.target.closest ? e.target.closest('[data-side-tab]') : null;
  if (!tabBtn) return;
  var tabName = tabBtn.getAttribute('data-side-tab');
  var tabs = document.querySelectorAll('.sidebar-tab');
  var panes = document.querySelectorAll('.sidebar-pane');
  for (var i = 0; i < tabs.length; i++) {
    tabs[i].classList.toggle('active', tabs[i] === tabBtn);
  }
  for (var j = 0; j < panes.length; j++) {
    panes[j].classList.toggle('active', panes[j].id === 'sidePane-' + tabName);
  }
  editor.updateSidebarPanes();
});

// Sidebar Page Thumbnail Click -> Jump cursor to the first element on that page & scroll to it
document.getElementById('sidePane-thumbs').addEventListener('click', function(e) {
  var card = e.target.closest ? e.target.closest('[data-thumb-page]') : null;
  if (!card) return;
  var pageIdx = parseInt(card.getAttribute('data-thumb-page'), 10);
  var targetOffset = 0;
  if (editor.pageStartOffsets && editor.pageStartOffsets[pageIdx] !== undefined) {
    targetOffset = editor.pageStartOffsets[pageIdx];
  } else if (pageIdx > 0) {
    var re = /#pagebreak\(\s*\)/g;
    var m;
    var count = 0;
    while ((m = re.exec(editor.rawSource)) !== null) {
      count++;
      if (count === pageIdx) {
        targetOffset = m.index + m[0].length;
        break;
      }
    }
  }
  editor.cursors = [{ anchor: targetOffset, head: targetOffset, preferredX: null }];
  editor.render(true);
  var vPos = editor.cursorEngine.sourceToVisualPosition(targetOffset);
  editor.workspaceEl.scrollTo({ top: Math.max(0, vPos.y * (editor.cursorEngine.scale || 1) - 60), behavior: 'smooth' });
  editor.hiddenInput.focus();
});

// Sidebar Outline Jump
document.getElementById('sidePane-outline').addEventListener('click', function(e) {
  var item = e.target.closest ? e.target.closest('[data-outline-offset]') : null;
  if (item) {
    var off = parseInt(item.getAttribute('data-outline-offset'), 10);
    editor.cursors = [{ anchor: off, head: off, preferredX: null }];
    editor.render(true);
    var vPos = editor.cursorEngine.sourceToVisualPosition(off);
    editor.workspaceEl.scrollTo({ top: Math.max(0, vPos.y - 80), behavior: 'smooth' });
    editor.hiddenInput.focus();
  }
});

// Workspace File Tree Switch & Download
document.getElementById('fileTreeList').addEventListener('click', function(e) {
  var dlBtn = e.target.closest ? e.target.closest('[data-vfs-download]') : null;
  if (dlBtn) {
    e.stopPropagation();
    var dlName = dlBtn.getAttribute('data-vfs-download');
    var entry = TypstVFS.getFile(dlName);
    if (entry) {
      editor.downloadBlob(new Blob([entry.content], { type: 'text/plain;charset=utf-8' }), entry.name);
    }
    return;
  }
  var row = e.target.closest ? e.target.closest('[data-vfs-file]') : null;
  if (row) {
    var fname = row.getAttribute('data-vfs-file');
    var fObj = TypstVFS.getFile(fname);
    if (fObj && fObj.kind === 'text') {
      editor.syncToVFS();
      TypstVFS.activeFile = fname;
      document.getElementById('activeFileNameLabel').textContent = '/ ' + fname;
      editor.rawSource = fObj.content;
      editor.cursors = [{ anchor: 0, head: 0, preferredX: null }];
      editor.render();
    } else if (fObj && fObj.kind === 'image') {
      editor.insertTextAtCursors('#image("' + fname + '", width: ' + EditorConfig.files.defaultImageWidth + ')');
    }
  }
});

document.getElementById('btnSideOpenFolder').addEventListener('click', function() {
  editor.executeAction('open-folder');
});

document.getElementById('btnSideUploadFile').addEventListener('click', function() {
  var up = document.getElementById('fileUploadInput');
  up.onchange = async function() {
    for (var i = 0; i < up.files.length; i++) {
      var f = up.files[i];
      var kind = TypstVFS.detectFileKind(f, f.type);
      if (kind === 'image') {
        var buf = await f.arrayBuffer();
        var dUrl = await new Promise(function(res) {
          var r = new FileReader();
          r.onload = function() { res(r.result); };
          r.readAsDataURL(f);
        });
        TypstVFS.putFile(f.name, dUrl, 'image', null, f.type, new Uint8Array(buf));
      } else {
        var t = await f.text();
        TypstVFS.putFile(f.name, t, 'text', null, f.type);
      }
    }
    editor.render();
    editor.updateSidebarPanes();
    showToast('Uploaded file(s) to workspace');
  };
  up.click();
});

document.getElementById('btnSideNewFile').addEventListener('click', function() {
  var n = EditorConfig.files.defaultNewSectionPrefix + Object.keys(TypstVFS.files).length + EditorConfig.files.defaultNewSectionExt;
  TypstVFS.putFile(n, EditorDefaults.snippets.newSectionContent, 'text');
  TypstVFS.activeFile = n;
  document.getElementById('activeFileNameLabel').textContent = '/ ' + n;
  editor.rawSource = TypstVFS.getFile(n).content;
  editor.cursors = [{ anchor: 0, head: 0, preferredX: null }];
  editor.render();
});

// Typst Universe Live Search & Sync
document.getElementById('pkgSearchInput').addEventListener('input', function() {
  editor.renderUniversePackageList();
});

document.getElementById('btnRefreshUniverse').addEventListener('click', function() {
  TypstUniverseRegistry.fetchRegistry(function() {
    editor.renderUniversePackageList();
  });
});

document.getElementById('pkgInstalledList').addEventListener('click', function(e) {
  var row = e.target.closest ? e.target.closest('[data-pkg-insert]') : null;
  if (row) {
    var spec = row.getAttribute('data-pkg-insert');
    editor.pushUndo();
    editor.rawSource = '#import "' + spec + '": *\n' + editor.rawSource;
    editor.render();
    showToast('Inserted #import "' + spec + '": *');
  }
});

// Image Paste Modal Buttons
document.getElementById('btnCancelImagePaste').addEventListener('click', function() {
  editor.pendingImageDataUrl = null;
  document.getElementById('imagePasteModal').classList.remove('open');
});
document.getElementById('btnConfirmImagePaste').addEventListener('click', function() {
  editor.confirmImagePasteUpload();
});
document.getElementById('imagePasteNameInput').addEventListener('keydown', function(e) {
  if (e.key === 'Enter') {
    e.preventDefault();
    editor.confirmImagePasteUpload();
  } else if (e.key === 'Escape') {
    document.getElementById('imagePasteModal').classList.remove('open');
  }
});

// Debug Drawer Close & Tabs
document.getElementById('btnCloseDebug').addEventListener('click', function() {
  document.getElementById('debugDrawer').classList.remove('open');
  editor.updateResponsiveScale();
});
document.querySelector('.debug-tabs').addEventListener('click', function(e) {
  var btn = e.target.closest ? e.target.closest('[data-debug-tab]') : null;
  if (!btn) return;
  var t = btn.getAttribute('data-debug-tab');
  var tabs = document.querySelectorAll('.debug-tab');
  var panes = document.querySelectorAll('.debug-pane');
  for (var i = 0; i < tabs.length; i++) tabs[i].classList.toggle('active', tabs[i] === btn);
  for (var j = 0; j < panes.length; j++) panes[j].classList.toggle('active', panes[j].id === 'dbgPane-' + t);
});

window.TypstSDK = {
  config: EditorConfig,
  defaults: EditorDefaults,
  editor: editor,
  wasm: TypstWasmBridge,
  vfs: TypstVFS,
  universe: TypstUniverseRegistry,
  completion: TypstCompletionEngine
};

export { editor };
