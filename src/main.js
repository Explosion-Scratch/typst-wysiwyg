import { EditorConfig, EditorDefaults, showToast } from './config.js';
import { TypstCompletionEngine } from './completion.js';
import { TypstUniverseRegistry } from './universe.js';
import { TypstVFS } from './vfs.js';
import { TypstWYSIWYGEditor } from './editor.js';
import { TypstWasmBridge } from './wasm-bridge.js';
import './editor-input.js';
import './editor-sidebar.js';
import { initModeSwitch, initSidebarTabs } from './mode-switch.js';
import { mirrorSession, restoreSession } from './session-store.js';
import { LocalWorkspaceAPI } from './local-api.js';
import { DraftWorkspaceAPI } from './draft-api.js';
import { initReadOnly } from './read-only.js';
import { WorkspaceSync } from './workspace-sync.js';
import { TypstPackageCache } from './package-cache.js';
import { initSidebarMenus } from './sidebar-menu.js';
import { openFileViewer, isViewerFile, closeFileViewer, isFileViewerOpen } from './file-viewer.js';
import { initTooltips } from './tooltips.js';
import { hydrateIcons } from './icons.js';
import { initMenuSearch } from './menu-search.js';
import { initHeaderLayout } from './header-layout.js';
import { resetParagraphLayout } from './paragraph-layout.js';
import { forgetMetrics } from './placed-layout.js';
import { warmTypstCodeEditor } from './code-editor.js';
import { initRulers } from './rulers.js';
import { initSpellCheck } from './spell.js';
import { initDocTitle } from './doc-title.js';
import { initHistoryView } from './history-view.js';
import { setColorSource } from './color-picker.js';
import { capture as captureVersion } from './history-store.js';
import { makeScrubbable } from './scrub-input.js';
import { initTheme } from './theme.js';
import { initGlass } from './glass.js';
import { initViewInsets, isTouch, mayFocusText } from './view-insets.js';
import './styles.css';

hydrateIcons(document);
initTheme();

var editor = new TypstWYSIWYGEditor({
  workspaceEl: document.getElementById('workspace'),
  scaleStageEl: document.getElementById('pageScaleStage'),
  pageEl: document.getElementById('typstPage'),
  contentEl: document.getElementById('pageContent'),
  selectionLayerEl: document.getElementById('selectionLayer'),
  caretLayerEl: document.getElementById('caretLayer'),
  hiddenInput: document.getElementById('hiddenInput'),
  sourceModeContainer: document.getElementById('sourceModeContainer')
});
initViewInsets(function() {
  editor._lastScaleKey = null;
  editor.updateResponsiveScale();
});
initGlass();

var localApi = TypstVFS.inBrowser ? TypstVFS.localApi : new LocalWorkspaceAPI();
var localSnapshot = await localApi.connect();
if (localSnapshot && localSnapshot.readOnly) {
  localApi = new DraftWorkspaceAPI(localApi.clientId, localSnapshot.root);
  localSnapshot = localApi.overlay(localSnapshot);
  TypstVFS.readOnly = true;
  initReadOnly(localApi);
}
if (localSnapshot) {
  TypstPackageCache.configure(localApi);
  await TypstVFS.loadLocalWorkspace(localSnapshot, localApi);
}

editor._restoring = true;
var restoredSession = await restoreSession(editor);
if (TypstVFS.localMode && !restoredSession) {
  var activeEntry = TypstVFS.getFile(TypstVFS.activeFile, null, false);
  if (activeEntry) {
    editor.rawSource = activeEntry.content;
    editor.cursors = [{ anchor: 0, head: 0, preferredX: null }];
    editor.undoStack = [];
    editor.redoStack = [];
  }
}

if (!restoredSession || !editor.cursors[0].head) editor.restoreCursor();

var restoredMode = editor.viewMode;
editor.viewMode = 'wysiwyg';
editor.setViewMode(restoredMode);
editor.bindEditorEvents();
editor.render();
editor.updateResponsiveScale();
editor._restoring = false;
captureVersion(TypstVFS.activeFile, editor.rawSource);
if (TypstVFS.hasDirtyFiles()) {
  editor.scheduleAutosave();
} else if (!editor.refreshLastSavedStatus()) {
  editor.setSaveStatus(TypstVFS.localMode ? 'Folder connected' : 'Ready', 'saved');
}
if (editor.lastSavedAt) {
  editor.updateLastSavedStatus(TypstVFS.localMode || TypstVFS.directoryHandle ? '' : ' in browser');
}
setInterval(function() {
  editor.refreshLastSavedStatus();
}, 30000);
function placeView() {
  if (editor.workspaceEl) editor.workspaceEl.scrollTop = editor._restoreScrollTop || 0;
  if (restoredMode === 'source' && editor._sourceCm && editor._sourceCm.view) {
    editor._sourceCm.view.scrollDOM.scrollTop = editor._restoreSourceScrollTop || 0;
  }
  if (editor.viewMode === 'wysiwyg' && !editor._activeInlineCm && !workspaceWrap.classList.contains('is-laying-out')) {
    editor.hiddenInput.focus({ preventScroll: true });
    if (!editor._restoreScrollTop) editor.scrollCursorIntoView();
  }
}
requestAnimationFrame(placeView);

