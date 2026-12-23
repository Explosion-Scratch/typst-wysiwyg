import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { singleFile } from './scripts/single-file.js';

// /api/spell as in spell.go, for the dev and preview servers.
function spellCheck(req, res) {
  const fail = (status) => { res.statusCode = status; res.end(); };
  // Requiring JSON makes browsers ask before another site can post here.
  if (req.method !== 'POST' || !/^application\/json/.test(req.headers['content-type'] || '')) return fail(405);
  if (process.platform !== 'darwin') return fail(501);
  let body = '';
  req.setEncoding('utf8');
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > 1 << 20) req.destroy();
  });
  req.on('end', () => {
    const script = fileURLToPath(new URL('./spellcheck.jxa.js', import.meta.url));
    const child = execFile('/usr/bin/osascript', ['-l', 'JavaScript', script], { timeout: 20000, maxBuffer: 1 << 22 }, (err, out) => {
      if (err) return fail(502);
      res.setHeader('Content-Type', 'application/json');
      res.end(out);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(body);
  });
}

// `--mode playground` is the editor without a server, as one HTML file.
const playgroundPage = {
  name: 'playground-page',
  transformIndexHtml: {
    order: 'pre',
    handler: (html) => html
      .replace('/src/main.js', '/src/playground/main.js')
      .replace(/<title>[^<]*/, '<title>Typst Playground'),
  },
};

export default defineConfig(({ mode }) => {
  const playground = mode === 'playground';
  return {
    plugins: [playground && playgroundPage, playground && singleFile('typst-playground.html'), {
      name: 'spell-check',
      configureServer(server) { server.middlewares.use('/api/spell', spellCheck); },
      configurePreviewServer(server) { server.middlewares.use('/api/spell', spellCheck); },
    }],
    server: { host: '127.0.0.1', port: 8092 },
    preview: { host: '127.0.0.1', port: 8092 },
    define: {
      global: 'globalThis',
    },
    worker: {
      format: playground ? 'iife' : 'es',
      ...(playground && { rolldownOptions: { output: { codeSplitting: false } } }),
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
      ...(playground && {
        outDir: 'dist-playground',
        copyPublicDir: false,
        cssCodeSplit: false,
        assetsInlineLimit: 0,
        rolldownOptions: { output: { codeSplitting: false } },
      }),
      // Browsers with native light-dark(); otherwise the minifier rewrites it into
      // variables that ignore the color-scheme set on subtrees.
      cssTarget: ['chrome123', 'safari17.5', 'firefox120'],
      reportCompressedSize: false,
    },
  };
});
