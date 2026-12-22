import { stripSvgFileUris } from './wasm-svg-utils.js';

// Splits the renderer's SVG of a whole document into its pages. It reads every
// tag, so the document worker runs it when there is one.
//
// Returns { prefix, heads, bodies, widthPt, heightPt }: page n is
// heads[n] + prefix + bodies[n]. The prefix (glyphs, styles) is shared, and
// sending it once is far cheaper than sending it with every page. Null when
// the text does not look as expected.
export function carvePages(source, defaultW, defaultH) {
  var svgStr = stripSvgFileUris(source);
  var size = { prefix: '', heads: [], bodies: [], widthPt: 0, heightPt: 0 };
  var whole = function(svg) {
    size.heads.push('');
    size.bodies.push(svg);
    return size;
  };

  var rootOpenEnd = svgStr.indexOf('>', svgStr.indexOf('<svg'));
  var rootOpen = svgStr.slice(svgStr.indexOf('<svg'), rootOpenEnd + 1);
  if (!rootOpenEnd || rootOpen.indexOf('typst-doc') === -1) return null;

  var rootClose = svgStr.lastIndexOf('</svg>');
  if (rootClose < rootOpenEnd) return null;

  var vbMatch = rootOpen.match(/viewBox="([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)"/);
  var rootVbW = vbMatch ? parseFloat(vbMatch[3]) : defaultW;
  var rootVbH = vbMatch ? parseFloat(vbMatch[4]) : defaultH;

  var topLevel = [];
  var sharedStyles = [];
  var tagRe = /<(\/?)([a-zA-Z][\w:.-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;
  var depth = 0;
  var m;
  while ((m = tagRe.exec(svgStr)) !== null) {
    if (m.index >= rootClose) break;
    if (m[2] === 'svg') continue;
    // Raw-text script and style contents can confuse tag-boundary tracking;
    // skip them while retaining top-level styles as shared document prolog.
    // Scripts are intentionally excluded, matching the DOM extractor.
    if (m[1] !== '/' && m[4] !== '/' && (m[2] === 'script' || m[2] === 'style')) {
      var rawClose = svgStr.indexOf('</' + m[2] + '>', m.index + m[0].length);
      if (rawClose === -1) return null;
      if (depth === 0 && m[2] === 'style') {
        sharedStyles.push(svgStr.slice(m.index, rawClose + m[2].length + 3));
      }
      tagRe.lastIndex = rawClose + m[2].length + 3;
      continue;
    }
    if (m[1] === '/' && (m[2] === 'script' || m[2] === 'style')) {
      tagRe.lastIndex = m.index + m[0].length;
      continue;
    }
    var isClose = m[1] === '/';
    var isSelfClose = m[4] === '/';
    if (isClose) {
      depth--;
      if (depth === 0) {
        var node = topLevel[topLevel.length - 1];
        if (node) node.end = m.index + m[0].length;
      }
      if (depth < 0) depth = 0;
    } else if (!isSelfClose) {
      if (depth === 0) topLevel.push({ start: m.index, end: -1, openTag: m[0] });
      depth++;
    }
  }
  if (topLevel.length === 0) return null;
  for (var t = 0; t < topLevel.length; t++) {
    if (topLevel[t].end === -1) return null;
  }

  var ensuredSvg = svgStr.indexOf('xmlns:xlink') === -1
    ? svgStr.replace('<svg ', '<svg xmlns:xlink="http://www.w3.org/1999/xlink" ')
    : svgStr;

  var pageNodes = [];
  var shared = sharedStyles.slice();
  for (var i = 0; i < topLevel.length; i++) {
    var nd = topLevel[i];
    if (/^<g[\s>]/.test(nd.openTag) && nd.openTag.indexOf('typst-page') !== -1) pageNodes.push(nd);
    else shared.push(svgStr.slice(nd.start, nd.end));
  }

  if (pageNodes.length === 0) {
    if (!isNaN(rootVbW) && rootVbW > 50) size.widthPt = rootVbW;
    if (!isNaN(rootVbH) && rootVbH > 50) size.heightPt = rootVbH;
    return whole(ensuredSvg);
  }

  var xlink = rootOpen.indexOf('xmlns:xlink') === -1
    ? ' xmlns:xlink="http://www.w3.org/1999/xlink"'
    : '';

  if (pageNodes.length === 1) {
    var pg0 = pageNodes[0];
    var m0 = pg0.openTag.match(/data-page-width="([\d.]+)"/);
    var m1 = pg0.openTag.match(/data-page-height="([\d.]+)"/);
    var pw0 = m0 ? parseFloat(m0[1]) : rootVbW;
    var ph0 = m1 ? parseFloat(m1[1]) : rootVbH;
    if (!isNaN(pw0) && pw0 > 50) size.widthPt = pw0;
    if (!isNaN(ph0) && ph0 > 50) size.heightPt = ph0;
    return whole(ensuredSvg);
  }

  var yOffsets = [];
  for (var p = 0; p < pageNodes.length; p++) {
    var trMatch = pageNodes[p].openTag.match(/translate\(\s*([-\d.]+)(?:[\s,]+([-\d.]+))?\s*\)/);
    yOffsets.push(trMatch && trMatch[2] !== undefined ? parseFloat(trMatch[2]) : p * defaultH);
  }

  var sharedPrefix = shared.join('');
  size.prefix = sharedPrefix;
  for (var k = 0; k < pageNodes.length; k++) {
    var pn = pageNodes[k];
    var wMatch = pn.openTag.match(/data-page-width="([\d.]+)"/);
    var hMatch = pn.openTag.match(/data-page-height="([\d.]+)"/);
    var pw = (wMatch ? parseFloat(wMatch[1]) : 0) || rootVbW || size.widthPt || defaultW;
    var inferredH = (k + 1 < yOffsets.length && yOffsets[k + 1] > yOffsets[k])
      ? yOffsets[k + 1] - yOffsets[k]
      : (rootVbH - yOffsets[k] > 50 ? rootVbH - yOffsets[k] : defaultH);
    var ph = (hMatch ? parseFloat(hMatch[1]) : 0) || inferredH || size.heightPt || defaultH;
    if (k === 0) {
      size.widthPt = pw;
      size.heightPt = ph;
    }
    // body = full original <g (attrs)>open tag…</g>. Replace only the
    // transform attribute inside the open tag, keep every other attribute.
    var body = svgStr.slice(pn.start, pn.end);
    var openTagEnd = body.indexOf('>') + 1;
    var openTag = body.slice(0, openTagEnd);
    var openNoTransform = openTag.replace(/\s+transform="[^"]*"/, '');
    size.heads.push('<svg class="typst-doc" viewBox="0 0 ' + pw + ' ' + ph + '" width="' + pw + 'pt" height="' + ph + 'pt" xmlns="http://www.w3.org/2000/svg"' + xlink + '>');
    size.bodies.push(openNoTransform.replace('<g', '<g transform="translate(0, 0)"') + body.slice(openTagEnd) + '</svg>');
  }
  return size;
}

export function joinPages(parts) {
  return parts.bodies.map(function(body, i) { return parts.heads[i] + (parts.heads[i] ? parts.prefix : '') + body; });
}

// A page without the outlines of letters that only other pages use.
export function pruneGlyphs(svg) {
  var used = new Set();
  var refs = /(?:xlink:)?href="#([^"]+)"/g;
  var m;
  while ((m = refs.exec(svg))) used.add(m[1]);
  return svg.replace(/<(path|symbol)\b[^>]*?\bid="([^"]+)"[^>]*?(?:\/>|>[\s\S]*?<\/\1>)/g, function(all, _tag, id) {
    return used.has(id) ? all : '';
  });
}

export function lastPageOf(svg) {
  var parts = carvePages(svg, 612, 792);
  if (!parts || parts.bodies.length < 2) return svg;
  var last = parts.bodies.length - 1;
  return pruneGlyphs(parts.heads[last] + parts.prefix + parts.bodies[last]);
}
