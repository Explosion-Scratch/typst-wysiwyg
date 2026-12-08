import assert from 'node:assert/strict';
import test from 'node:test';
import { TypstVFS } from '../src/vfs.js';
import { TypstBidirectionalTranspiler } from '../src/transpiler.js';
import { TypstScopeEvaluator } from '../src/scope.js';

function resetVfs() {
  TypstVFS.activeFile = 'main.typ';
  TypstVFS.directoryHandle = null;
  TypstVFS.pendingDirectoryHandle = null;
  TypstVFS.directoryName = '';
  TypstVFS.directories = {};
  TypstVFS.files = {};
  TypstVFS._syncedSignatures = {};
  TypstVFS._nativeSignatures = {};
  TypstVFS._privateSignatures = {};
  TypstVFS._localETags = {};
  TypstVFS._localBaseSources = {};
  TypstVFS.localMode = false;
  TypstVFS.localApi = null;
  TypstVFS._tempFileSeq = 0;
  TypstVFS.initDefault();
}

function browserMocks({ picker, folderInput } = {}) {
  globalThis.window = picker === undefined ? {} : { showDirectoryPicker: picker };
  globalThis.document = {
    getElementById(id) {
      if (id === 'folderUploadInput') return folderInput || null;
      return null;
    },
  };
}

test('workspace paths resolve relative to the active file before root files', () => {
  resetVfs();
  TypstVFS.files = {
    'shared.typ': { name: 'shared.typ', kind: 'text', content: 'root' },
    'chapters/shared.typ': { name: 'chapters/shared.typ', kind: 'text', content: 'chapter' },
    'chapters/main.typ': { name: 'chapters/main.typ', kind: 'text', content: 'main' },
  };

  assert.equal(TypstVFS.normalizePath('./chapters/../main.typ'), 'main.typ');
  assert.equal(TypstVFS.getFile('shared.typ', 'chapters/main.typ').content, 'chapter');
  assert.equal(TypstVFS.getFile('../shared.typ', 'chapters/main.typ').content, 'root');
  assert.equal(TypstVFS.getFile('/shared.typ', 'chapters/main.typ').content, 'root');
  assert.equal(TypstVFS.getFile('missing.typ', 'chapters/main.typ'), null);
  assert.equal(TypstVFS.getFile('other/missing.typ', 'chapters/main.typ'), null);
  TypstVFS.files = {
    'main.typ': { name: 'main.typ', kind: 'text', content: 'main' },
    'archive/part.typ': { name: 'archive/part.typ', kind: 'text', content: 'archived' },
  };
  assert.equal(TypstVFS.getFile('part.typ', 'main.typ').content, 'archived');
  assert.equal(TypstVFS.getFile('part.typ', 'main.typ', false), null);
});

test('image synchronization signatures detect same-length content replacements', () => {
  resetVfs();
  const first = TypstVFS.getFileSignature({ kind: 'image', bytes: new Uint8Array([1, 2, 3, 4]) });
  const second = TypstVFS.getFileSignature({ kind: 'image', bytes: new Uint8Array([1, 2, 3, 5]) });
  assert.notEqual(first, second);

  TypstVFS._syncedSignatures['/image.png'] = first;
  TypstVFS.putFile('image.png', 'data:image/png;base64,AAAAAA==', 'image', null, 'image/png', new Uint8Array([1, 2, 3, 5]));
  assert.equal(TypstVFS._syncedSignatures['/image.png'], undefined);
});

