import { EditorConfig } from './config.js';
import { themeSvgColors } from './theme.js';

export function stripSvgFileUris(svgStr) {
  if (!svgStr) return svgStr;
  return String(svgStr)
    // typst.ts adds onclick="handleTypstLocation(...)" to links; the CSP
    // blocks inline handlers, and the editor handles those clicks itself.
    .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '')
    .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '')
    .replace(/\b(?:xlink:)?(href|src)\s*=\s*(["'])\s*file:[^"']*\2/gi, '')
    .replace(/\b(?:xlink:)?(href|src)\s*=\s*file:[^\s>]+/gi, '');
}

// typst.ts embeds the same global <style> (and an inert <script>) in every
// SVG. Dozens of inline snippets meant dozens of document-wide stylesheets,
// each one forcing a full style recalc whenever a block was re-inserted.
// Hoist each distinct stylesheet into <head> once and drop the copies.
var hoistedSnippetCss = new Set();
function hoistSvgStyles(svgStr) {
  return svgStr
    .replace(/<style\b[^>]*>([\s\S]*?)<\/style>/g, function(_m, css) {
      if (!hoistedSnippetCss.has(css) && typeof document !== 'undefined' && document.head) {
        hoistedSnippetCss.add(css);
        var el = document.createElement('style');
        el.setAttribute('data-typst-snippet-css', '');
        el.textContent = css;
        document.head.appendChild(el);
      }
      return '';
    })
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
}

export function normalizeSnippetSvg(svgStr, kind) {
  if (!svgStr) return svgStr;
  svgStr = hoistSvgStyles(String(svgStr));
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
  // Snippets are only ever shown on screen, so theme them here, before caching.
  var sanitizedSvg = themeSvgColors(stripSvgFileUris(svgStr));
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