// Show the document once its layout has settled: compiled, page breaks found,
// equations and other snippets drawn, fonts loaded. Never wait forever.
var workspaceWrap = document.getElementById('workspaceWrap');
var LAYOUT_WAIT_MS = 15000;
var layoutWaitStart = performance.now();
function showDocument() {
  if (!workspaceWrap.classList.contains('is-laying-out')) return;
  workspaceWrap.classList.remove('is-laying-out');
  TypstWasmBridge.onProgress = null;
  if (editor.viewMode !== 'source') placeView();
  setTimeout(warmTypstCodeEditor, 300);
}
var loadingPercent = 0;
TypstWasmBridge.onProgress = function(step, detail, percent) {
  // Steps can repeat (a second compile); the bar never goes back.
  if (percent < loadingPercent) return;
  loadingPercent = percent;
  document.getElementById('loadingStep').textContent = step + '…';
  document.getElementById('loadingDetail').textContent = detail || '';
  var bar = document.getElementById('loadingBar');
  bar.setAttribute('aria-valuenow', String(percent));
  // It keeps creeping towards the next step, also while a step keeps the page
  // busy: the browser runs this transition on its own.
  bar.firstElementChild.style.transform = 'scaleX(' + Math.min(100, percent + 14) / 100 + ')';
};
var mostPending = 0;
function showWhenDrawn() {
  var pending = Object.keys(TypstWasmBridge.pendingSnippets).length;
  var fontsLoading = document.fonts && document.fonts.status === 'loading';
  var busy = pending || fontsLoading;
  mostPending = Math.max(mostPending, pending);
  if (pending) {
    var drawn = mostPending - pending;
    TypstWasmBridge._progress('Drawing citations and equations', drawn + ' of ' + mostPending, 80 + Math.round(18 * drawn / mostPending));
  } else if (fontsLoading) {
    TypstWasmBridge._progress('Loading page fonts', '', 98);
  }
  if (busy && performance.now() - layoutWaitStart < LAYOUT_WAIT_MS) setTimeout(showWhenDrawn, 50);
  else requestAnimationFrame(showDocument);
}
TypstWasmBridge.onLayoutSettled = function() {
  TypstWasmBridge.onLayoutSettled = null;
  showWhenDrawn();
};
setTimeout(showDocument, LAYOUT_WAIT_MS);

initModeSwitch();
initSidebarTabs();
initSidebarMenus();
initTooltips();
var headerLayout = initHeaderLayout();
var menuSearch = initMenuSearch(editor);
var docTitle = initDocTitle(editor);
editor._ui = { toggleMenus: headerLayout.toggleMenus, openMenuSearch: menuSearch.open, syncDocTitle: docTitle.sync };
initRulers(editor);
initSpellCheck(editor);
editor._history = initHistoryView(editor);
setColorSource(function() { return editor.rawSource; });

var workspaceSync = null;
if (TypstVFS.localMode && localApi) {
  workspaceSync = new WorkspaceSync(localApi, editor, {
    onFilesChanged: function() {
      editor.updateSidebarPanes();
      TypstWasmBridge.invalidateDocumentCache();
      TypstCompletionEngine.syncAllWorkspaceFiles().catch(function(err) {
        console.warn('Tinymist workspace sync failed:', err);
      });
      TypstPackageCache.refresh().catch(function(err) {
        console.warn('Typst package prefetch failed:', err);
      });
    }
  });
  editor._workspaceSync = workspaceSync;
  document.getElementById('btnReloadWorkspace').addEventListener('click', function() {
    workspaceSync.reloadConflict();
  });
  document.getElementById('btnKeepWorkspace').addEventListener('click', function() {
    workspaceSync.keepMine();
  });
  workspaceSync.start();
}

TypstCompletionEngine.onAsyncUpdate = function(allowAutoOpen) {
  editor.updateLspPopup(false, Boolean(allowAutoOpen));
};
TypstCompletionEngine.onDiagnosticsUpdate = function(diags) {
  TypstWasmBridge.setLspDiagnostics(diags);
  editor.syncSourceDiagnostics();
  editor.updateSidebarPanes();
  editor.updateDebugInspector();
};
TypstWasmBridge.onUpdateCallback = function() {
  editor.render(true);
  var sm = document.getElementById('menuBlockStyle');
  if (sm && sm.classList.contains('open')) refreshStylePreviews();
  else scheduleStylePreviews();
};
TypstWasmBridge.onDiagnosticsChangeCallback = function() {
  editor.syncSourceDiagnostics();
  editor.updateSidebarPanes();
  editor.renderIfDiagnosticsChanged();
};
if (TypstVFS.localMode) {
  TypstWasmBridge._progress('Loading packages', 'Typst packages this project imports', 5);
  await TypstPackageCache.prefetch();
}
TypstPackageCache.onReady = function() {
  TypstWasmBridge.invalidateSnippetCache();
  TypstWasmBridge.invalidateDocumentCache();
  editor.render(true);
};
TypstWasmBridge.init(function() {
  TypstVFS._syncedSignatures = {};
  TypstWasmBridge.invalidateSnippetCache();
  TypstWasmBridge.invalidateDocumentCache();
  TypstCompletionEngine.bootstrapFromWasm(TypstWasmBridge.compilerVersion);
  editor.render(false);
});
TypstUniverseRegistry.fetchRegistry(function() {
  editor.renderUniversePackageList();
});

if (document.fonts && document.fonts.ready) {
  var relayout = function() {
    if (editor.viewMode === 'wysiwyg') {
      resetParagraphLayout(editor);
      forgetMetrics();
      editor._layoutDirty = true;
      editor.injectRealTypstPageBreakMarkers();
      editor.cursorEngine.rebuildIndex();
      editor.cursorEngine.renderSelections(editor._activeInlineCm ? [] : editor.cursors);
      editor.cursorEngine.renderCarets(editor._activeInlineCm ? [] : editor.cursors);
    }
  };
  document.fonts.ready.then(relayout);
  TypstWasmBridge.onFontsLoaded = relayout;
  // A font first used later on (a new style, a bold word) also changes widths.
  document.fonts.addEventListener('loadingdone', relayout);
}

window.addEventListener('resize', function() {
  editor.updateResponsiveScale();
  editor.updateFileActiveIndicator(false);
  var lspPopup = document.getElementById('lspPopup');
  if (lspPopup && lspPopup.classList.contains('open')) editor.updateLspPopup(false);
  editor.scheduleSessionSave();
});

if (editor.hiddenInput) {
  editor.hiddenInput.addEventListener('focus', function() {
    if (!editor._activeInlineCm && editor.viewMode === 'wysiwyg') {
      editor.cursorEngine.renderCarets(editor.cursors);
      editor.cursorEngine.resetCaretBlink();
    }
  });
}

document.addEventListener('keydown', function(event) {
  if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 's') {
    event.preventDefault();
    event.stopPropagation();
    editor.executeAction('save-typ');
  }
}, true);

