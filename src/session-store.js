import { EditorConfig } from './config.js';
import { TypstVFS } from './vfs.js';

var DB_NAME = 'typst-workspace';
var STORE = 'state';
var MIRROR_KEY = 'typst-workspace-session-v1';
var CURSOR_KEY = 'typst-cursor-positions-v1';
var dbPromise = null;

// Projects of the playground share this storage, and often file names too.
function cursorName(fileName) {
  return TypstVFS.inBrowser ? TypstVFS.rootPath + '/' + fileName : fileName;
}

function readCursorPositions() {
  try {
    return JSON.parse(localStorage.getItem(CURSOR_KEY) || '{}') || {};
  } catch (_) {
    return {};
  }
}

function rememberCursor(fileName, head) {
  if (!fileName || typeof head !== 'number') return;
  fileName = cursorName(fileName);
  try {
    var positions = readCursorPositions();
    if (positions[fileName] === head) return;
    positions[fileName] = head;
    localStorage.setItem(CURSOR_KEY, JSON.stringify(positions));
  } catch (_) {}
}

function recallCursor(fileName) {
  var head = readCursorPositions()[cursorName(fileName)];
  return typeof head === 'number' ? head : null;
}

function openDatabase() {
  if (!globalThis.indexedDB) return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise(function(resolve, reject) {
    var request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = function() {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
    };
    request.onsuccess = function() { resolve(request.result); };
    request.onerror = function() { reject(request.error); };
  }).catch(function(err) {
    console.warn('Workspace IndexedDB unavailable:', err);
    return null;
  });
  return dbPromise;
}

function readRecord(key) {
  return openDatabase().then(function(db) {
    if (!db) return null;
    return new Promise(function(resolve, reject) {
      var request = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      request.onsuccess = function() { resolve(request.result || null); };
      request.onerror = function() { reject(request.error); };
    });
  });
}

function writeRecord(key, value) {
  return openDatabase().then(function(db) {
    if (!db) return false;
    return new Promise(function(resolve, reject) {
      var transaction = db.transaction(STORE, 'readwrite');
      transaction.objectStore(STORE).put(value, key);
      transaction.oncomplete = function() { resolve(true); };
      transaction.onerror = function() { reject(transaction.error); };
      transaction.onabort = function() { reject(transaction.error || new Error('Workspace save aborted')); };
    });
  });
}

function mirrorSnapshot(snapshot) {
  try {
    // The undo history can be a hundred copies of the document: too slow to
    // write on the main thread and past the storage quota. IndexedDB has it.
    localStorage.setItem(MIRROR_KEY, JSON.stringify(Object.assign({}, snapshot, {
      editor: Object.assign({}, snapshot.editor, { undoStack: undefined, redoStack: undefined }),
    })));
    return true;
  } catch (err) {
    console.warn('Workspace localStorage mirror failed:', err);
    return false;
  }
}

function readMirror() {
  try {
    return JSON.parse(localStorage.getItem(MIRROR_KEY) || 'null');
  } catch (err) {
    console.warn('Workspace localStorage restore failed:', err);
    return null;
  }
}

function serializeFiles() {
  var files = {};
  Object.keys(TypstVFS.files).forEach(function(name) {
    var entry = TypstVFS.files[name];
    files[name] = {
      name: entry.name,
      kind: entry.kind,
      mime: entry.mime,
      content: entry.content,
      bytes: entry.bytes ? new Uint8Array(entry.bytes) : null,
      handle: null
    };
  });
  return files;
}