test('temporary compiler paths avoid real workspace files', () => {
  resetVfs();
  TypstVFS.files['.__typst_snippet_1.typ'] = {
    name: '.__typst_snippet_1.typ',
    kind: 'text',
    content: 'real file',
  };

  const path = TypstVFS.createTempFilePath('main.typ', 'typst_snippet');

  assert.notEqual(path, '/.__typst_snippet_1.typ');
  assert.equal(TypstVFS.files['.__typst_snippet_1.typ'].content, 'real file');

  TypstVFS.files['chapters/.__pagebreak_probe_1.typ'] = {
    name: 'chapters/.__pagebreak_probe_1.typ',
    kind: 'text',
    content: 'nested real file',
  };
  const nestedPath = TypstVFS.createTempFilePath('chapters/main.typ', 'pagebreak_probe');
  assert.ok(nestedPath.startsWith('/chapters/'));
  assert.notEqual(nestedPath, '/chapters/.__pagebreak_probe_1.typ');
});

test('folder uploads preserve paths without the selected root directory', async () => {
  resetVfs();
  const files = [
    {
      name: 'main.typ',
      webkitRelativePath: 'project/main.typ',
      type: 'text/plain',
      text: async () => '#include "sections/part.typ"',
    },
    {
      name: 'part.typ',
      webkitRelativePath: 'project/sections/part.typ',
      type: 'text/plain',
      text: async () => '= Included section',
    },
    {
      name: 'ignored.typ',
      webkitRelativePath: 'project/node_modules/ignored.typ',
      type: 'text/plain',
      text: async () => 'ignored',
    },
  ];

  const originalMain = TypstVFS.files['main.typ'];
  const stagedFiles = {};
  const state = await TypstVFS.importFiles(files, stagedFiles);

  assert.equal(state.folderName, 'project');
  assert.equal(state.imported, 2);
  assert.equal(state.firstTyp, 'main.typ');
  assert.deepEqual(Object.keys(stagedFiles).sort(), ['main.typ', 'sections/part.typ']);
  assert.equal(TypstVFS.files['main.typ'], originalMain);
  assert.equal(TypstVFS.getFile('sections/part.typ', 'main.typ'), null);

  TypstVFS.replaceWorkspaceFiles(state, stagedFiles, { 'main.typ': originalMain });
  assert.deepEqual(Object.keys(TypstVFS.files).sort(), ['main.typ', 'sections/part.typ']);
  assert.equal(TypstVFS.getFile('sections/part.typ', 'main.typ').content, '= Included section');
});

test('missing native directory picker falls back to folder upload', async () => {
  resetVfs();
  let clicks = 0;
  browserMocks({
    folderInput: {
      value: 'stale',
      click() { clicks++; },
    },
  });

  try {
    await TypstVFS.openNativeDirectory();
    assert.equal(clicks, 1);
  } finally {
    delete globalThis.window;
    delete globalThis.document;
  }
});

test('native picker security errors fall back, but cancellation does not', async () => {
  resetVfs();
  let clicks = 0;
  const folderInput = { value: '', click() { clicks++; } };
  browserMocks({
    picker: async () => { throw Object.assign(new Error('blocked'), { name: 'SecurityError' }); },
    folderInput,
  });

  try {
    await TypstVFS.openNativeDirectory();
    assert.equal(clicks, 1);

    clicks = 0;
    window.showDirectoryPicker = async () => { throw Object.assign(new Error('cancelled'), { name: 'AbortError' }); };
    await TypstVFS.openNativeDirectory();
    assert.equal(clicks, 0);
  } finally {
    delete globalThis.window;
    delete globalThis.document;
  }
});

test('native folder loading selects main.typ without changing active file prematurely', async () => {
  resetVfs();
  TypstVFS.activeFile = 'old.typ';
  TypstVFS.files['old.typ'] = { name: 'old.typ', kind: 'text', content: 'old editor' };
  const originalMain = TypstVFS.files['main.typ'];
  const directory = {
    name: 'project',
    async *values() {
      yield {
        kind: 'file',
        name: 'main.typ',
        getFile: async () => ({
          name: 'main.typ',
          type: 'text/plain',
          text: async () => {
            assert.equal(TypstVFS.files['main.typ'], originalMain);
            return 'disk content';
          },
        }),
      };
    },
  };
  browserMocks({ picker: async () => directory });

  try {
    let loadedFile;
    await TypstVFS.openNativeDirectory((file) => { loadedFile = file; });
    assert.equal(loadedFile, 'main.typ');
    assert.equal(TypstVFS.activeFile, 'old.typ');
    assert.equal(TypstVFS.files['main.typ'].content, 'disk content');
    assert.equal(TypstVFS.files['old.typ'], undefined);
  } finally {
    delete globalThis.window;
    delete globalThis.document;
  }
});