// Shortcuts that work wherever the focus is. The rest belong to the text being
// edited (editor-input.js, code-editor.js), which has the first say.
var MODES = ['wysiwyg', 'source', 'svg'];
function isCovered() {
  return Boolean(document.querySelector('.modal-backdrop.open, dialog[open]')) || isFileViewerOpen();
}
document.addEventListener('keydown', function(e) {
  if (e.key !== 'Tab' || !e.altKey || e.metaKey || e.ctrlKey || isCovered()) return;
  e.preventDefault();
  e.stopPropagation();
  closeAllMenus();
  var at = MODES.indexOf(editor.viewMode) + (e.shiftKey ? MODES.length - 1 : 1);
  editor.setViewMode(MODES[at % MODES.length]);
}, true);
document.addEventListener('keydown', function(e) {
  if (e.defaultPrevented || !(e.metaKey || e.ctrlKey) || isCovered()) return;
  if (e.altKey && e.shiftKey && e.code === 'KeyH') {
    e.preventDefault();
    editor.executeAction('version-history');
    return;
  }
  // Nothing is edited in the preview.
  if (editor.viewMode === 'svg') return;
  if (e.altKey && !e.shiftKey && /^Digit[0-6]$/.test(e.code)) {
    e.preventDefault();
    editor.applyHeadingLevel(Number(e.code.slice(5)));
  } else if (e.shiftKey && !e.altKey && e.code === 'KeyX') {
    e.preventDefault();
    editor.executeAction('strike');
  }
});

var scrollSaveTimer = 0;
function queueScrollSessionSave() {
  var lspPopup = document.getElementById('lspPopup');
  if (lspPopup && lspPopup.classList.contains('open')) {
    editor.updateLspPopup(false);
  }
  clearTimeout(scrollSaveTimer);
  scrollSaveTimer = setTimeout(function() { editor.scheduleSessionSave(); }, 150);
}
if (editor.workspaceEl) {
  editor.workspaceEl.addEventListener('scroll', queueScrollSessionSave, { passive: true });
  // Captured, so the source editor's own scrolling counts too.
  var pageFrame = 0;
  editor.workspaceEl.addEventListener('scroll', function() {
    cancelAnimationFrame(pageFrame);
    pageFrame = requestAnimationFrame(function() { editor.updateCurrentPage(); });
  }, { passive: true, capture: true });
  // Scrolling by hand ends the hold of a page that was jumped to.
  var unpin = function() { editor._pinnedPage = null; };
  ['wheel', 'touchmove', 'pointerdown'].forEach(function(type) {
    editor.workspaceEl.addEventListener(type, unpin, { passive: true, capture: true });
  });
  document.addEventListener('keydown', unpin, true);
}
document.addEventListener('pointerup', function() { editor.scheduleSessionSave(); }, { passive: true });
document.addEventListener('keyup', function() { editor.scheduleSessionSave(); }, { passive: true });
window.addEventListener('pagehide', function() {
  captureVersion(TypstVFS.activeFile, editor.rawSource);
  if (TypstVFS.localMode && localApi) {
    editor.syncToVFS();
    var entry = TypstVFS.getFile(TypstVFS.activeFile, null, false);
    var hash = TypstVFS._localETags[TypstVFS.activeFile];
    var baseSrc = TypstVFS._localBaseSources[TypstVFS.activeFile];
    var alreadySavingSame = TypstVFS.isLocalWriteInFlight(TypstVFS.activeFile) && editor._lastAutosaveSource === editor.rawSource;
    if (entry && entry.kind === 'text' && editor.rawSource !== baseSrc && !alreadySavingSame) {
      localApi.writeFile(entry.name, editor.rawSource, {
        etag: hash ? '"' + hash + '"' : '',
        keepalive: true
      }).catch(function() {});
    }
  }
  mirrorSession(editor);
  editor.flushSessionSave();
});
document.addEventListener('visibilitychange', function() {
  if (document.visibilityState !== 'hidden') return;
  mirrorSession(editor);
  editor.flushSessionSave();
  if (editor._autosaveTimer || TypstVFS.hasDirtyFiles()) {
    editor.flushAutosave();
  }
});

if (typeof ResizeObserver !== 'undefined') {
  if (editor.workspaceEl) {
    var wsResizeObserver = new ResizeObserver(function() {
      editor.updateResponsiveScale();
    });
    wsResizeObserver.observe(editor.workspaceEl);
  }
  if (editor.pageEl) {
    var pageResizeObserver = new ResizeObserver(function() {
      editor.syncScaleStageHeight();
    });
    pageResizeObserver.observe(editor.pageEl);
  }
}

// Clicking compiler badge toggles the Sidebar Errors Panel
document.getElementById('compilerBadge').addEventListener('click', function() {
  var sb = document.getElementById('leftSidebar');
  var errorsOpen = sb.classList.contains('open') && document.getElementById('sidePane-errors').classList.contains('active');
  if (errorsOpen) editor.toggleSidebar(false);
  else editor.openSidebarTab('errors');
});

// Subtle page number jump input in bottom status bar
var footerPageInput = document.getElementById('footerPageInput');
if (footerPageInput) {
  var commitPageJump = function() {
    var total = Math.max(1, TypstWasmBridge.pageCount || 1);
    var parsed = parseInt(footerPageInput.value, 10);
    if (!isNaN(parsed) && parsed >= 1) {
      editor.jumpToPage(Math.min(total, parsed));
    } else {
      editor.updateFooterStats();
    }
  };
  footerPageInput.addEventListener('focus', function() {
    footerPageInput.select();
  });
  footerPageInput.addEventListener('keydown', function(e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitPageJump();
      footerPageInput.blur();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      editor.updateFooterStats();
      footerPageInput.blur();
    }
  });
  footerPageInput.addEventListener('blur', commitPageJump);
}

// Topbar Menu Accelerators (Hover-switchable + Click-to-pin without toggling closed after hover)
var topMenuWraps = document.querySelectorAll('.menu-wrap[data-top-menu]');
var menuCloseTimer = null;
var pinnedMenuId = null;

function syncMenuTriggers() {
  var triggers = document.querySelectorAll('[data-menu-toggle]');
  for (var i = 0; i < triggers.length; i++) {
    var menu = document.getElementById(triggers[i].getAttribute('data-menu-toggle'));
    var isOpen = Boolean(menu && menu.classList.contains('open'));
    triggers[i].classList.toggle('menu-open', isOpen);
    triggers[i].setAttribute('aria-expanded', isOpen ? 'true' : 'false');
  }
}

