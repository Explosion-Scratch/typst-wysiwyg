import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { $typst, TypstSnippet } from '@myriaddreamin/typst.ts/dist/esm/contrib/snippet.mjs';
import { FetchPackageRegistry } from '@myriaddreamin/typst.ts/dist/esm/main.mjs';
import { MemoryAccessModel } from '@myriaddreamin/typst.ts/dist/esm/fs/memory.mjs';
import { TypstBidirectionalTranspiler } from '../src/transpiler.js';

const root = new URL('..', import.meta.url);
const sample = readFileSync(new URL('src/playground/sample.typ', root), 'utf8');

test('the sample shows a diagram, pseudocode, a table and a callout as blocks to edit', () => {
  const { astNodes } = TypstBidirectionalTranspiler.compile(sample, [], null);
  const kinds = astNodes.map((node) => node.fnName || node.type);
  for (const kind of ['figure', 'pseudocode-list', 'table-block', 'rect', 'codeblock', 'block-math', 'list-item']) {
    expect(kinds).toContain(kind);
  }
  expect(astNodes.filter((node) => node.healed || node.incomplete)).toEqual([]);
  expect(sample).toMatch(/@preview\/fletcher:.*diagram/);
  expect(sample).toMatch(/@preview\/lovelace:.*pseudocode-list/);
});

const isOnline = await fetch('https://packages.typst.org/preview/index.json', { method: 'HEAD', signal: AbortSignal.timeout(5000) })
  .then((res) => res.ok, () => false);

// The packages have to work with the version of Typst that the playground has.
test.skipIf(!isOnline)('the sample compiles in the compiler of the playground', async () => {
  // The compiler cannot wait for a package.
  class Registry extends FetchPackageRegistry {
    pullPackageData(spec) {
      const got = Bun.spawnSync(['curl', '-fsSL', '--max-time', '30', this.resolvePath(spec)]);
      return got.success ? new Uint8Array(got.stdout) : undefined;
    }
  }
  const access = new MemoryAccessModel();
  $typst.use(
    TypstSnippet.withAccessModel(access),
    TypstSnippet.withPackageRegistry(new Registry(access)),
    TypstSnippet.disableDefaultFontAssets(),
    TypstSnippet.preloadFonts(['LibertinusSerif-Regular.otf', 'NewCMMath-Regular.otf', 'DejaVuSansMono.ttf']
      .map((name) => new Uint8Array(readFileSync(new URL('public/fonts/' + name, root))))),
  );
  const wasm = import.meta.resolve('@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm');
  $typst.setCompilerInitOptions({ getModule: () => readFileSync(new URL(wasm)) });
  const pdf = await $typst.pdf({ mainContent: sample });
  expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe('%PDF-');
}, 120000);
