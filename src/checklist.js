// Checkboxes as Typst draws them. A package such as cheq turns `- [x] text`
// into an item with a box for a marker; which characters it knows, and how
// they look, is up to it. So a sample item is drawn with the document's own
// styles, and its marker is cut out of the drawing.
import { EditorConfig } from './config.js';
import { textOfPage } from './page-text.js';

var K = 1 / EditorConfig.page.ptPerPx;
var SAMPLE = 'Hx';
var known = new Map();

// The item to draw. On a line of its own, or it would not be a list.
export function sampleItem(state) {
  return '\n- [' + state + '] ' + SAMPLE;
}

// Reads the drawing of a sample item: { svg, width, color, line }, where `svg`
// is the marker with everything up to the text, `width` pixels wide, and the
// others say how the text is shown. Null when the brackets are still there, so
// that nothing in the document makes checkboxes of them.
export function markerOf(svg) {
  var marker = known.get(svg);
  if (marker !== undefined) return marker;
  if (known.size > 200) known.clear();
  known.set(svg, (marker = readMarker(svg)));
  return marker;
}

function readMarker(svg) {
  var page = textOfPage(svg);
  var text = page.runs.find(function(run) { return run.text.trim() === SAMPLE; });
  if (!text || !(text.x > 1) || page.runs.some(function(run) { return run.text.indexOf('[') !== -1; })) return null;
  var above = text.size * 1.4;
  var width = text.x - 0.3;
  var height = text.size * 2.2;
  var line = page.shapes.find(function(s) { return s.x > text.x - 1 && Math.abs(s.y - text.y) < text.size; });
  return {
    svg: svg.replace(/<svg\b[^>]*>/, function(tag) {
      return tag.replace(/ (?:style|width|height|viewBox|data-width|data-height)="[^"]*"/g, '').slice(0, -1) +
        ' viewBox="0 ' + (text.y - above).toFixed(3) + ' ' + width.toFixed(3) + ' ' + height.toFixed(3) + '"' +
        ' width="' + (width * K).toFixed(2) + 'px" height="' + (height * K).toFixed(2) + 'px"' +
        ' style="top:' + (-above * K).toFixed(2) + 'px">';
    }),
    width: text.x * K,
    // Black is what text is anyway, and may only mean the template did not run.
    color: /^(?:light-dark\()?#(?:000|000000)\b/.test(text.fill) ? '' : text.fill,
    line: !line ? '' : line.y < text.y ? 'line-through' : 'underline',
  };
}