// Menus inside the horizontally scrollable toolbar would be clipped by it,
// so they float with fixed positioning anchored to their trigger.
function placeToolbarMenu(menu) {
  var scroller = menu.closest('.formatbar-scroll, .menubar');
  if (!scroller) return;
  var anchor = menu.parentElement;
  var r = anchor.getBoundingClientRect();
  menu.style.position = 'fixed';
  menu.style.top = Math.round(r.bottom + (scroller.classList.contains('menubar') ? 2 : 6)) + 'px';
  menu.style.left = '0px';
  var w = menu.offsetWidth;
  menu.style.left = Math.round(Math.max(8, Math.min(window.innerWidth - w - 8, r.left))) + 'px';
}

function openMenuById(targetId) {
  clearTimeout(menuCloseTimer);
  var allMenus = document.querySelectorAll('.dropdown-menu');
  for (var i = 0; i < allMenus.length; i++) {
    allMenus[i].classList.toggle('open', allMenus[i].id === targetId);
    if (allMenus[i].id === targetId) placeToolbarMenu(allMenus[i]);
  }
  syncMenuTriggers();
}

var formatScroller = document.querySelector('.formatbar-scroll');
if (formatScroller) {
  formatScroller.addEventListener('scroll', function() {
    var openMenu = formatScroller.querySelector('.dropdown-menu.open');
    if (openMenu) placeToolbarMenu(openMenu);
  }, { passive: true });
}

function closeAllMenus() {
  clearTimeout(menuCloseTimer);
  pinnedMenuId = null;
  var allMenus = document.querySelectorAll('.dropdown-menu');
  for (var i = 0; i < allMenus.length; i++) {
    allMenus[i].classList.remove('open');
  }
  var allSubs = document.querySelectorAll('.submenu-open');
  for (var s = 0; s < allSubs.length; s++) {
    allSubs[s].classList.remove('submenu-open');
  }
  syncMenuTriggers();
}

for (var mw = 0; mw < topMenuWraps.length; mw++) {
  (function(wrapEl) {
    var btn = wrapEl.querySelector('[data-menu-toggle]');
    if (!btn) return;
    var menuId = btn.getAttribute('data-menu-toggle');
    wrapEl.addEventListener('mouseenter', function() {
      clearTimeout(menuCloseTimer);
      openMenuById(menuId);
      if (pinnedMenuId !== null) {
        pinnedMenuId = menuId;
      }
    });
    wrapEl.addEventListener('mouseleave', function(e) {
      if (pinnedMenuId === menuId) return;
      var toEl = e.relatedTarget;
      if (toEl && toEl.closest && toEl.closest('.menu-wrap[data-top-menu]')) {
        return;
      }
      clearTimeout(menuCloseTimer);
      menuCloseTimer = setTimeout(function() {
        if (pinnedMenuId === null) {
          var menuEl = document.getElementById(menuId);
          if (menuEl) menuEl.classList.remove('open');
        }
      }, EditorConfig.overlays.menuHoverGraceMs);
    });
  })(topMenuWraps[mw]);
}

var submenuItems = document.querySelectorAll('.menu-item.has-submenu');
for (var sm = 0; sm < submenuItems.length; sm++) {
  (function(subEl) {
    var subTimer = null;
    subEl.addEventListener('mouseenter', function() {
      if (isTouch()) return; // a tap toggles it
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
      }, EditorConfig.overlays.menuHoverGraceMs);
    });
  })(submenuItems[sm]);
}

// Google-Docs-Style Interactive Table Dimension Grid Pickers (Menu + Toolbar)
(function initTableGridPickers() {
  var rows = EditorConfig.overlays.tablePickerRows;
  var cols = EditorConfig.overlays.tablePickerCols;
  var pickers = document.querySelectorAll('[data-table-grid-picker]');

  for (var p = 0; p < pickers.length; p++) {
    (function(pickerEl) {
      var gridHtml = '<div class="table-grid" style="grid-template-columns:repeat(' + cols + ', 16px);">';
      for (var r = 1; r <= rows; r++) {
        for (var c = 1; c <= cols; c++) {
          gridHtml += '<div class="table-grid-cell" data-row="' + r + '" data-col="' + c + '"></div>';
        }
      }
      gridHtml += '</div><div class="table-grid-label">Insert table</div>';
      pickerEl.innerHTML = gridHtml;

      var labelEl = pickerEl.querySelector('.table-grid-label');
      var cellEls = pickerEl.querySelectorAll('.table-grid-cell');

      function highlightGrid(hRow, hCol) {
        for (var i = 0; i < cellEls.length; i++) {
          var cr = parseInt(cellEls[i].getAttribute('data-row'), 10);
          var cc = parseInt(cellEls[i].getAttribute('data-col'), 10);
          cellEls[i].classList.toggle('active', cr <= hRow && cc <= hCol);
        }
        labelEl.textContent = hRow > 0 && hCol > 0 ? (hRow + ' × ' + hCol + ' table') : 'Insert table';
      }

      pickerEl.addEventListener('mouseover', function(e) {
        var cell = e.target.closest ? e.target.closest('.table-grid-cell') : null;
        if (!cell) return;
        highlightGrid(
          parseInt(cell.getAttribute('data-row'), 10),
          parseInt(cell.getAttribute('data-col'), 10)
        );
      });

      pickerEl.addEventListener('mouseleave', function() {
        highlightGrid(0, 0);
      });

      pickerEl.addEventListener('mousedown', function(e) {
        e.preventDefault();
        e.stopPropagation();
      });

      pickerEl.addEventListener('click', function(e) {
        var cell = e.target.closest ? e.target.closest('.table-grid-cell') : null;
        if (!cell) return;
        e.stopPropagation();
        var selR = parseInt(cell.getAttribute('data-row'), 10);
        var selC = parseInt(cell.getAttribute('data-col'), 10);
        var allMenus = document.querySelectorAll('.dropdown-menu');
        for (var m = 0; m < allMenus.length; m++) allMenus[m].classList.remove('open');
        var allSubs = document.querySelectorAll('.submenu-open');
        for (var s = 0; s < allSubs.length; s++) allSubs[s].classList.remove('submenu-open');
        editor.insertTable(selR, selC);
        editor.hiddenInput.focus();
      });
    })(pickers[p]);
  }

  var tbWrap = document.getElementById('toolbarTableWrap');
  var tbBtn = document.getElementById('btnToolbarTable');
  var tbDrop = document.getElementById('toolbarTableDropdown');
  if (tbWrap && tbBtn && tbDrop) {
    var tbTimer = null;
    tbWrap.addEventListener('mouseenter', function() {
      if (isTouch()) return;
      clearTimeout(tbTimer);
      openMenuById('toolbarTableDropdown');
    });
    tbWrap.addEventListener('mouseleave', function() {
      clearTimeout(tbTimer);
      tbTimer = setTimeout(function() {
        tbDrop.classList.remove('open');
      }, EditorConfig.overlays.menuHoverGraceMs);
    });
    // Hover already opens the size picker, so a click on the button itself
    // must not toggle it shut again; it inserts a default 3 x 3 table.
    tbBtn.addEventListener('click', function(e) {
      e.stopPropagation();
      if (isTouch()) {
        if (tbDrop.classList.contains('open')) closeAllMenus();
        else openMenuById('toolbarTableDropdown');
        return;
      }
      tbDrop.classList.remove('open');
      editor.insertTable(3, 3);
      editor.hiddenInput.focus();
    });
  }
})();

