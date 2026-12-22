import { expect, test } from 'bun:test';
import { DraftWorkspaceAPI } from '../src/draft-api.js';

function memoryStorage() {
  var items = new Map();
  return {
    get length() { return items.size; },
    key: (i) => Array.from(items.keys())[i] ?? null,
    getItem: (k) => items.get(k) ?? null,
    setItem: (k, v) => { items.set(k, v); },
    removeItem: (k) => { items.delete(k); },
  };
}

test('edits stay in storage and are laid over the folder', async () => {
  var storage = memoryStorage();
  var api = new DraftWorkspaceAPI('tab', '/paper', storage);
  api.onDisk.set('main.typ', { meta: { path: 'main.typ', hash: 'disk' }, text: 'old' });
  await api.writeFile('main.typ', 'new');
  await api.writeFile('parts/pic.png', new Uint8Array([0, 1, 255]));
  await api.renameFile('main.typ', 'paper.typ');

  // A later visit.
  api = new DraftWorkspaceAPI('tab', '/paper', storage);
  var shown = api.overlay({ files: [{ path: 'main.typ', hash: 'disk' }, { path: 'refs.bib', hash: 'x' }], directories: [] });
  expect(shown.files.map((f) => f.path).sort()).toEqual(['paper.typ', 'parts/pic.png', 'refs.bib']);
  expect(shown.directories).toEqual(['parts']);
  expect(new TextDecoder().decode((await api.readFile('paper.typ')).data)).toBe('new');
  expect(Array.from((await api.readFile('parts/pic.png')).data)).toEqual([0, 1, 255]);

  // Another folder has its own edits.
  expect(new DraftWorkspaceAPI('tab', '/other', storage).draftPaths()).toEqual([]);
  api.discardAll();
  await api.writeFile('main.typ', 'closing page');
  expect(api.draftPaths()).toEqual([]);
});

test('text put back as it is on disk is no edit', async () => {
  var api = new DraftWorkspaceAPI('tab', '/paper', memoryStorage());
  api.onDisk.set('main.typ', { meta: { path: 'main.typ', hash: 'disk' }, text: 'old' });
  await api.writeFile('main.typ', 'new');
  expect(api.draftPaths()).toEqual(['main.typ']);
  expect((await api.writeFile('main.typ', 'old')).file.hash).toBe('disk');
  expect(api.draftPaths()).toEqual([]);
});
