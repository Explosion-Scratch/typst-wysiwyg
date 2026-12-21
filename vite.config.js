import { defineConfig } from 'vite';

export default defineConfig({
  server: { host: '127.0.0.1', port: 8092 },
  preview: { host: '127.0.0.1', port: 8092 },
  define: {
    global: 'globalThis',
  },
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    exclude: [
      '@myriaddreamin/typst.ts',
      '@myriaddreamin/typst-ts-web-compiler',
      '@myriaddreamin/typst-ts-renderer',
    ],
  },
  assetsInclude: ['**/*.wasm'],
  build: {
    // Browsers with native light-dark(); otherwise the minifier rewrites it into
    // variables that ignore the color-scheme set on subtrees.
    cssTarget: ['chrome123', 'safari17.5', 'firefox120'],
    reportCompressedSize: false,
  },
});