test('replacing a folder removes stale files but keeps the active document when no Typst file exists', () => {
  resetVfs();
  TypstVFS.files['stale.typ'] = { name: 'stale.typ', kind: 'text', content: 'stale' };
  TypstVFS.files['asset.txt'] = { name: 'asset.txt', kind: 'text', content: 'asset' };
  TypstVFS.files['main.typ'].handle = { name: 'previous-folder-handle' };
  const previousFiles = Object.assign({}, TypstVFS.files);
  const stagedFiles = { 'asset.txt': TypstVFS.files['asset.txt'] };

  TypstVFS.replaceWorkspaceFiles({ paths: ['asset.txt'], firstTyp: null }, stagedFiles, previousFiles);

  assert.deepEqual(Object.keys(TypstVFS.files).sort(), ['asset.txt', 'main.typ']);
  assert.equal(TypstVFS.files['stale.typ'], undefined);
  assert.equal(TypstVFS.files['main.typ'].handle, null);
});

test('new nested files save through their native parent directory', async () => {
  resetVfs();
  const writes = [];
  TypstVFS.files['sections/new.typ'] = { name: 'sections/new.typ', kind: 'text', content: '' };
  TypstVFS.directoryHandle = {
    async getDirectoryHandle(name, options) {
      assert.equal(name, 'sections');
      assert.deepEqual(options, { create: true });
      return {
        async getFileHandle(fileName, options) {
          assert.equal(fileName, 'new.typ');
          assert.deepEqual(options, { create: true });
          return {
            async createWritable() {
              return {
                async write(content) { writes.push(content); },
                async close() {},
              };
            },
          };
        },
      };
    },
  };

  assert.equal(await TypstVFS.saveToNativeHandle('sections/new.typ', 'new content'), true);
  assert.deepEqual(writes, ['new content']);
});

test('new nested files create every native parent directory', async () => {
  resetVfs();
  const directories = {};
  const writes = [];
  function directory() {
    return {
      async getDirectoryHandle(name, options) {
        assert.deepEqual(options, { create: true });
        directories[name] = directories[name] || directory();
        return directories[name];
      },
      async getFileHandle(name, options) {
        if (!options || options.create !== true) throw Object.assign(new Error('missing'), { name: 'NotFoundError' });
        assert.deepEqual(options, { create: true });
        return {
          async createWritable() {
            return {
              async write(content) { writes.push(content); },
              async close() {},
            };
          },
        };
      },
    };
  }
  TypstVFS.directoryHandle = directory();

  await TypstVFS.createNativeFile('chapters/01/intro.typ', '= Intro');

  assert.ok(directories.chapters);
  assert.ok(directories['01']);
  assert.deepEqual(writes, ['= Intro']);
  assert.equal(TypstVFS.files['chapters/01/intro.typ'].content, '= Intro');
  assert.equal(TypstVFS.directories['chapters/01'], true);
});

test('file creation rolls back when no writable filesystem exists', async () => {
  resetVfs();
  await assert.rejects(() => TypstVFS.createNativeFile('nested/file.typ', '= No disk'), /No writable filesystem/);
  assert.equal(TypstVFS.files['nested/file.typ'], undefined);
  assert.equal(TypstVFS.directories.nested, undefined);
});

test('native file creation rejects collisions outside the VFS', async () => {
  resetVfs();
  TypstVFS.directoryHandle = {
    async getDirectoryHandle() { return this; },
    async getFileHandle() { return { name: 'external.typ' }; },
  };

  await assert.rejects(() => TypstVFS.createNativeFile('external.typ', '= Replace'), /already exists/);
  assert.equal(TypstVFS.files['external.typ'], undefined);
});

