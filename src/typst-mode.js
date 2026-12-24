// Lightweight Typst lexical-mode scanner.
//
// Answers "what kind of syntax is the character at `offset` in?" so editor
// features (completions, highlighting decisions) can tell prose apart from
// code, math, strings, comments, and raw text. It follows Typst's own mode
// switching: `#` embeds a code expression in markup or math, `[...]` inside
// code is markup, `$...$` is math, and keyword statements (`#let`, `#set`,
// …) stay in code until the end of their line. It is deliberately a scanner,
// not a parser: unbalanced input degrades to the innermost open mode.

var KEYWORD_STATEMENTS = /^(let|set|show|import|include|if|for|while|context|return|break|continue)$/;

function isIdentStart(ch) {
  return /[A-Za-z_]/.test(ch || '');
}

function isIdentChar(ch) {
  return /[A-Za-z0-9_-]/.test(ch || '');
}

// Returns { mode, stack } where mode is one of
// 'markup' | 'code' | 'math' | 'string' | 'comment' | 'raw'.
// Math frames on the stack carry the offset of their opening `$` as `at`.
// `inEmbeddedExpr` is true right after `#ident…` in markup/math.
export function classifyTypstOffset(src, offset) {
  var limit = Math.max(0, Math.min(src.length, offset));
  var stack = [{ k: 'markup', close: null }];
  var i = 0;

  var top = function() { return stack[stack.length - 1]; };

  // After a `#` in markup or math: decide what is being embedded.
  var enterHash = function() {
    if (i + 1 >= limit) { stack.push({ k: 'expr' }); i = limit; return; }
    var next = src[i + 1];
    if (next === '{') { stack.push({ k: 'code', close: '}' }); i += 2; return; }
    if (next === '(') { stack.push({ k: 'code', close: ')' }); i += 2; return; }
    if (next === '[') { stack.push({ k: 'markup', close: ']' }); i += 2; return; }
    if (isIdentStart(next)) {
      var j = i + 1;
      while (j < limit && isIdentChar(src[j])) j++;
      // A trailing '-' belongs to the following text, not the identifier.
      while (j > i + 2 && j < limit && src[j - 1] === '-') j--;
      var word = src.slice(i + 1, j);
      i = j;
      if (KEYWORD_STATEMENTS.test(word)) stack.push({ k: 'code', close: '\n', line: true });
      else stack.push({ k: 'expr' });
      return;
    }
    i++;
  };

  var skipString = function() {
    // src[i] === '"'
    var j = i + 1;
    while (j < src.length) {
      if (src[j] === '\\') { j += 2; continue; }
      if (src[j] === '"') break;
      j++;
    }
    if (j >= limit) return false;
    i = j + 1;
    return true;
  };

  var skipComment = function() {
    if (src[i + 1] === '/') {
      var nl = src.indexOf('\n', i + 2);
      if (nl === -1 || nl >= limit) return false;
      i = nl;
      return true;
    }
    var end = src.indexOf('*/', i + 2);
    if (end === -1 || end + 2 > limit) return false;
    i = end + 2;
    return true;
  };

  while (i < limit) {
    var f = top();
    var ch = src[i];

    if (f.k === 'expr') {
      if (ch === '(') { stack.push({ k: 'code', close: ')' }); i++; continue; }
      if (ch === '[') { stack.push({ k: 'markup', close: ']' }); i++; continue; }
      if (ch === '.' && isIdentStart(src[i + 1])) {
        i++;
        while (i < limit && isIdentChar(src[i])) i++;
        continue;
      }
      stack.pop();
      continue;
    }

    if (f.k === 'markup') {
      if (ch === '\\') { i += 2; continue; }
      if (ch === '/' && (src[i + 1] === '/' || src[i + 1] === '*')) {
        // `https://…` is a link in markup, not a comment.
        if (src[i + 1] === '/' && /[A-Za-z]:$/.test(src.slice(Math.max(0, i - 8), i))) { i += 2; continue; }
        if (!skipComment()) return { mode: 'comment', stack: stack };
        continue;
      }
      if (ch === '`') {
        var ticks = 1;
        while (src[i + ticks] === '`') ticks++;
        var fence = '`'.repeat(ticks);
        if (ticks === 2) { i += 2; continue; } // empty raw ``
        var close = src.indexOf(fence, i + ticks);
        if (close === -1 || close + ticks > limit) return { mode: 'raw', stack: stack };
        i = close + ticks;
        continue;
      }
      if (ch === '$') { stack.push({ k: 'math', close: '$', at: i }); i++; continue; }
      if (ch === '#') { enterHash(); continue; }
      if (f.close === ']') {
        if (ch === '[') { stack.push({ k: 'markup', close: ']' }); i++; continue; }
        if (ch === ']') { stack.pop(); i++; continue; }
      }
      i++;
      continue;
    }

    if (f.k === 'math') {
      if (ch === '\\') { i += 2; continue; }
      if (ch === '"') {
        if (!skipString()) return { mode: 'string', inMath: true, stack: stack };
        continue;
      }
      if (ch === '/' && (src[i + 1] === '/' || src[i + 1] === '*')) {
        if (!skipComment()) return { mode: 'comment', stack: stack };
        continue;
      }
      if (ch === '$') { stack.pop(); i++; continue; }
      if (ch === '#') { enterHash(); continue; }
      i++;
      continue;
    }

    // code
    if (ch === '"') {
      if (!skipString()) return { mode: 'string', stack: stack };
      continue;
    }
    if (ch === '/' && (src[i + 1] === '/' || src[i + 1] === '*')) {
      if (!skipComment()) return { mode: 'comment', stack: stack };
      continue;
    }
    if (f.line && ch === '\n') { stack.pop(); i++; continue; }
    if (ch === f.close) { stack.pop(); i++; continue; }
    if (ch === '(') { stack.push({ k: 'code', close: ')' }); i++; continue; }
    if (ch === '{') { stack.push({ k: 'code', close: '}' }); i++; continue; }
    if (ch === '[') { stack.push({ k: 'markup', close: ']' }); i++; continue; }
    if (ch === '$') { stack.push({ k: 'math', close: '$', at: i }); i++; continue; }
    i++;
  }

  var t = top();
  return {
    mode: t.k === 'expr' ? 'code' : t.k,
    inEmbeddedExpr: t.k === 'expr',
    stack: stack,
  };
}

