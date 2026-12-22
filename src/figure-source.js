// Where the captions, image sizes and nested figures are in a piece of Typst
// code. Offsets are relative to the start of the code.

var cache = new Map();

export function figureParts(code) {
  var known = cache.get(code);
  if (known) return known;
  if (cache.size > 200) cache.clear();
  known = scan(code);
  cache.set(code, known);
  return known;
}

function scan(src) {
  var out = { figures: [], captions: [], images: [] };
  var stack = []; // open brackets, innermost last
  var markup = function() { return !stack.length || stack[stack.length - 1].ch === '['; };
  var i = 0;
  while (i < src.length) {
    var ch = src[i];
    if (ch === '\\' && markup()) { i += 2; continue; }
    if (src.startsWith('/*', i)) { i = after(src, '*/', i + 2); continue; }
    if (src.startsWith('//', i) && src[i - 1] !== ':') { i = after(src, '\n', i); continue; }
    if (ch === '`') {
      var ticks = /^`+/.exec(src.slice(i))[0];
      i = after(src, ticks, i + ticks.length);
      continue;
    }
    if (ch === '"' && !markup()) {
      i++;
      while (i < src.length && src[i] !== '"') i += src[i] === '\\' ? 2 : 1;
      i++;
      continue;
    }
    if (ch === '$') {
      i++;
      while (i < src.length && src[i] !== '$') i += src[i] === '\\' ? 2 : 1;
      i++;
      continue;
    }
    var word = /[A-Za-z_]/.test(ch) && !/[\w-]/.test(src[i - 1] || '') ? /^[\w-]+/.exec(src.slice(i))[0] : '';
    if (word) {
      var next = i + word.length;
      var code = !markup() || src[i - 1] === '#' || /#(?:\w+\.)+$/.test(src.slice(Math.max(0, i - 20), i));
      if (code && src[next] === '(') {
        var call = { ch: '(', name: word, start: i, open: next };
        if (word === 'figure' && src[i - 1] !== '.') out.figures.push(src[i - 1] === '#' ? i - 1 : i);
        if (word === 'image') {
          call.image = {
            start: src[i - 1] === '#' ? i - 1 : i,
            open: next,
            // A percentage is of the page's column only outside grids and such.
            nested: stack.some(function(s) { return s.ch === '(' && !/^(?:figure|align|pad|link)$/.test(s.name); }),
          };
        }
        stack.push(call);
        i = next + 1;
        continue;
      }
      var top = stack[stack.length - 1];
      if (word === 'caption' && top && top.ch === '(' && top.name === 'figure') {
        var body = /^\s*:\s*\[/.exec(src.slice(next));
        if (body) {
          i = next + body[0].length;
          stack.push({ ch: '[', caption: { figure: src[top.start - 1] === '#' ? top.start - 1 : top.start, start: i, end: i } });
          continue;
        }
      }
      i = next;
      continue;
    }
    if (ch === '(' && markup()) { i++; continue; }
    if (ch === '(' || ch === '[' || ch === '{') stack.push({ ch: ch, name: '' });
    else if (ch === ')' || ch === ']' || ch === '}') {
      if (!(ch === ')' && markup())) {
        var open = stack.pop();
        if (open && open.caption) { open.caption.end = i; out.captions.push(open.caption); }
        if (open && open.image) {
          open.image.close = i;
          Object.assign(open.image, sizes(src, open.image.open + 1, i));
          out.images.push(open.image);
        }
      }
    }
    i++;
  }
  out.images.sort(function(a, b) { return a.start - b.start; });
  out.captions.sort(function(a, b) { return a.start - b.start; });
  return out;
}

function after(src, what, from) {
  var at = src.indexOf(what, from);
  return at === -1 ? src.length : at + what.length;
}

// The `width` and `height` of an image: { start, end, num, unit }, with the
// range of the value; `fixed` when it is something else than one length.
function sizes(src, from, to) {
  var found = {};
  var depth = 0;
  var argStart = from;
  var take = function(end) {
    var m = /^(\s*(width|height)\s*:\s*)([\s\S]*?)\s*$/.exec(src.slice(argStart, end));
    if (!m) return;
    var size = { start: argStart + m[1].length, end: argStart + m[1].length + m[3].length };
    var value = /^(-?\d*\.?\d+)(%|pt|mm|cm|in|em)$/.exec(m[3]);
    if (value) { size.num = parseFloat(value[1]); size.unit = value[2]; }
    else if (m[3] !== 'auto') size.fixed = true;
    found[m[2]] = size;
  };
  for (var i = from; i < to; i++) {
    var ch = src[i];
    if (ch === '"') {
      i++;
      while (i < to && src[i] !== '"') i += src[i] === '\\' ? 2 : 1;
    } else if (/[([{]/.test(ch)) depth++;
    else if (/[)\]}]/.test(ch)) depth--;
    else if (ch === ',' && !depth) { take(i); argStart = i + 1; }
  }
  take(to);
  return found;
}

var STEPS = { '%': 1, pt: 1, mm: 1, cm: 0.1, 'in': 0.05, em: 0.1 };

// A size scaled by `factor`, in the unit it already has.
export function scaledSize(size, factor, fine) {
  var step = STEPS[size.unit] / (fine ? 10 : 1);
  var num = Math.max(step, Math.round(size.num * factor / step) * step);
  if (size.unit === '%') num = Math.min(100, num);
  return { num: +num.toFixed(3), unit: size.unit };
}

// The edits that give an image the size { width, height }, last first.
// A size that was not set before goes behind the other arguments.
export function imageSizeEdits(code, image, size) {
  var edits = [];
  ['width', 'height'].forEach(function(name) {
    if (!size[name]) return;
    var text = size[name].num + size[name].unit;
    if (image[name]) { edits.push({ start: image[name].start, end: image[name].end, text: text }); return; }
    var args = code.slice(image.open + 1, image.close).replace(/\s+$/, '');
    var at = image.open + 1 + args.length;
    edits.push({ start: at, end: at, text: (/,$/.test(args) ? ' ' : ', ') + name + ': ' + text });
  });
  return edits.sort(function(a, b) { return b.start - a.start; });
}

// The code with marks nobody sees around each caption, so that its place in
// the drawing can be found.
export function markCaptions(code) {
  var captions = figureParts(code).captions;
  var out = code;
  for (var i = captions.length - 1; i >= 0; i--) {
    var c = captions[i];
    out = out.slice(0, c.start) + mark(i, 0) + out.slice(c.start, c.end) + mark(i, 1) + out.slice(c.end);
  }
  return out;
}

function mark(index, end) {
  return '#box(width: 0pt, height: 0pt, stroke: 0.01pt + rgb(' + (index % 256) + ', ' + end + ', 7, 1))[];';
}
export function markColor(index, end) {
  return '#' + [index % 256, end, 7, 1].map(function(n) { return n.toString(16).padStart(2, '0'); }).join('');
}
