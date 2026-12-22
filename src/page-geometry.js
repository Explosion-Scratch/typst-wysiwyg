// Page sizes, margins and columns, read from how Typst prints them.

function lengthPt(text, base) {
  var total = 0;
  String(text).replace(/(-?[\d.]+)(pt|%)/g, function(_m, n, unit) {
    total += unit === '%' ? parseFloat(n) / 100 * base : parseFloat(n);
  });
  return total;
}

var cache = new Map();

// Everything in points: { width, height, top, bottom, left, right, textWidth,
// columns, gutter }.
export function pageGeometry(g) {
  var key = g ? [g.w, g.h, g.cols, g.gutter, g.margin].join('|') : '';
  var known = cache.get(key);
  if (known) return known;
  var width = g ? lengthPt(g.w, 0) || 595.28 : 595.28;
  var height = g ? lengthPt(g.h, 0) || 841.89 : 841.89;
  var auto = 2.5 / 21 * Math.min(width, height);
  var side = function(names, base) {
    var margin = String(g ? g.margin : 'auto');
    if (margin.charAt(0) !== '(') return margin === 'auto' ? auto : lengthPt(margin, base);
    for (var i = 0; i < names.length; i++) {
      var m = new RegExp('\\b' + names[i] + ': ([^,)]+)').exec(margin);
      if (m) return m[1].trim() === 'auto' ? auto : lengthPt(m[1], base);
    }
    return auto;
  };
  var geo = {
    width: width,
    height: height,
    top: side(['top'], height),
    bottom: side(['bottom'], height),
    left: side(['left', 'inside'], width),
    right: side(['right', 'outside'], width),
    columns: Math.max(1, g && g.cols || 1),
  };
  geo.textWidth = width - geo.left - geo.right;
  geo.gutter = geo.columns > 1 ? lengthPt(g.gutter, geo.textWidth) : 0;
  if (cache.size > 200) cache.clear();
  cache.set(key, geo);
  return geo;
}

export function columnWidthPt(geo) {
  return (geo.textWidth - geo.gutter * (geo.columns - 1)) / geo.columns;
}

export function columnLeftPt(geo, col) {
  return geo.left + col * (columnWidthPt(geo) + geo.gutter);
}

// The column that holds a point `x` points from the page's left edge.
export function columnAt(g, x) {
  var geo = pageGeometry(g);
  var col = Math.floor((x - geo.left + geo.gutter / 2) / (columnWidthPt(geo) + geo.gutter));
  return Math.max(0, Math.min(geo.columns - 1, col));
}

// Orders columns across pages.
export function regionKey(page, col) {
  return page * 100 + col;
}
