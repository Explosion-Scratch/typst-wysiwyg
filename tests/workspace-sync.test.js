import assert from 'node:assert/strict';
import test from 'node:test';
import { TypstVFS } from '../src/vfs.js';
import { WorkspaceSync } from '../src/workspace-sync.js';

function setupSync(editorSource, entrySource, externalSource) {
  TypstVFS.localMode = true;
  TypstVFS.activeFile = 'main.typ';
  TypstVFS.files = {
    'main.typ': { name: 'main.typ', kind: 'text', mime: 'text/plain', content: entrySource, bytes: null, handle: null },
  };
  TypstVFS.directories = {};
  TypstVFS._localETags = { 'main.typ': 'old-hash' };
  TypstVFS._localBaseSources = { 'main.typ': entrySource };
  TypstVFS._nativeSignatures = { 'main.typ': TypstVFS.getFileSignature(TypstVFS.files['main.typ']) };
  TypstVFS._localWriteSeq = {};
  TypstVFS._knownLocalHashes = {};
  TypstVFS.localApi = null;
  const banner = { hidden: true };
  const text = { textContent: '' };
  globalThis.document = {
    getElementById(id) {
      if (id === 'workspaceConflictBanner') return banner;
      if (id === 'workspaceConflictText') return text;
      return null;
    },
  };
  const editor = {
    rawSource: editorSource,
    cursors: [{ anchor: 0, head: 0, preferredX: null }],
    undoStack: [],
    redoStack: [],
    status: '',
    setSaveStatus(value) { this.status = value; },
    render() {},
    destroyActiveInlineCm() {},
  };
  const api = {
    clientId: 'client',
    async readFile(path) {
      return {
        data: new TextEncoder().encode(externalSource),
        meta: { path, hash: 'new-hash', mime: 'text/plain' },
      };
    },
  };
  const sync = new WorkspaceSync(api, editor, {});
  return { sync, editor, banner, text };
}

test('dirty local source auto-overwrites external changes without changed-on-disk conflict', async () => {
  const { sync, editor, banner } = setupSync('dirty editor', 'dirty editor', 'external disk');
  TypstVFS._localBaseSources['main.typ'] = 'disk';
  let scheduled = 0;
  editor.scheduleAutosave = () => { scheduled++; };
  await sync.applyFile({ path: 'main.typ', kind: 'text', mime: 'text/plain', hash: 'new-hash', type: 'changed' });
  assert.equal(banner.hidden, true);
  assert.equal(sync.conflict, null);
  assert.equal(editor.rawSource, 'dirty editor');
  assert.equal(TypstVFS._localETags['main.typ'], 'new-hash');
  assert.equal(scheduled, 1);
  assert.equal(editor.status, '');
  delete globalThis.document;
});

test('clean external changes replace the active buffer and baseline', async () => {
  const { sync, editor, banner } = setupSync('disk', 'disk', 'external disk');
  await sync.applyFile({ path: 'main.typ', kind: 'text', mime: 'text/plain', hash: 'new-hash', type: 'changed' });
  assert.equal(banner.hidden, true);
  assert.equal(editor.rawSource, 'external disk');
  assert.equal(TypstVFS.files['main.typ'].content, 'external disk');
  assert.equal(TypstVFS._localBaseSources['main.typ'], 'external disk');
  assert.equal(TypstVFS._localETags['main.typ'], 'new-hash');
  delete globalThis.document;
});

test('identical disk content from concurrent save does not trigger changed-on-disk conflict', async () => {
  const { sync, editor, banner } = setupSync('same content', 'same content', 'same content');
  TypstVFS._localBaseSources['main.typ'] = 'older base';
  await sync.applyFile({ path: 'main.typ', kind: 'text', mime: 'text/plain', hash: 'new-hash', type: 'changed' });
  assert.equal(banner.hidden, true);
  assert.equal(sync.conflict, null);
  assert.equal(TypstVFS._localETags['main.typ'], 'new-hash');
  assert.equal(TypstVFS._localBaseSources['main.typ'], 'same content');
  assert.equal(editor.status, '');
  delete globalThis.document;
});

test('handleSaveConflict ignores 409 when disk already holds the exact editor content', async () => {
  const { sync, banner } = setupSync('same content', 'same content', 'same content');
  TypstVFS._localBaseSources['main.typ'] = 'older base';
  sync.api.workspace = async () => ({
    files: [{ path: 'main.typ', kind: 'text', mime: 'text/plain', hash: 'new-hash' }],
  });
  await sync.handleSaveConflict(new Error('conflict'), 'main.typ');
  assert.equal(banner.hidden, true);
  assert.equal(sync.conflict, null);
  assert.equal(TypstVFS._localETags['main.typ'], 'new-hash');
  delete globalThis.document;
});

test('handleSaveConflict re-syncs ETag without conflict and schedules or retries overwrite', async () => {
  const { sync, editor, banner } = setupSync('new typed chars', 'new typed chars', 'previous saved state');
  TypstVFS._localBaseSources['main.typ'] = 'previous saved state';
  let scheduled = 0;
  editor.scheduleAutosave = () => { scheduled++; };
  editor.refreshLastSavedStatus = () => false;
  sync.api.workspace = async () => ({
    files: [{ path: 'main.typ', kind: 'text', mime: 'text/plain', hash: 'new-hash' }],
  });
  await sync.handleSaveConflict(new Error('conflict'), 'main.typ');
  assert.equal(banner.hidden, true);
  assert.equal(sync.conflict, null);
  assert.equal(TypstVFS._localETags['main.typ'], 'new-hash');
  assert.equal(scheduled, 1);
  delete globalThis.document;
});

test('handleSaveConflict auto-overwrites 409 disk changes when localApi writeFile is available', async () => {
  const { sync, editor, banner } = setupSync('my local edit', 'my local edit', 'different disk content');
  TypstVFS._localBaseSources['main.typ'] = 'initial base';
  const writes = [];
  TypstVFS.localApi = {
    async writeFile(path, content, opts) {
      writes.push({ path, content, opts });
      return { file: { path, hash: 'overwritten-hash' } };
    },
  };
  editor.syncToVFS = () => { TypstVFS.files['main.typ'].content = editor.rawSource; };
  sync.api.workspace = async () => ({
    files: [{ path: 'main.typ', kind: 'text', mime: 'text/plain', hash: 'stale-disk-hash' }],
  });
  const resolved = await sync.handleSaveConflict(new Error('conflict'), 'main.typ');
  assert.equal(resolved, true);
  assert.equal(banner.hidden, true);
  assert.equal(sync.conflict, null);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].content, 'my local edit');
  assert.equal(writes[0].opts.etag, '"new-hash"');
  assert.equal(TypstVFS._localETags['main.typ'], 'overwritten-hash');
  delete globalThis.document;
});
