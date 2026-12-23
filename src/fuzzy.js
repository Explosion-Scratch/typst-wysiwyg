// Fuzzy matching in the style of VS Code's quick open: the typed characters
// must appear in order, not side by side, so "ptyp" finds "paper.typ". Of all
// the ways a query fits, the best one wins: runs of adjacent characters and
// characters that start a word count most.

function startBonus(text, j, nameStart) {
  if (j === 0 || j === nameStart) return 8;
  if (/[\s/\\._\-:(]/.test(text[j - 1])) return 5;
  if (/[a-z]/.test(text[j - 1]) && /[A-Z]/.test(text[j])) return 3;
  return 0;
}

// Returns { score, at } with the matched indexes of `text`, or null. In a path,
// `nameStart` is where the file name begins: matches there beat the folders'.
export function fuzzyMatch(query, text, nameStart = 0) {
  if (!query || query.length > text.length) return null;
  var chars = Array.from({ length: text.length }, function(_, j) { return text[j].toLowerCase(); });
  var wanted = query.toLowerCase();
  // prev[j]: best score with the previous query character matched at j.
  // cameFrom[i][j]: where that character sat, to walk the best match back.
  var prev = null;
  var cameFrom = [];
  for (var i = 0; i < wanted.length; i++) {
    var row = new Array(chars.length).fill(-1);
    var from = new Array(chars.length).fill(-1);
    var bestBefore = -1;
    for (var j = i; j < chars.length; j++) {
      if (i > 0 && j > 0 && prev[j - 1] >= 0 && (bestBefore < 0 || prev[j - 1] > prev[bestBefore])) bestBefore = j - 1;
      if (chars[j] !== wanted[i]) continue;
      var own = 1 + startBonus(text, j, nameStart) + (j >= nameStart ? 2 : 0);
      if (i === 0) {
        row[j] = own;
        continue;
      }
      if (bestBefore < 0) continue;
      var jumped = prev[bestBefore] + own;
      // A run earns its own bonus in place of the word-start one.
      var adjacent = prev[j - 1] < 0 ? -1 : prev[j - 1] + Math.max(own, 8 + (j >= nameStart ? 2 : 0));
      row[j] = Math.max(jumped, adjacent);
      from[j] = adjacent >= jumped ? j - 1 : bestBefore;
    }
    prev = row;
    cameFrom.push(from);
  }
  var end = -1;
  prev.forEach(function(s, j) { if (s >= 0 && (end < 0 || s > prev[end])) end = j; });
  if (end < 0) return null;
  var at = [];
  for (var k = wanted.length - 1, pos = end; k >= 0; pos = cameFrom[k][pos], k--) at.unshift(pos);
  return { score: prev[end], at: at };
}