test('failed native rename never deletes the original file', async () => {
  resetVfs();
  let removals = 0;
  TypstVFS.files['old.typ'] = { name: 'old.typ', kind: 'text', content: '= Keep' };
  TypstVFS.directoryHandle = {
    async getDirectoryHandle() { return this; },
    async getFileHandle() {
      return {
        async createWritable() { throw new Error('disk full'); },
      };
    },
    async removeEntry() { removals++; },
  };

  await assert.rejects(() => TypstVFS.renameWorkspaceFile('old.typ', 'new.typ'), /disk full/);
  assert.equal(removals, 0);
  assert.equal(TypstVFS.files['old.typ'].content, '= Keep');
  assert.equal(TypstVFS.files['new.typ'], undefined);
});

test('renaming a file moves its native handle and preserves content', async () => {
  resetVfs();
  const moves = [];
  const handle = {
    async move(directory, name) { moves.push([directory, name]); },
  };
  TypstVFS.files['old.typ'] = { name: 'old.typ', kind: 'text', content: '= Keep', handle };
  TypstVFS.directoryHandle = {
    async getDirectoryHandle(name, options) {
      assert.equal(name, 'chapters');
      assert.deepEqual(options, { create: true });
      return { name };
    },
  };

  const renamed = await TypstVFS.renameWorkspaceFile('old.typ', 'chapters/new.typ');

  assert.equal(renamed, 'chapters/new.typ');
  assert.equal(TypstVFS.files['old.typ'], undefined);
  assert.equal(TypstVFS.files['chapters/new.typ'].content, '= Keep');
  assert.equal(TypstVFS.files['chapters/new.typ'].handle, handle);
  assert.deepEqual(moves, [[{ name: 'chapters' }, 'new.typ']]);
});

test('include targets support quoted, parenthesized, and shorthand paths', () => {
  const cases = [
    ['#include "sections/part.typ"', 'sections/part.typ'],
    ["#include 'sections/part.typ'", 'sections/part.typ'],
    ['#include("sections/part.typ")', 'sections/part.typ'],
    ['#include sections/part.typ', 'sections/part.typ'],
  ];

  for (const [source, expected] of cases) {
    const include = TypstBidirectionalTranspiler.matchIncludeAt(source, 0, source.length);
    assert.equal(include.path, expected);
  }
  assert.equal(TypstBidirectionalTranspiler.matchIncludeAt('#include-foo("x")', 0, 17), null);
});

test('hyphenated functions beginning with include remain normal function blocks', () => {
  const source = '#include-foo("x")\n';
  const nodes = TypstBidirectionalTranspiler.parseBlockRange(
    source,
    0,
    source.length,
    TypstScopeEvaluator.createScope(),
    [],
    [],
    [],
    [],
  );
  const node = nodes.find((item) => item.type === 'typst-wasm-block');

  assert.ok(node);
  assert.equal(node.fnName, 'include-foo');
  assert.equal(node.includePath, undefined);
});

test('include statements become renderable function blocks with a navigation target', () => {
  const source = '#include "sections/part.typ"\n';
  const nodes = TypstBidirectionalTranspiler.parseBlockRange(
    source,
    0,
    source.length,
    TypstScopeEvaluator.createScope(),
    [],
    [],
    [],
    [],
  );

  const includeNode = nodes.find((node) => node.type === 'typst-wasm-block');
  assert.ok(includeNode);
  assert.equal(includeNode.fnName, 'include');
  assert.equal(includeNode.includePath, 'sections/part.typ');
});