function captureSnapshot(editor) {
  editor.syncToVFS();
  if (!editor._restoring) rememberCursor(TypstVFS.activeFile, editor.cursors[0]?.head);
  var activeTab = document.querySelector('.sidebar-tab.active');
  var source = editor._sourceCm && editor._sourceCm.view ? editor._sourceCm.view.scrollDOM.scrollTop : 0;
  return {
    version: 1,
    persistedAt: Date.now(),
    activeFile: TypstVFS.activeFile,
    root: TypstVFS.rootPath || '',
    files: TypstVFS.localMode ? null : serializeFiles(),
    directories: TypstVFS.localMode ? null : Object.assign({}, TypstVFS.directories),
    directoryName: TypstVFS.directoryName || '',
    lastSavedAt: editor.lastSavedAt || 0,
    editor: {
      rawSource: editor.rawSource,
      cursors: editor.cursors,
      undoStack: editor.undoStack,
      redoStack: editor.redoStack,
      viewMode: editor.viewMode,
      zoomFactor: editor.zoomFactor,
      selectedThumbPages: Array.from(editor.selectedThumbPages),
      lastSelectedThumbPage: editor.lastSelectedThumbPage,
      selectedTableCells: editor.selectedTableCells,
      workspaceScrollTop: editor.workspaceEl ? editor.workspaceEl.scrollTop : 0,
      sourceScrollTop: source
    },
    ui: {
      sidebarOpen: Boolean(document.getElementById('leftSidebar')?.classList.contains('open')),
      sidebarWidth: parseInt(document.getElementById('leftSidebar')?.dataset.sidebarWidth || '', 10) || null,
      activeSideTab: activeTab ? activeTab.getAttribute('data-side-tab') : 'outline'
    }
  };
}

function saveSnapshot(snapshot) {
  var mirrored = mirrorSnapshot(snapshot);
  // IndexedDB copies later, once the database is open; the lists may change.
  var stable = Object.assign({}, snapshot, {
    editor: Object.assign({}, snapshot.editor, {
      cursors: snapshot.editor.cursors.map(function(c) { return Object.assign({}, c); }),
      undoStack: snapshot.editor.undoStack.slice(),
      redoStack: snapshot.editor.redoStack.slice(),
    }),
  });
  return writeRecord('session', stable).then(function(idbSaved) {
    return Boolean(idbSaved || mirrored);
  }).catch(function(err) {
    console.warn('Workspace IndexedDB save failed:', err);
    return mirrored;
  });
}

function saveSession(editor) {
  return saveSnapshot(captureSnapshot(editor));
}

function mirrorSession(editor) {
  mirrorSnapshot(captureSnapshot(editor));
}

