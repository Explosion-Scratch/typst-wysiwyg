import { expect, test } from 'bun:test';
import { ProjectStore } from '../src/playground/projects.js';
import { exportAll, exportProject, importFiles } from '../src/playground/transfer.js';

function memoryStorage(limit = Infinity) {
  var items = new Map();
  return {
    get length() { return items.size; },
    key: (i) => Array.from(items.keys())[i] ?? null,
    getItem: (k) => items.get(k) ?? null,
    setItem: (k, v) => {
      var used = 0;
      items.forEach((value, key) => { if (key !== k) used += value.length; });
      if (used + v.length > limit) throw new Error('quota');
      items.set(k, v);
    },
    removeItem: (k) => { items.delete(k); },
  };
}

var picture = new Uint8Array([137, 80, 0, 255]);

test('a backup brings back every project beside the ones already there', async () => {
  var store = new ProjectStore(memoryStorage());
  var paper = store.create('Paper: draft', [{ path: 'main.typ', data: '= Hé' }, { path: 'img/a.png', data: picture }], { active: 'main.typ' });
  store.create('Paper: draft', [{ path: 'main.typ', data: '= Two' }]);
  store.putHistory(paper.id, { 'main.typ': { head: '= Hé', items: [{ t: 1 }] } });
  var backup = new File([await exportAll(store)], 'backup.zip');

  await importFiles(store, [backup]);
  expect(store.list().length).toBe(4);
  var other = new ProjectStore(memoryStorage());
  var added = await importFiles(other, [backup]);
  expect(added.map((p) => p.name).sort()).toEqual(['Paper: draft', 'Paper: draft 2']);
  var copy = added.find((p) => p.name === 'Paper: draft');
  expect(new TextDecoder().decode(other.readFile(copy.id, 'main.typ').data)).toBe('= Hé');
  expect(Array.from(other.readFile(copy.id, 'img/a.png').data)).toEqual(Array.from(picture));
  expect(other.fileMeta(copy.id, 'img/a.png').mime).toBe('image/png');
  expect(other.history(copy.id)['main.typ'].head).toBe('= Hé');
});

test('a project ZIP and loose files become projects', async () => {
  var store = new ProjectStore(memoryStorage());
  var one = store.create('One', [{ path: 'main.typ', data: 'a' }, { path: 'refs.bib', data: 'b' }]);
  await importFiles(store, [new File([await exportProject(store, one.id)], 'Thesis.zip'), new File(['c'], 'letter.typ')]);
  expect(store.list().map((p) => p.name).sort()).toEqual(['One', 'Thesis', 'letter']);
  await expect(importFiles(store, [new File(['x'], 'notes.txt')])).rejects.toThrow('no .typ file');
  store.remove(one.id);
  expect(store.paths(one.id)).toEqual([]);
});

test('a folder becomes one project, without the files of other tools', async () => {
  var store = new ProjectStore(memoryStorage());
  var at = (path) => ({ path: path, file: new File(['x'], path.split('/').pop()) });
  var added = await importFiles(store, ['Thesis/parts/a.typ', 'Thesis/thesis.typ', 'Thesis/old.zip', 'Thesis/.git/HEAD', 'Thesis/node_modules/b.typ'].map(at));
  expect(added.map((p) => [p.name, p.active])).toEqual([['Thesis', 'thesis.typ']]);
  expect(store.paths(added[0].id)).toEqual(['old.zip', 'parts/a.typ', 'thesis.typ']);
});

test('old versions make room for documents, and a project that does not fit leaves nothing', () => {
  var storage = memoryStorage(2000);
  var store = new ProjectStore(storage);
  var id = store.create('A', [{ path: 'main.typ', data: 'x' }]).id;
  store.putHistory(id, { 'main.typ': 'h'.repeat(1200) });
  expect(() => store.create('Big', [{ path: 'main.typ', data: 'y'.repeat(5000) }])).toThrow('no room');
  expect(store.list().map((p) => p.name)).toEqual(['A']);
  expect(store.history(id)['main.typ'].length).toBe(1200);
  store.putFile(id, 'main.typ', 'y'.repeat(1000));
  expect(store.history(id)).toEqual({});
});