test('desktop workspaces load from the local API and save with ETags', async () => {
  resetVfs();
  const sources = {
    'main.typ': '= Main\n',
    'chapters/part.typ': '= Part\n',
  };
  const writes = [];
  const api = {
    async readFile(path) {
      return {
        data: new TextEncoder().encode(sources[path]),
        meta: { path, hash: 'hash-' + path, mime: 'text/plain' },
      };
    },
    async writeFile(path, content, options) {
      writes.push({ path, content, options });
      return { file: { path, hash: 'saved-' + path } };
    },
  };
  const active = await TypstVFS.loadLocalWorkspace({
    name: 'project',
    activeFile: 'main.typ',
    directories: ['chapters'],
    files: Object.keys(sources).map((path) => ({
      path,
      kind: 'text',
      mime: 'text/plain',
      hash: 'hash-' + path,
      size: sources[path].length,
      mtimeMs: 1,
    })),
  }, api);

  assert.equal(active, 'main.typ');
  assert.equal(TypstVFS.localMode, true);
  assert.equal(TypstVFS.files['chapters/part.typ'].content, '= Part\n');
  assert.equal(TypstVFS._localETags['main.typ'], 'hash-main.typ');

  TypstVFS.files['main.typ'].content = '= Updated\n';
  TypstVFS.markFileChanged('main.typ');
  const result = await TypstVFS.saveDirtyToFileSystem();

  assert.equal(result.failed, 0);
  assert.equal(result.native, true);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].path, 'main.typ');
  assert.equal(writes[0].content, '= Updated\n');
  assert.equal(writes[0].options.etag, '"hash-main.typ"');
  assert.equal(TypstVFS._localETags['main.typ'], 'saved-main.typ');
});

test('desktop file creation and rename use the local API', async () => {
  resetVfs();
  const calls = [];
  TypstVFS.localMode = true;
  TypstVFS.localApi = {
    async writeFile(path, content, options) {
      calls.push(['write', path, content, options]);
      return { file: { path, hash: 'new-hash' } };
    },
    async createDirectory(path) {
      calls.push(['mkdir', path]);
      return { revision: 2 };
    },
    async renameFile(from, to) {
      calls.push(['rename', from, to]);
      return { revision: 3 };
    },
  };

  await TypstVFS.createNativeFile('chapters/new.typ', '= New\n');
  await TypstVFS.createNativeFolder('empty/folder');
  assert.equal(await TypstVFS.renameWorkspaceFile('chapters/new.typ', 'chapters/renamed.typ'), 'chapters/renamed.typ');

  assert.equal(TypstVFS.files['chapters/new.typ'], undefined);
  assert.equal(TypstVFS.files['chapters/renamed.typ'].content, '= New\n');
  assert.equal(TypstVFS.directories['empty/folder'], true);
  assert.deepEqual(calls.map((call) => call[0]), ['write', 'mkdir', 'rename']);
});

test('concurrent edits during in-flight local save keep the file marked dirty', async () => {
  resetVfs();
  let resolveWrite;
  const api = {
    async readFile(path) {
      return { content: path === 'main.typ' ? '= Initial\n' : '' };
    },
    writeFile(path, content) {
      return new Promise((resolve) => {
        resolveWrite = () => resolve({ file: { path, hash: 'h2' } });
      });
    },
  };
  await TypstVFS.loadLocalWorkspace({
    name: 'project',
    activeFile: 'main.typ',
    directories: [],
    files: [{ path: 'main.typ', kind: 'text', mime: 'text/plain', hash: 'h1', size: 10, mtimeMs: 1 }],
  }, api);

  assert.equal(TypstVFS.hasDirtyFiles(), false);
  TypstVFS.files['main.typ'].content = '= Draft 1\n';
  TypstVFS.markFileChanged('main.typ');
  assert.equal(TypstVFS.hasDirtyFiles(), true);

  const savePromise = TypstVFS.saveDirtyToFileSystem();
  // User keeps typing while the previous HTTP write is still in flight.
  TypstVFS.files['main.typ'].content = '= Draft 2\n';
  TypstVFS.markFileChanged('main.typ');
  resolveWrite();
  await savePromise;

  assert.equal(TypstVFS.hasDirtyFiles(), true);
});