async function restoreSession(editor) {
  var snapshot = await readRecord('session').catch(function() { return null; });
  var mirror = readMirror();
  if (mirror && mirror.version === 1 && (!snapshot || (mirror.persistedAt || 0) > (snapshot.persistedAt || 0))) {
    var older = snapshot && snapshot.editor;
    if (older && mirror.editor && !mirror.editor.undoStack && older.rawSource === mirror.editor.rawSource) {
      mirror.editor.undoStack = older.undoStack;
      mirror.editor.redoStack = older.redoStack;
    }
    snapshot = mirror;
  }
  var localMode = Boolean(TypstVFS.localMode);
  if (!snapshot || snapshot.version !== 1 || (!localMode && !snapshot.files)) return false;

  var activeEntry;
  if (!localMode) {
    var restoredFiles = snapshot.files;
    var restoredActive = restoredFiles[snapshot.activeFile]
      ? snapshot.activeFile
      : (Object.keys(restoredFiles).find(function(name) { return /\.typ$/i.test(name); }) || EditorConfig.files.defaultMain);
    if (!restoredFiles[restoredActive] || restoredFiles[restoredActive].kind !== 'text') return false;

    TypstVFS.files = restoredFiles;
    Object.keys(TypstVFS.files).forEach(function(name) {
      var entry = TypstVFS.files[name];
      if (entry.bytes && !(entry.bytes instanceof Uint8Array)) entry.bytes = new Uint8Array(Object.values(entry.bytes));
    });
    TypstVFS.directories = snapshot.directories || {};
    TypstVFS.directoryName = snapshot.directoryName || '';
    TypstVFS.activeFile = restoredActive;
    activeEntry = TypstVFS.files[restoredActive];
  } else {
    activeEntry = TypstVFS.getFile(TypstVFS.activeFile, null, false);
    if (!activeEntry || activeEntry.kind !== 'text') return false;
  }
  var activeLabel = document.getElementById('activeFileNameLabel');
  if (activeLabel) activeLabel.textContent = activeEntry.name;

  var state = snapshot.editor || {};
  // Caret and scroll position belong to the file that was open.
  var otherProject = TypstVFS.inBrowser && snapshot.root !== TypstVFS.rootPath;
  if (otherProject || snapshot.activeFile !== activeEntry.name) state = Object.assign({}, state, { cursors: null, workspaceScrollTop: 0, sourceScrollTop: 0, selectedTableCells: null });
  editor.rawSource = !localMode && typeof state.rawSource === 'string' ? state.rawSource : activeEntry.content;
  editor.cursors = Array.isArray(state.cursors) && state.cursors.length ? state.cursors : [{ anchor: 0, head: 0, preferredX: null }];
  editor.cursors = editor.cursors.map(function(cursor) {
    return {
      anchor: Math.max(0, Math.min(editor.rawSource.length, cursor.anchor || 0)),
      head: Math.max(0, Math.min(editor.rawSource.length, cursor.head || 0)),
      preferredX: cursor.preferredX ?? null
    };
  });
  editor.undoStack = !localMode && Array.isArray(state.undoStack) ? state.undoStack : [];
  editor.redoStack = !localMode && Array.isArray(state.redoStack) ? state.redoStack : [];
  editor.viewMode = ['wysiwyg', 'source', 'svg'].includes(state.viewMode) ? state.viewMode : 'wysiwyg';
  editor.svgViewMode = editor.viewMode === 'svg';
  editor.zoomFactor = typeof state.zoomFactor === 'number' ? state.zoomFactor : null;
  editor.selectedThumbPages = new Set(state.selectedThumbPages || []);
  editor.lastSelectedThumbPage = state.lastSelectedThumbPage ?? null;
  editor.selectedTableCells = state.selectedTableCells || null;
  editor.lastSavedAt = otherProject ? 0 : snapshot.lastSavedAt || 0;
  editor._restoreScrollTop = state.workspaceScrollTop || 0;
  editor._restoreSourceScrollTop = state.sourceScrollTop || 0;

  var sidebar = document.getElementById('leftSidebar');
  if (sidebar) {
    var open = Boolean(snapshot.ui && snapshot.ui.sidebarOpen);
    sidebar.classList.toggle('open', open);
    sidebar.setAttribute('aria-hidden', open ? 'false' : 'true');
    editor.workspaceEl?.classList.toggle('sidebar-open', open);
    var savedWidth = Number(snapshot.ui && snapshot.ui.sidebarWidth);
    if (Number.isFinite(savedWidth) && savedWidth >= 148 && savedWidth <= 480) {
      sidebar.style.setProperty('--sidebar-width', savedWidth + 'px');
      sidebar.dataset.sidebarWidth = String(Math.round(savedWidth));
    }
  }
  if (snapshot.ui && snapshot.ui.activeSideTab) editor.openSidebarTab(snapshot.ui.activeSideTab, false);

  if (!localMode) {
    var handleRecord = await readRecord('directoryHandle').catch(function() { return null; });
    if (handleRecord && handleRecord.handle) {
      TypstVFS.pendingDirectoryHandle = handleRecord.handle;
      try {
        var permission = await handleRecord.handle.queryPermission({ mode: 'readwrite' });
        TypstVFS.directoryHandle = permission === 'granted' ? handleRecord.handle : null;
      } catch (_) {
        TypstVFS.directoryHandle = handleRecord.handle;
      }
    }
    if (globalThis.navigator?.storage?.persist) navigator.storage.persist().catch(function() {});
  }
  return true;
}

function saveDirectoryHandle(handle) {
  if (TypstVFS.localMode) return Promise.resolve(false);
  return writeRecord('directoryHandle', { handle: handle || null }).catch(function(err) {
    console.warn('Could not remember the workspace folder:', err);
    return false;
  });
}

export {
  captureSnapshot,
  mirrorSession,
  recallCursor,
  rememberCursor,
  restoreSession,
  saveDirectoryHandle,
  saveSession,
  saveSnapshot
};