// Whether a "k" typed at `offset` completes the word "mk" in prose, which
// starts an equation.
export function completesMk(src, offset) {
  if (src[offset - 1] !== 'm') return false;
  if (/[\p{L}\p{N}_#@\\.-]/u.test(src[offset - 2] || '') || /[\p{L}\p{N}_]/u.test(src[offset] || '')) return false;
  return classifyTypstOffset(src, offset).mode === 'markup';
}

// ---------- Fences (```) ----------

function takesRaw(src, offset) {
  var mode = classifyTypstOffset(src, offset).mode;
  return mode === 'markup' || mode === 'code';
}

export function lineBefore(src, offset) {
  return src.slice(offset > 0 ? src.lastIndexOf('\n', offset - 1) + 1 : 0, offset);
}

// Whether a backtick typed at `offset` is the third of an opening fence, which
// brings its closing fence along.
export function opensFence(src, offset) {
  if (!/(?:^|[^`\\])``$/.test(lineBefore(src, offset))) return false;
  if (/[\p{L}\p{N}_`]/u.test(src[offset] || '')) return false;
  return takesRaw(src, offset - 2);
}

// The fences on either side of the caret in ```lang|```, or null.
export function fencePairAt(src, offset) {
  var line = lineBefore(src, offset);
  var open = /(`{3,})([^\s`]*)$/.exec(line);
  if (!open || !src.startsWith(open[1], offset) || src[offset + open[1].length] === '`') return null;
  if (!takesRaw(src, offset - open[0].length)) return null;
  return { ticks: open[1].length, lang: open[2], indent: line.match(/^\s*/)[0] };
}

// Whether a backtick typed at `offset` is one of the closing fence that is
// already there, on the line of the opening one.
export function closesFence(src, offset) {
  var line = lineBefore(src, offset);
  var m = /```[^`]*(`{0,2})$/.exec(line);
  if (!m) return false;
  var rest = 3 - m[1].length;
  if (!src.startsWith('`'.repeat(rest), offset) || src[offset + rest] === '`') return false;
  return takesRaw(src, offset - line.length + m.index);
}

// ---------- Code that is broken for the moment ----------

// What cannot be inside of parentheses or a string: a new statement or heading
// at the start of a line, or prose after a blank line.
var STARTS_ANEW = /\n(?=#(?:let|set|show|import|include)\b|={1,6} \S)|\n[ \t]*\n(?=\p{Lu}[\p{L}'’]* +\p{L}|[-+] \S)/gu;

function openFrames(at) {
  return at.stack.filter(function(frame) { return frame.close && frame.close !== '\n'; });
}

// Whether `code` ends within a string or brackets.
export function isUnclosed(code) {
  var at = classifyTypstOffset(code, code.length);
  return at.mode === 'string' || openFrames(at).length > 0;
}

// Whether the code from `start` to `end` took in what comes after it, as it
// does while a quote or a closing bracket is missing.
export function runsOn(src, start, end) {
  var text = src.slice(start, end);
  if (text.indexOf('\n') === -1) return false;
  var n = 0;
  // Content blocks can hold any number of statements; a few will tell.
  for (var m of text.matchAll(STARTS_ANEW)) {
    var mode = classifyTypstOffset(text, m.index + m[0].length).mode;
    if (mode === 'code' || mode === 'string') return true;
    if (++n === 3) break;
  }
  return false;
}

// The end of a broken statement: its line, and the indented ones below it.
function brokenEnd(src, start, limit) {
  var lineEnd = function(at) { var nl = src.indexOf('\n', at); return nl === -1 || nl > limit ? limit : nl; };
  var end = lineEnd(start);
  while (end < limit) {
    var next = lineEnd(end + 1);
    if (!/^(?:[ \t]+\S|[)\]}])/.test(src.slice(end + 1, next))) break;
    end = next;
  }
  return end;
}

// `end` is where the statement at `start` ends when its quotes and brackets are
// taken at their word. Returns that, or an earlier end when one is missing, so
// that the rest of the document stays as it is.
export function statementEnd(src, start, end, limit) {
  var isBroken = runsOn(src, start, end);
  if (!isBroken && end >= limit && src.slice(start, end).indexOf('\n') !== -1) isBroken = isUnclosed(src.slice(start, end));
  return isBroken ? Math.min(end, brokenEnd(src, start, limit)) : end;
}

// `source` with the quotes and brackets that its `statements` ({ start, text })
// lack, for colouring it. `toSource` takes offsets back to where they were.
export function closeStatements(source, statements) {
  var added = []; // { at, text }, in order
  statements.forEach(function(st) {
    if (!isUnclosed(st.text)) return;
    var text = st.text;
    if (classifyTypstOffset(text, text.length).mode === 'string') {
      // Before the brackets that end the line.
      var from = text.lastIndexOf('\n') + 1;
      var at = Math.max(from, text.length - /[\s),;\]}]*$/.exec(text.slice(from))[0].length);
      added.push({ at: st.start + at, text: '"' });
      text = text.slice(0, at) + '"' + text.slice(at);
    }
    var close = openFrames(classifyTypstOffset(text, text.length)).map(function(frame) { return frame.close; }).reverse().join('');
    if (close) added.push({ at: st.start + st.text.length, text: close });
  });
  var out = '';
  var pos = 0;
  added.forEach(function(a) { out += source.slice(pos, a.at) + a.text; pos = a.at; });
  return {
    source: out + source.slice(pos),
    toSource: function(offset) {
      for (var i = 0, shift = 0; i < added.length && added[i].at + shift < offset; i++) shift += Math.min(added[i].text.length, offset - added[i].at - shift);
      return offset - shift;
    },
  };
}
