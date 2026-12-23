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
