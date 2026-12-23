// Myers diff over arrays of strings. Returns only the changed ranges, in
// order: { a0, a1, b0, b1 } means a[a0..a1) was replaced by b[b0..b1).

// Beyond this many single-item edits the two sides have little in common, so
// the differing middle is reported as one replacement.
var MAX_EDITS = 1000;

export function diffHunks(a, b, maxEdits) {
  var start = 0;
  var endA = a.length;
  var endB = b.length;
  while (start < endA && start < endB && a[start] === b[start]) start++;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  if (start === endA && start === endB) return [];

  var matches = start === endA || start === endB ? [] : matchMiddle(a, b, start, endA, endB, maxEdits || MAX_EDITS);
  var hunks = [];
  var x = start;
  var y = start;
  matches.concat([[endA, endB]]).forEach(function(m) {
    if (m[0] > x || m[1] > y) hunks.push({ a0: x, a1: m[0], b0: y, b1: m[1] });
    x = m[0] + 1;
    y = m[1] + 1;
  });
  return hunks;
}

// Matching index pairs inside a[start..endA) and b[start..endB).
function matchMiddle(a, b, start, endA, endB, maxEdits) {
  var n = endA - start;
  var m = endB - start;
  var max = Math.min(maxEdits, n + m);
  var off = max + 1;
  var v = new Int32Array(2 * max + 3);
  var trace = [];
  for (var d = 0; d <= max; d++) {
    // Only the diagonals this round can read.
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (var k = -d; k <= d; k += 2) {
      var x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      var y = x - k;
      while (x < n && y < m && a[start + x] === b[start + y]) { x++; y++; }
      v[off + k] = x;
      if (x >= n && y >= m) return backtrack(trace, d, n, m, start);
    }
  }
  return [];
}

function backtrack(trace, d, x, y, start) {
  var pairs = [];
  for (; d >= 0; d--) {
    var prevX = 0;
    var prevY = 0;
    if (d > 0) {
      var v = trace[d];
      var k = x - y;
      var off = d + 1;
      var prevK = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? k + 1 : k - 1;
      prevX = v[off + prevK];
      prevY = prevX - prevK;
    }
    while (x > prevX && y > prevY) {
      x--;
      y--;
      pairs.push([start + x, start + y]);
    }
    x = prevX;
    y = prevY;
  }
  return pairs.reverse();
}

// Number of words added and removed between two texts.
export function wordStats(oldText, newText) {
  var a = oldText.split(/\s+/).filter(Boolean);
  var b = newText.split(/\s+/).filter(Boolean);
  return diffHunks(a, b).reduce(function(sum, h) {
    return { added: sum.added + h.b1 - h.b0, removed: sum.removed + h.a1 - h.a0 };
  }, { added: 0, removed: 0 });
}
