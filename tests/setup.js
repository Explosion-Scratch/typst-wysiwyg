// This part of typst.ts puts itself on `window` when it loads. It is loaded
// here, so that no test depends on which one ran before it.
const hadWindow = 'window' in globalThis;
if (!hadWindow) globalThis.window = globalThis;
await import('@myriaddreamin/typst.ts/dist/esm/contrib/all-in-one-lite.mjs');
if (!hadWindow) delete globalThis.window;
