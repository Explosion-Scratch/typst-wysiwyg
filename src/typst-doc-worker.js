// Full-document Typst compiler running off the main thread.
//
// The main thread keeps its own $typst instance for small inline snippets;
// this worker owns a second compiler with a persistent IncrementalServer and
// RenderSession for whole-document compiles, SVG rendering and page-break
// probes. Heavy documents (seconds per compile) therefore never freeze typing.
//
// Protocol: main posts {id, type, ...}; worker replies {id, ok, result|error}.
// Not all-in-one-lite: that entry assigns window.$typst, which throws in a worker.
import { $typst, TypstSnippet } from '@myriaddreamin/typst.ts/dist/esm/contrib/snippet.mjs';
import { CompileFormatEnum } from '@myriaddreamin/typst.ts/dist/esm/compiler.mjs';
import { FetchPackageRegistry, preloadRemoteFonts } from '@myriaddreamin/typst.ts/dist/esm/main.mjs';
import compilerWasmUrl from '@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm?url';
import rendererWasmUrl from '@myriaddreamin/typst-ts-renderer/pkg/typst_ts_renderer_bg.wasm?url';

import { carvePages, lastPageOf } from './svg-pages.js';

const packageBytes = new Map();
let localMode = false;
let incrServer = null;
let renderSession = null;
let sessionFresh = true;
let mergedCount = 0;

class MemoryAccessModel {
  constructor() {
    this.mTimes = new Map();
    this.mData = new Map();
  }
  insertFile(path, data, mtime) {
    this.mTimes.set(path, mtime);
    this.mData.set(path, data);
  }
  removeFile(path) {
    this.mTimes.delete(path);
    this.mData.delete(path);
  }
  getMTime(path) {
    return path.startsWith('/@memory/') ? this.mTimes.get(path) : undefined;
  }
  isFile() {
    return true;
  }
  getRealPath(path) {
    return path;
  }
  readAll(path) {
    return path.startsWith('/@memory/') ? this.mData.get(path) : undefined;
  }
}

class WorkerPackageRegistry extends FetchPackageRegistry {
  pullPackageData(spec) {
    const key = spec.namespace + '/' + spec.name + '@' + spec.version;
    const cached = packageBytes.get(key);
    if (cached) return cached;
    if (spec.namespace === 'preview' && localMode) {
      // Synchronous XHR is allowed (and harmless) inside a worker.
      try {
        const req = new XMLHttpRequest();
        req.responseType = 'arraybuffer';
        req.open('GET', '/api/packages/preview/' + encodeURIComponent(spec.name) + '/' + encodeURIComponent(spec.version), false);
        req.send(null);
        if (req.status === 200 && req.response) {
          const bytes = new Uint8Array(req.response);
          packageBytes.set(key, bytes);
          return bytes;
        }
      } catch (err) {
        console.warn('[typst-doc-worker] package fetch failed for @' + key + ':', err);
      }
      return undefined;
    }
    return super.pullPackageData(spec);
  }
}

async function init(msg) {
  localMode = Boolean(msg.localMode);
  for (const [key, bytes] of msg.packages || []) packageBytes.set(key, bytes);
  const access = new MemoryAccessModel();
  $typst.use(
    TypstSnippet.withAccessModel(access),
    TypstSnippet.withPackageRegistry(new WorkerPackageRegistry(access)),
  );
  $typst.setCompilerInitOptions({
    beforeBuild: [preloadRemoteFonts(msg.fontUrls || [], { assets: false })],
    getModule: () => compilerWasmUrl,
  });
  $typst.setRendererInitOptions({ getModule: () => rendererWasmUrl });

  const compiler = await $typst.getCompiler();
  const renderer = await $typst.getRenderer();
  // Both SDK helpers destroy their handle when the callback settles, so the
  // callbacks deliberately never settle: the handles live as long as the worker.
  await new Promise((resolve) => {
    compiler.withIncrementalServer(async (srv) => {
      incrServer = srv;
      resolve();
      await new Promise(() => {});
    });
  });
  await new Promise((resolve) => {
    renderer.runWithSession(async (session) => {
      renderSession = session;
      resolve();
      await new Promise(() => {});
    });
  });
  return { version: typeof compiler.version === 'function' ? compiler.version() : null };
}

async function syncFiles(msg) {
  const compiler = await $typst.getCompiler();
  for (const path of msg.removed || []) {
    try { await $typst.unmapShadow(path); } catch (_) {}
  }
  for (const f of msg.files || []) {
    if (typeof f.content === 'string') await compiler.addSource(f.path, f.content);
    else if (f.bytes) await $typst.mapShadow(f.path, f.bytes);
  }
  for (const [key, bytes] of msg.packages || []) packageBytes.set(key, bytes);
}

function rebaseIncremental() {
  try { incrServer && incrServer.reset(); } catch (_) {}
  try { renderSession && renderSession.reset && renderSession.reset(); } catch (_) {}
  sessionFresh = true;
  mergedCount = 0;
}

