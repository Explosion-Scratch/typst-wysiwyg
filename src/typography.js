// What Typst prints for the shorthands of plain text: curly quotes, dashes,
// ellipses and non-breaking spaces. The result has as many characters as the
// source, so positions in it are still positions in the source; characters
// that print nothing become zero-width spaces.

var ZERO = '\u200b';

// `before` is the character in front of the text, '' at the start of a line.
// `collapse` also makes one space out of several, as Typst does.
export function typographic(text, before, quotes, collapse) {
  if (collapse) {
    text = text.replace(/ {2,}/g, function(m) { return ' ' + ZERO.repeat(m.length - 1); });
    if (/\s/.test(before) && text[0] === ' ') text = ZERO + text.slice(1);
  }
  if (!/["'~\-.]/.test(text)) return text;
  return text.replace(/---?|\.\.\.|["'~]|-(?=\d)/g, function(m, at) {
    var prev = at ? text[at - 1] : before;
    if (at === 0 && before === '\\') return m;
    if (m === '--') return '\u2013' + ZERO;
    if (m === '---') return '\u2014' + ZERO + ZERO;
    if (m === '...') return '\u2026' + ZERO + ZERO;
    if (m === '~') return '\u00a0';
    if (m === '-') return !prev || /[\s([]/.test(prev) ? '\u2212' : m;
    if (!quotes) return m;
    var opens = !prev || /[\s([{\u2013\u2014\-/]/.test(prev);
    if (m === '"') return opens ? '\u201c' : '\u201d';
    return opens ? '\u2018' : '\u2019';
  });
}
