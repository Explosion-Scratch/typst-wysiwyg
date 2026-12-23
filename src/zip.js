var crcTable = new Uint32Array(256);
for (var n = 0; n < 256; n++) {
  var c = n;
  for (var k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  crcTable[n] = c >>> 0;
}

function crc32(bytes) {
  var crc = 0xffffffff;
  for (var i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDate(date) {
  var year = Math.max(1980, date.getFullYear());
  return ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
}

function dosTime(date) {
  return (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
}

async function compressDeflate(bytes) {
  if (typeof CompressionStream === 'undefined') return { data: bytes, method: 0 };
  var compressed = await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer();
  return { data: new Uint8Array(compressed), method: 8 };
}

async function createZip(entries) {
  var encoder = new TextEncoder();
  var now = new Date();
  var time = dosTime(now);
  var date = dosDate(now);
  var locals = [];
  var central = [];
  var offset = 0;

  for (var i = 0; i < entries.length; i++) {
    var entry = entries[i];
    var nameBytes = encoder.encode(entry.name.replace(/^\/+/, ''));
    var source = typeof entry.data === 'string' ? encoder.encode(entry.data) : entry.data;
    var compressed = await compressDeflate(source);
    var checksum = crc32(source);
    var flags = 0x0800;
    var local = new Uint8Array(30 + nameBytes.length);
    var lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, flags, true);
    lv.setUint16(8, compressed.method, true);
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, compressed.data.length, true);
    lv.setUint32(22, source.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    locals.push(local, compressed.data);

    var dir = new Uint8Array(46 + nameBytes.length);
    var dv = new DataView(dir.buffer);
    dv.setUint32(0, 0x02014b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint16(6, 20, true);
    dv.setUint16(8, flags, true);
    dv.setUint16(10, compressed.method, true);
    dv.setUint16(12, time, true);
    dv.setUint16(14, date, true);
    dv.setUint32(16, checksum, true);
    dv.setUint32(20, compressed.data.length, true);
    dv.setUint32(24, source.length, true);
    dv.setUint16(28, nameBytes.length, true);
    dv.setUint32(42, offset, true);
    dir.set(nameBytes, 46);
    central.push(dir);
    offset += local.length + compressed.data.length;
  }

  var centralSize = central.reduce(function(total, part) { return total + part.length; }, 0);
  var end = new Uint8Array(22);
  var ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  var output = new Uint8Array(offset + centralSize + end.length);
  var cursor = 0;
  for (var p = 0; p < locals.length; p++) {
    output.set(locals[p], cursor);
    cursor += locals[p].length;
  }
  for (var q = 0; q < central.length; q++) {
    output.set(central[q], cursor);
    cursor += central[q].length;
  }
  output.set(end, cursor);
  return output;
}

// The files in a ZIP as { name, data }, read from its central directory.
async function readZip(bytes) {
  var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  var end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('This is not a ZIP file.');
  var count = view.getUint16(end + 10, true);
  var at = view.getUint32(end + 16, true);
  var files = [];
  for (var i = 0; i < count; i++) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) throw new Error('This ZIP file is damaged.');
    var method = view.getUint16(at + 10, true);
    var size = view.getUint32(at + 20, true);
    var nameLength = view.getUint16(at + 28, true);
    var local = view.getUint32(at + 42, true);
    var name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    if (view.getUint16(at + 8, true) & 1) throw new Error('This ZIP file is encrypted.');
    if (method !== 0 && method !== 8) throw new Error('This ZIP file uses an unsupported compression.');
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    if (name.endsWith('/')) continue;
    var start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    var data = bytes.slice(start, start + size);
    if (method === 8) {
      data = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    }
    files.push({ name: name, data: data });
  }
  return files;
}

export { createZip, readZip, crc32 };