async function compileDoc(msg) {
  await syncFiles(msg);
  const compiler = await $typst.getCompiler();
  for (const s of msg.sources) await compiler.addSource(s.path, s.content);
  const t0 = performance.now();
  let compiled;
  try {
    compiled = await compiler.compile({
      mainFilePath: msg.mainPath,
      format: 'vector',
      diagnostics: 'full',
      incrementalServer: incrServer,
    });
  } catch (err) {
    if (!(Array.isArray(err) || (err && err.diagnostics))) rebaseIncremental();
    throw err;
  }
  const compileMs = performance.now() - t0;
  if (compiled && compiled.result && compiler.evictCache && (msg.seq % 25 === 0)) {
    try { await compiler.evictCache(30000); } catch (_) {}
  }
  const diagnostics = (compiled && compiled.diagnostics) || [];
  const vectorData = compiled && compiled.result;
  let svg = null;
  if (vectorData) {
    const action = sessionFresh ? 'reset' : 'merge';
    try {
      await renderSession.manipulateData({ action, data: vectorData });
      sessionFresh = false;
      svg = await renderSession.renderSvg({ format: 'vector', renderSession });
      if (action === 'merge' && ++mergedCount >= 20) rebaseIncremental();
      else if (action === 'reset') mergedCount = 0;
    } catch (err) {
      // Unknown state on both ends: the next compile packs a full document.
      rebaseIncremental();
      throw err;
    }
  }
  let pages = null;
  if (svg && svg.includes('<svg')) {
    try {
      pages = carvePages(svg, msg.pageWidthPt, msg.pageHeightPt);
    } catch (err) {
      console.warn('[typst-doc-worker] could not split pages:', err);
    }
  }
  return { svg, pages, diagnostics, compileMs };
}

// Compile and render a one-off document without touching the incremental state
// of the open one.
async function renderOnce(msg) {
  await syncFiles(msg);
  const compiler = await $typst.getCompiler();
  if (msg.sources) for (const s of msg.sources) await compiler.addSource(s.path, s.content);
  else await compiler.addSource(msg.mainPath, msg.source);
  try {
    const compiled = await compiler.compile({ mainFilePath: msg.mainPath, format: 'vector', diagnostics: 'full' });
    let svg = null;
    if (compiled && compiled.result) {
      const renderer = await $typst.getRenderer();
      svg = await renderer.runWithSession(async (session) => {
        await session.manipulateData({ action: 'reset', data: compiled.result });
        return await session.renderSvg({ format: 'vector', renderSession: session });
      });
      if (msg.lastPage) svg = lastPageOf(svg);
    }
    return { svg, diagnostics: (compiled && compiled.diagnostics) || [] };
  } finally {
    if (msg.after) for (const s of msg.after) await compiler.addSource(s.path, s.content);
    else try { await $typst.unmapShadow(msg.mainPath); } catch (_) {}
  }
}

async function makePdf(msg) {
  await syncFiles(msg);
  const compiler = await $typst.getCompiler();
  for (const s of msg.sources) await compiler.addSource(s.path, s.content);
  const compiled = await compiler.compile({ mainFilePath: msg.mainPath, format: CompileFormatEnum.pdf, diagnostics: 'full' });
  return { result: compiled && compiled.result, diagnostics: (compiled && compiled.diagnostics) || [], compileMs: 0 };
}

async function probe(msg) {
  const compiler = await $typst.getCompiler();
  for (const s of msg.sources) await compiler.addSource(s.path, s.content);
  try {
    return await compiler.runWithWorld({ mainFilePath: msg.mainPath }, async (world) => {
      await world.compile({ diagnostics: 'none' });
      return await world.query({ selector: '<__pb>', field: 'value' });
    });
  } finally {
    for (const s of msg.after) await compiler.addSource(s.path, s.content);
  }
}

async function reset() {
  const compiler = await $typst.getCompiler();
  await compiler.reset();
  try { await $typst.resetShadow(); } catch (_) {}
  rebaseIncremental();
}

const handlers = { init, sync: syncFiles, compile: compileDoc, render: renderOnce, pdf: makePdf, probe, reset };

// Serialize: the compiler is single-threaded and the incremental state must
// advance in order.
let chain = Promise.resolve();
self.onmessage = (event) => {
  const msg = event.data || {};
  chain = chain.then(async () => {
    try {
      const result = await handlers[msg.type](msg);
      self.postMessage({ id: msg.id, ok: true, result });
    } catch (err) {
      let error;
      if (Array.isArray(err)) error = { diagnostics: err };
      else if (err && Array.isArray(err.diagnostics)) error = { diagnostics: err.diagnostics, message: String(err.message || '') };
      else error = { message: err && err.message ? err.message : String(err) };
      try {
        self.postMessage({ id: msg.id, ok: false, error });
      } catch (_) {
        self.postMessage({ id: msg.id, ok: false, error: { message: String(err) } });
      }
    }
  });
};