document.addEventListener('click', function(e) {
  var subTrigger = e.target.closest ? e.target.closest('.has-submenu') : null;
  if (subTrigger && !e.target.closest('[data-action]')) {
    e.stopPropagation();
    subTrigger.classList.toggle('submenu-open');
    return;
  }

  var menuBtn = e.target.closest ? e.target.closest('[data-menu-toggle]') : null;
  if (menuBtn) {
    e.stopPropagation();
    var targetId = menuBtn.getAttribute('data-menu-toggle');
    var targetMenu = document.getElementById(targetId);
    if (pinnedMenuId === targetId && targetMenu && targetMenu.classList.contains('open')) {
      closeAllMenus();
    } else {
      pinnedMenuId = targetId;
      openMenuById(targetId);
    }
    return;
  }

  if (e.target.closest && e.target.closest('[data-keep-open]')) return;
  closeAllMenus();
});

document.addEventListener('keydown', function(e) {
  if (e.key === 'Escape' && document.querySelector('.dropdown-menu.open')) closeAllMenus();
});

// Toolbar & Menu Action Buttons
document.addEventListener('click', function(e) {
  var actBtn = e.target.closest ? e.target.closest('[data-action]') : null;
  if (actBtn) {
    var act = actBtn.getAttribute('data-action');
    // Repeatable items (zoom in/out) keep their menu open for another click.
    if (!actBtn.hasAttribute('data-keep-open')) closeAllMenus();
    editor.executeAction(act);
    if (editor.viewMode === 'wysiwyg' && !editor._activeInlineCm && !document.querySelector('.color-pop') && mayFocusText()) {
      editor.hiddenInput.focus();
    }
  }
});

// Paragraph style menu: each item previews its style as Typst renders it
// with this document's own set/show rules.
var styleMenuEl = document.getElementById('menuBlockStyle');
function refreshStylePreviews() {
  if (!styleMenuEl || !TypstWasmBridge.ready) return;
  var items = Array.from(styleMenuEl.querySelectorAll('[data-style-preview]'));
  var codes = items.map(function(item) { return item.getAttribute('data-style-preview'); });
  var svgs = TypstWasmBridge.getStylePreviews(codes, editor.rawSource || '', refreshStylePreviews);
  if (svgs === undefined || styleMenuEl._previews === svgs) return;
  styleMenuEl._previews = svgs;
  items.forEach(function(item, i) {
    var slot = item.querySelector('.style-preview');
    slot.classList.toggle('rendered', Boolean(svgs));
    if (svgs) slot.innerHTML = svgs[i];
    else slot.textContent = item.getAttribute('data-label');
  });
}
// Keep the previews ready for the next time the menu opens: refresh them once
// typing and rendering have paused. Nothing is compiled when the document's
// styles have not changed.
var stylePreviewTimer = 0;
function scheduleStylePreviews() {
  clearTimeout(stylePreviewTimer);
  stylePreviewTimer = setTimeout(function() {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(refreshStylePreviews, { timeout: 4000 });
    else refreshStylePreviews();
  }, 1200);
}
editor.onDocumentRendered = scheduleStylePreviews;
var styleTrigger = document.getElementById('blockStyleTrigger');
if (styleTrigger) {
  styleTrigger.addEventListener('pointerdown', refreshStylePreviews);
  styleTrigger.addEventListener('focus', refreshStylePreviews);
}
// Font size: type a number, step with − / +, or drag the box up/down.
var FONT_SIZE_STEPS = [6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72, 96];
var fontSizeInput = document.getElementById('fontSizeInput');
function currentFontSize() {
  return parseFloat(fontSizeInput.getAttribute('data-value') || fontSizeInput.value) || 11;
}
function applyFontSize(n) {
  n = Math.round(Math.max(1, Math.min(400, n)) * 10) / 10;
  if (!isFinite(n)) return;
  fontSizeInput.value = String(n);
  fontSizeInput.setAttribute('data-value', String(n));
  editor.executeAction('set-font-size', n + 'pt');
  if (editor.viewMode === 'wysiwyg' && !editor._activeInlineCm && mayFocusText()) editor.hiddenInput.focus();
}
function stepFontSize(dir) {
  var cur = currentFontSize();
  var next = dir > 0
    ? FONT_SIZE_STEPS.find(function(v) { return v > cur; }) || cur + 12
    : FONT_SIZE_STEPS.slice().reverse().find(function(v) { return v < cur; }) || Math.max(1, cur - 1);
  applyFontSize(next);
}
if (fontSizeInput) {
  makeScrubbable(fontSizeInput, {
    get: currentFontSize,
    commit: applyFontSize,
    step: 1, min: 1, max: 400, pxPerStep: 5,
  });
  document.getElementById('btnFontSizeDown').addEventListener('click', function() { stepFontSize(-1); });
  document.getElementById('btnFontSizeUp').addEventListener('click', function() { stepFontSize(1); });
  document.addEventListener('keydown', function(e) {
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === '<' || e.key === '>' || e.code === 'Comma' || e.code === 'Period')) {
      e.preventDefault();
      stepFontSize(e.code === 'Period' || e.key === '>' ? 1 : -1);
    }
  });
}

