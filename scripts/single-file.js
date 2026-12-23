// Packs a finished build into one HTML file that works without a server, also
// when opened from disk. src/playground/boot.js unpacks it in the browser.
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { gzipSync } from 'node:zlib';

const TYPES = { js: 'text/javascript', css: 'text/css', wasm: 'application/wasm', otf: 'font/otf', ttf: 'font/ttf' };

export function singleFile(outputName) {
  let root;
  let outDir;
  return {
    name: 'single-file',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      root = config.root;
      outDir = join(root, config.build.outDir);
    },
    async writeBundle() {
      let html = await readFile(join(outDir, 'index.html'), 'utf8');
      let app = '';
      let style = '';
      html = html
        .replace(/<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/, (_tag, src) => { app = basename(src); return ''; })
        .replace(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/, (_tag, href) => { style = basename(href); return ''; });
      if (!app || !style) throw new Error('single-file: the build has no entry script or stylesheet.');

      const assets = join(outDir, 'assets');
      const fonts = join(root, 'public/fonts');
      const files = [
        ...(await readdir(assets)).map((name) => join(assets, name)),
        ...(await readdir(fonts)).map((name) => join(fonts, name)),
      ].filter((file) => TYPES[file.split('.').pop()]);
      const packed = await Promise.all(files.map(async (file) =>
        `<script type="text/plain" data-asset="${basename(file)}" data-type="${TYPES[file.split('.').pop()]}">${gzipSync(await readFile(file), { level: 9 }).toString('base64')}</script>`));

      const theme = await readFile(join(root, 'public/theme.js'), 'utf8');
      const boot = await readFile(join(root, 'src/playground/boot.js'), 'utf8');
      html = html
        .replace('<html ', () => `<html data-app="${app}" data-style="${style}" `)
        .replace(/<script src="\/theme\.js"><\/script>/, () => `<script>${theme}</script><style>html:not([data-ready]) body { display: none; }</style>`)
        .replace('</body>', () => `${packed.join('\n')}\n<script>${boot}</script>\n</body>`);
      await rm(outDir, { recursive: true });
      await mkdir(outDir);
      await writeFile(join(outDir, outputName), html);
    },
  };
}
