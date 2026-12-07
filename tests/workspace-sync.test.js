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

test('external changes do not overwrite dirty source after session mirroring', async () => {
  const { sync, editor, banner } = setupSync('dirty editor', 'dirty editor', 'external disk');
  TypstVFS._localBaseSources['main.typ'] = 'disk';
  await sync.applyFile({ path: 'main.typ', kind: 'text', mime: 'text/plain', hash: 'new-hash', type: 'changed' });
  assert.equal(banner.hidden, false);
  assert.equal(editor.rawSource, 'dirty editor');
  assert.equal(editor.status, 'Changed on disk');
  assert.equal(sync.conflict.change.hash, 'new-hash');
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