// Zoom: type a percentage, or drag the box up/down to zoom live.
var zoomInput = document.getElementById('zoomInput');
if (zoomInput) {
  var currentZoom = function() { return Math.round(((editor.cursorEngine && editor.cursorEngine.scale) || 1) * 100); };
  var setZoom = function(pct) {
    editor.zoomFactor = Math.max(EditorConfig.page.zoomMin, Math.min(EditorConfig.page.zoomMax, pct / 100));
    editor.updateResponsiveScale();
  };
  makeScrubbable(zoomInput, {
    get: currentZoom,
    preview: setZoom,
    commit: function(pct) { setZoom(pct); if (editor.viewMode === 'wysiwyg' && mayFocusText()) editor.hiddenInput.focus({ preventScroll: true }); },
    step: 5, min: Math.round(EditorConfig.page.zoomMin * 100), max: Math.round(EditorConfig.page.zoomMax * 100), pxPerStep: 3,
    format: function(n) { return n + '%'; },
  });
}

// Menubar: once one menu is open, hovering another title switches to it.
var menubarEl = document.querySelector('.menubar');
if (menubarEl) {
  menubarEl.addEventListener('mouseover', function(e) {
    var btn = e.target.closest ? e.target.closest('.menubar-btn') : null;
    if (!btn) return;
    var openMenu = menubarEl.querySelector('.dropdown-menu.open');
    var targetId = btn.getAttribute('data-menu-toggle');
    if (openMenu && openMenu.id !== targetId) {
      pinnedMenuId = targetId;
      openMenuById(targetId);
    }
  });
}

// Sidebar Toggle & Tab Switching
document.getElementById('btnToggleSidebar').addEventListener('click', function() {
  editor.toggleSidebar();
});

document.querySelector('.sidebar-tabs').addEventListener('click', function(e) {
  var tabBtn = e.target.closest ? e.target.closest('[data-side-tab]') : null;
  if (!tabBtn) return;
  var tabName = tabBtn.getAttribute('data-side-tab');
  editor.openSidebarTab(tabName);
});

document.querySelector('.sidebar-tabs').addEventListener('keydown', function(e) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  var tabs = Array.from(document.querySelectorAll('.sidebar-tab'));
  var current = tabs.indexOf(document.activeElement);
  if (current < 0) return;
  e.preventDefault();
  var next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 :
    (current + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
  editor.openSidebarTab(tabs[next].getAttribute('data-side-tab'));
  tabs[next].focus();
});

// Sidebar Page Thumbnails: Cmd+Select / Shift+Select multi-page export + Click-to-jump
document.getElementById('sidePane-thumbs').addEventListener('click', function(e) {
  var exportBtn = e.target.closest ? e.target.closest('[data-export-selected]') : null;
  if (exportBtn) {
    e.stopPropagation();
    var mode = exportBtn.getAttribute('data-export-selected');
    if (mode === 'clear') {
      editor.selectedThumbPages.clear();
      editor.lastSelectedThumbPage = null;
      editor.updateThumbSelectionUi();
    } else {
      editor.exportSelectedPages(mode);
    }
    return;
  }

  if (e.target.closest && e.target.closest('[data-new-page]')) {
    editor.addPage();
    closeMobileSidebar();
    return;
  }

  var card = e.target.closest ? e.target.closest('[data-thumb-page]') : null;
  if (!card) return;
  var pageIdx = parseInt(card.getAttribute('data-thumb-page'), 10);

  if (e.shiftKey) {
    e.preventDefault();
    var anchorIdx = editor.lastSelectedThumbPage !== null ? editor.lastSelectedThumbPage : editor.getActivePageIndex();
    var minP = Math.min(anchorIdx, pageIdx);
    var maxP = Math.max(anchorIdx, pageIdx);
    for (var p = minP; p <= maxP; p++) {
      editor.selectedThumbPages.add(p);
    }
    editor.lastSelectedThumbPage = pageIdx;
    editor.updateThumbSelectionUi();
    return;
  }

  if (e.metaKey || e.ctrlKey) {
    e.preventDefault();
    if (editor.selectedThumbPages.size === 0 && editor.lastSelectedThumbPage !== null && editor.lastSelectedThumbPage !== pageIdx) {
      editor.selectedThumbPages.add(editor.lastSelectedThumbPage);
    }
    if (editor.selectedThumbPages.has(pageIdx)) {
      editor.selectedThumbPages.delete(pageIdx);
    } else {
      editor.selectedThumbPages.add(pageIdx);
    }
    editor.lastSelectedThumbPage = pageIdx;
    editor.updateThumbSelectionUi();
    return;
  }

  editor.selectedThumbPages.clear();
  editor.lastSelectedThumbPage = pageIdx;

  var starts = editor.getPageStartOffsets();
  var targetOffset = starts[pageIdx] !== undefined ? starts[pageIdx] : 0;
  // Jump to roughly where on the page the click landed: map the click's
  // vertical position to page points and take the nearest layout probe
  // (block / paragraph anchors from the page-break pass) above it.
  var pageVisual = card.querySelector('svg, img') || card;
  var pr = pageVisual.getBoundingClientRect();
  if (pr.height > 0 && TypstWasmBridge.pageHeightPt > 0) {
    var fy = Math.max(0, Math.min(1, (e.clientY - pr.top) / pr.height));
    var yPt = fy * TypstWasmBridge.pageHeightPt;
    var anchors = TypstWasmBridge.svgAnchorPoints || [];
    var best = null;
    for (var ai = 0; ai < anchors.length; ai++) {
      var an = anchors[ai];
      if (an.p !== pageIdx + 1) continue;
      if (an.y <= yPt + 2 && (!best || an.y >= best.y)) best = an;
    }
    if (best && best.o >= targetOffset) targetOffset = best.o;
  }
  editor.jumpToSourceLocation(targetOffset, TypstVFS.activeFile);
  editor.pinPage(pageIdx);
});

// Sidebar Outline Jump + Quick File Switch / New .typ File Creation
document.getElementById('sidePane-outline').addEventListener('click', function(e) {
  var switchPill = e.target.closest ? e.target.closest('[data-vfs-switch]') : null;
  if (switchPill) {
    editor.switchToFile(switchPill.getAttribute('data-vfs-switch'));
    return;
  }
  var item = e.target.closest ? e.target.closest('[data-outline-offset]') : null;
  if (item) {
    var off = parseInt(item.getAttribute('data-outline-offset'), 10);
    editor.jumpToSourceLocation(off, TypstVFS.activeFile);
  }
});

