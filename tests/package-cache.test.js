import assert from 'node:assert/strict';
import test from 'node:test';
import { packageKey, scanPackageSpecs } from '../src/package-specs.js';
import { EditorDefaults } from '../src/config.js';

test('package scanning finds preview imports across text files and deduplicates them', () => {
  const files = {
    'main.typ': {
      kind: 'text',
      content: '#import "@preview/lovelace:0.3.0": *\n#import("@preview/fletcher:0.5.8") as fletcher',
    },
    'chapters/part.typ': {
      kind: 'text',
      content: '#import "@preview/lovelace:0.3.0": *',
    },
    'image.png': { kind: 'image', content: 'data:image/png;base64,AAAA' },
    'binary.bin': { kind: 'binary', content: '@preview/ignored:1.0.0' },
  };
  const specs = scanPackageSpecs(files);
  assert.deepEqual(specs.map(packageKey).sort(), ['preview/fletcher@0.5.8', 'preview/lovelace@0.3.0']);
});

test('the starter document compiles without external packages', () => {
  assert.equal(EditorDefaults.initialSource.includes('@preview/'), false);
  assert.equal(EditorDefaults.initialSource.includes('#import '), false);
});

test('package scanning ignores malformed and non-preview specs', () => {
  const specs = scanPackageSpecs({
    'main.typ': {
      kind: 'text',
      content: '@preview/good:1.2.3 @preview/bad:latest @local/good:1.0.0 @preview/../bad:1.0.0',
    },
  });
  assert.deepEqual(specs, [{ namespace: 'preview', name: 'good', version: '1.2.3' }]);
});
