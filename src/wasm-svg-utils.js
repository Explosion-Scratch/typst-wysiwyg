import { EditorConfig } from './config.js';

export function stripSvgFileUris(svgStr) {
  if (!svgStr) return svgStr;
  return String(svgStr)
    .replace(/\b(?:xlink:)?(href|src)\s*=\s*(["'])\s*file:[^"']*\2/gi, '')
    .replace(/\b(?:xlink:)?(href|src)\s*=\s*file:[^\s>]+/gi, '');
}

export function normalizeSnippetSvg(svgStr, kind) {
  if (!svgStr) return svgStr;
  var scaleFactor = 1 / EditorConfig.page.ptPerPx;
  var inlineAlignCss = '';
  if (kind === 'inline-math' || kind === 'inline-typst') {
    var pageIdx = svgStr.indexOf('class="typst-page"');
    if (pageIdx !== -1) {
      var afterPage = svgStr.slice(pageIdx);
      var trRe = /transform="translate\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)"/g;
      var tr1 = trRe.exec(afterPage); // typst-page translate(0, 0)
      var tr2 = tr1 ? trRe.exec(afterPage) : null; // margin translate(mx, my)
      var tr3 = tr2 ? trRe.exec(afterPage) : null; // baseline marker translate(0, by)
      var vbHMatch = svgStr.match(/\bviewBox="0\s+0\s+[\d.]+\s+([\d.]+)"/);
      if (tr2 && tr3 && vbHMatch) {
        var my = parseFloat(tr2[2]);
        var by = parseFloat(tr3[2]);
        var vbH = parseFloat(vbHMatch[1]);
        if (!isNaN(my) && !isNaN(by) && !isNaN(vbH) && vbH > 0) {
          var descentPt = vbH - (my + by);
          var descentPx = descentPt * scaleFactor;
          if (Math.abs(descentPx) < vbH * scaleFactor * 1.5) {
            inlineAlignCss = 'vertical-align:' + (-descentPx).toFixed(2) + 'px;';
          }
        }
      }
    }
  }
  var sanitizedSvg = stripSvgFileUris(svgStr);
  return sanitizedSvg.replace(/<svg\b([^>]*)>/, function(full, attrs) {
    var wMatch = attrs.match(/\bwidth="([\d.]+)(pt|px)?"/);
    var hMatch = attrs.match(/\bheight="([\d.]+)(pt|px)?"/);
    var vbMatch = attrs.match(/\bviewBox="0\s+0\s+([\d.]+)\s+([\d.]+)"/);
    var wPt = wMatch ? parseFloat(wMatch[1]) : (vbMatch ? parseFloat(vbMatch[1]) : null);
    var hPt = hMatch ? parseFloat(hMatch[1]) : (vbMatch ? parseFloat(vbMatch[2]) : null);
    var wScale = (wMatch && wMatch[2] === 'px') ? 1 : scaleFactor;
    var hScale = (hMatch && hMatch[2] === 'px') ? 1 : scaleFactor;
    if (wPt && hPt && !isNaN(wPt) && !isNaN(hPt)) {
      var wPx = (wPt * wScale).toFixed(2);
      var hPx = (hPt * hScale).toFixed(2);
      var newAttrs = attrs
        .replace(/\bwidth="[^"]*"/, 'width="' + wPx + 'px"')
        .replace(/\bheight="[^"]*"/, 'height="' + hPx + 'px"');
      if (newAttrs.indexOf('width=') === -1) newAttrs += ' width="' + wPx + 'px"';
      if (newAttrs.indexOf('height=') === -1) newAttrs += ' height="' + hPx + 'px"';
      if (inlineAlignCss) {
        if (/\bstyle="[^"]*"/.test(newAttrs)) {
          newAttrs = newAttrs.replace(/\bstyle="([^"]*)"/, function(_m, existing) {
            var trimmed = existing.trim();
            if (trimmed && !trimmed.endsWith(';')) trimmed += ';';
            return 'style="' + trimmed + inlineAlignCss + '"';
          });
        } else {
          newAttrs += ' style="' + inlineAlignCss + '"';
        }
      }
      return '<svg' + newAttrs + '>';
    }
    return full;
  });
}