// Phones: the sidebar is a drawer over the page. The floating button opens
// it at the outline; choosing an entry (or tapping the page) closes it.
var mobileQuery = window.matchMedia('(max-width: 768px)');
function closeMobileSidebar() {
  var sb = document.getElementById('leftSidebar');
  if (mobileQuery.matches && sb && sb.classList.contains('open')) editor.toggleSidebar(false);
}
document.getElementById('btnFabOutline').addEventListener('click', function() {
  var sb = document.getElementById('leftSidebar');
  var outlineOpen = sb.classList.contains('open') && document.getElementById('sidePane-outline').classList.contains('active');
  if (outlineOpen) editor.toggleSidebar(false);
  else editor.openSidebarTab('outline');
});
document.getElementById('sidePane-outline').addEventListener('click', function(e) {
  if (e.target.closest && e.target.closest('[data-outline-offset]')) closeMobileSidebar();
});
document.getElementById('workspace').addEventListener('pointerdown', closeMobileSidebar);

// Sidebar Errors Panel Click-to-Jump
document.getElementById('sidePane-errors').addEventListener('click', function(e) {
  var errCard = e.target.closest ? e.target.closest('[data-err-jump-offset]') : null;
  if (!errCard) return;
  var off = parseInt(errCard.getAttribute('data-err-jump-offset') || '0', 10);
  var file = errCard.getAttribute('data-err-jump-file') || TypstVFS.activeFile;
  editor.jumpToSourceLocation(off, file);
});

// Workspace File Tree Switch & Download
document.getElementById('fileTreeList').addEventListener('click', function(e) {
  var menuTrigger = e.target.closest ? e.target.closest('[data-file-menu]') : null;
  if (menuTrigger) {
    e.stopPropagation();
    return;
  }
  var renameBtn = e.target.closest ? e.target.closest('[data-vfs-rename]') : null;
  if (renameBtn) {
    e.stopPropagation();
    editor.renameWorkspaceFile(renameBtn.getAttribute('data-vfs-rename'));
    return;
  }
  var dlBtn = e.target.closest ? e.target.closest('[data-vfs-download]') : null;
  if (dlBtn) {
    e.stopPropagation();
    var dlName = dlBtn.getAttribute('data-vfs-download');
    var entry = TypstVFS.getFile(dlName, null, false);
    if (entry) {
      var payload = entry.kind === 'image' ? (entry.bytes || TypstVFS.dataUrlToBytes(entry.content) || entry.content) : entry.content;
      editor.downloadBlob(new Blob([payload], { type: entry.mime || 'application/octet-stream' }), entry.name.split('/').pop());
      var menu = dlBtn.closest ? dlBtn.closest('.side-popover') : null;
      if (menu && menu.matches(':popover-open')) menu.hidePopover();
    }
    return;
  }
  var row = e.target.closest ? e.target.closest('[data-vfs-file]') : null;
  if (row) {
    var fname = row.getAttribute('data-vfs-file');
    var fObj = TypstVFS.getFile(fname);
    if (isViewerFile(fObj)) {
      openFileViewer(editor, fObj.name);
    } else if (fObj && fObj.kind === 'text') {
      closeFileViewer();
      editor.switchToFile(fname);
    }
  }
});

document.getElementById('btnSideUploadFile').addEventListener('click', function() {
  var up = document.getElementById('fileUploadInput');
  up.onchange = async function() {
    var files = Array.from(up.files || []);
    up.value = '';
    if (files.length === 0) return;
    editor.syncToVFS();
    try {
      var stagedFiles = Object.assign({}, TypstVFS.files);
      var state = await TypstVFS.importFiles(files, stagedFiles);
      TypstVFS.files = stagedFiles;
      Object.keys(state.directories || {}).forEach(function(dir) { TypstVFS.directories[dir] = true; });
      state.paths.forEach(function(path) { TypstVFS.registerDirectories(path); });
      TypstWasmBridge.invalidateSnippetCache();
      TypstWasmBridge.invalidateDocumentCache();
      TypstCompletionEngine.syncAllWorkspaceFiles().catch(function(err) {
        console.warn('Tinymist upload sync error:', err);
      });
      if (state.paths.indexOf(TypstVFS.activeFile) !== -1) {
        editor.switchToFile(TypstVFS.activeFile, { skipSync: true });
      } else {
        editor.render(false, { forceCompile: true });
        editor.updateSidebarPanes();
      }
      editor.scheduleAutosave();
      editor.scheduleSessionSave();
      showToast(state.imported ? 'Uploaded ' + state.imported + ' file(s)' : 'No readable files selected');
    } catch (err) {
      console.warn('File upload failed:', err);
      showToast('Could not upload file(s).');
    }
  };
  up.click();
});

document.addEventListener('click', function(e) {
  var newEntry = e.target.closest ? e.target.closest('[data-new-entry]') : null;
  if (newEntry) editor.promptNewEntryModal(newEntry.getAttribute('data-new-entry'));
});

function confirmNewEntry() {
  var modal = document.getElementById('newFileModal');
  var inp = document.getElementById('newFileNameInput');
  var kind = modal && modal.dataset.entryKind === 'folder' ? 'folder' : 'file';
  modal.classList.remove('open');
  if (kind === 'folder') editor.createNewWorkspaceFolder(inp ? inp.value : '');
  else editor.createNewWorkspaceFile(inp ? inp.value : '');
}

// New File Modal Events
document.getElementById('btnCancelNewFile').addEventListener('click', function() {
  document.getElementById('newFileModal').classList.remove('open');
});
document.getElementById('btnConfirmNewFile').addEventListener('click', confirmNewEntry);
document.getElementById('newFileNameInput').addEventListener('keydown', function(e) {
  if (e.key === 'Enter') {
    e.preventDefault();
    confirmNewEntry();
  } else if (e.key === 'Escape') {
    document.getElementById('newFileModal').classList.remove('open');
  }
});

// Typst Universe Live Search & Sync
var pkgSearchInput = document.getElementById('pkgSearchInput');
var pkgSearchClear = document.getElementById('pkgSearchClear');
pkgSearchInput.addEventListener('input', function() {
  pkgSearchClear.hidden = !pkgSearchInput.value;
  editor.renderUniversePackageList();
});
pkgSearchInput.addEventListener('keydown', function(e) {
  if (e.key === 'Escape' && pkgSearchInput.value) {
    e.preventDefault();
    pkgSearchClear.click();
  }
});
pkgSearchClear.addEventListener('click', function() {
  pkgSearchInput.value = '';
  pkgSearchClear.hidden = true;
  editor.renderUniversePackageList();
  pkgSearchInput.focus();
});

