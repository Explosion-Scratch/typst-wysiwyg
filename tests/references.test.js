import test from 'node:test';
import assert from 'node:assert/strict';

import { TypstVFS } from '../src/vfs.js';
import { describeReference, getReferenceIndex, lookupReference, setCompiledLabels } from '../src/references.js';

test('labels come from the compiled document once there is one', () => {
  const files = TypstVFS.files;
  const active = TypstVFS.activeFile;
  const src = '= Intro <intro>\n#raw("<fake>")\n';
  TypstVFS.files = { 'main.typ': { content: src }, 'refs.bib': { content: '@book{weber,\n title = {Economy},\n}' } };
  TypstVFS.activeFile = 'main.typ';
  try {
    setCompiledLabels(null);
    assert.deepEqual(getReferenceIndex(src).entries.map((e) => e.key), ['intro', 'fake', 'weber']);
    setCompiledLabels([
      { label: 'intro', type: 'heading', name: '', title: 'Intro' },
      { label: 'tab-1', type: 'figure', name: 'Table', title: 'Made  by code' },
    ]);
    assert.deepEqual(getReferenceIndex(src).entries.map((e) => e.key), ['intro', 'tab-1', 'weber']);
    assert.equal(lookupReference('intro', src).file, 'main.typ');
    assert.equal(describeReference(lookupReference('tab-1', src)), 'Table: Made by code');
  } finally {
    setCompiledLabels(null);
    TypstVFS.files = files;
    TypstVFS.activeFile = active;
  }
});
