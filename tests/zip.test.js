import assert from 'node:assert/strict';
import test from 'node:test';
import { createZip, crc32 } from '../src/zip.js';

test('zip archives use valid CRC32 and ZIP directory records', async () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const zip = await createZip([{ name: 'chapters/main.typ', data: '= Hello\n' }]);
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  assert.equal(view.getUint32(0, true), 0x04034b50);
  const nameLength = view.getUint16(26, true);
  assert.equal(new TextDecoder().decode(zip.slice(30, 30 + nameLength)), 'chapters/main.typ');
  const centralOffset = view.getUint32(zip.length - 6, true);
  assert.equal(view.getUint32(centralOffset, true), 0x02014b50);
  assert.equal(view.getUint16(zip.length - 12, true), 1);
});