document.getElementById('pkgInstalledList').addEventListener('click', function(e) {
  var row = e.target.closest ? e.target.closest('[data-pkg-insert]') : null;
  if (row) {
    var spec = row.getAttribute('data-pkg-insert');
    editor.pushUndo();
    editor.rawSource = '#import "' + spec + '": *\n' + editor.rawSource;
    editor.render();
    showToast('Imported ' + spec);
  }
});

// Custom Page Size Modal
document.getElementById('btnCancelPageSize').addEventListener('click', function() {
  document.getElementById('pageSizeModal').classList.remove('open');
});
document.getElementById('btnConfirmPageSize').addEventListener('click', function() {
  editor.confirmCustomPageSize();
});
['pageWidthInput', 'pageHeightInput'].forEach(function(id) {
  document.getElementById(id).addEventListener('keydown', function(e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      editor.confirmCustomPageSize();
    } else if (e.key === 'Escape') {
      document.getElementById('pageSizeModal').classList.remove('open');
    }
  });
});

// Link Modal
document.getElementById('btnCancelLink').addEventListener('click', function() { editor.closeLinkPrompt(); });
document.getElementById('btnRemoveLink').addEventListener('click', function() { editor.confirmLink(true); });
document.getElementById('btnConfirmLink').addEventListener('click', function() { editor.confirmLink(); });
document.getElementById('linkUrlInput').addEventListener('keydown', function(e) {
  if (e.key === 'Enter') {
    e.preventDefault();
    editor.confirmLink();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    editor.closeLinkPrompt();
  }
});

// Clicking the dimmed backdrop dismisses a dialog.
document.querySelectorAll('.modal-backdrop').forEach(function(backdrop) {
  backdrop.addEventListener('mousedown', function(e) {
    if (e.target === backdrop) backdrop.classList.remove('open');
  });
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

// Resizable Left Sidebar
(function initSidebarResizer() {
  var sidebar = document.getElementById('leftSidebar');
  var resizer = document.getElementById('sidebarResizer');
  if (!sidebar || !resizer) return;

  var MIN_WIDTH = 180;
  // Narrower than this, letting go closes the sidebar.
  var CLOSE_BELOW = 100;

  function maxWidth() {
    return Math.min(480, Math.round(window.innerWidth * 0.65));
  }

  function showWidth(px) {
    sidebar.style.setProperty('--sidebar-width', px + 'px');
    editor.updateResponsiveScale();
  }

  function applySidebarWidth(px) {
    var clamped = Math.max(MIN_WIDTH, Math.min(maxWidth(), Math.round(px)));
    sidebar.dataset.sidebarWidth = String(clamped);
    resizer.setAttribute('aria-valuenow', String(clamped));
    showWidth(clamped);
    editor.updateFileActiveIndicator(false);
  }

  // The width to come back to after the sidebar was dragged shut.
  function restoreWidth() {
    var saved = sidebar.dataset.sidebarWidth;
    if (saved) sidebar.style.setProperty('--sidebar-width', saved + 'px');
    else sidebar.style.removeProperty('--sidebar-width');
  }

  var drag = null;

  resizer.addEventListener('pointerdown', function(e) {
    if (e.button !== 0) return;
    e.preventDefault();
    var open = sidebar.classList.contains('open');
    drag = {
      startX: e.clientX,
      startWidth: open ? sidebar.getBoundingClientRect().width : 0,
      wasOpen: open,
      moved: false,
      width: 0,
      frame: 0,
    };
    resizer.classList.add('dragging');
    resizer.setPointerCapture?.(e.pointerId);
  });

  function drawDrag() {
    drag.frame = 0;
    if (!sidebar.classList.contains('open')) editor.toggleSidebar(true);
    showWidth(drag.width);
  }

  resizer.addEventListener('pointermove', function(e) {
    if (!drag) return;
    var dx = e.clientX - drag.startX;
    if (!drag.moved) {
      if (Math.abs(dx) < 3) return;
      drag.moved = true;
      sidebar.classList.add('resizing');
      document.body.classList.add('sidebar-resizing');
    }
    drag.width = Math.max(0, Math.min(maxWidth(), Math.round(drag.startWidth + dx)));
    if (!drag.frame) drag.frame = requestAnimationFrame(drawDrag);
  });

  function stopDrag() {
    if (!drag) return;
    var ended = drag;
    drag = null;
    cancelAnimationFrame(ended.frame);
    resizer.classList.remove('dragging');
    sidebar.classList.remove('resizing');
    document.body.classList.remove('sidebar-resizing');
    if (!ended.moved) {
      if (!ended.wasOpen) editor.toggleSidebar(true);
      return;
    }
    if (ended.width < CLOSE_BELOW) {
      restoreWidth();
      editor.toggleSidebar(false);
      return;
    }
    if (!sidebar.classList.contains('open')) editor.toggleSidebar(true);
    applySidebarWidth(ended.width);
    editor.scheduleSessionSave();
  }
  resizer.addEventListener('pointerup', stopDrag);
  resizer.addEventListener('pointercancel', stopDrag);
  resizer.addEventListener('lostpointercapture', stopDrag);

  resizer.addEventListener('dblclick', function() {
    if (!sidebar.classList.contains('open')) return;
    sidebar.style.removeProperty('--sidebar-width');
    delete sidebar.dataset.sidebarWidth;
    editor.updateResponsiveScale();
    editor.updateFileActiveIndicator(false);
    document.querySelector('.sidebar-tabs')?.dispatchEvent(new Event('segmented:refresh'));
    editor.scheduleSessionSave();
  });

  resizer.addEventListener('keydown', function(e) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    var isOpen = sidebar.classList.contains('open');
    if (!isOpen) {
      if (e.key === 'ArrowRight') editor.toggleSidebar(true);
      return;
    }
    var step = e.shiftKey ? 32 : 12;
    var curW = sidebar.getBoundingClientRect().width || 240;
    if (e.key === 'ArrowLeft' && curW <= MIN_WIDTH) {
      editor.toggleSidebar(false);
      return;
    }
    applySidebarWidth(curW + (e.key === 'ArrowRight' ? step : -step));
    editor.scheduleSessionSave();
  });
})();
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
