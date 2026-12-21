export const typstFontUrls = [
  // Typst's default text font (OFL). Without it, documents that use the
  // default or request it explicitly fall back to a font whose space glyph
  // has zero advance under regex show rules, dropping spaces.
  '/fonts/LibertinusSerif-Regular.otf',
  '/fonts/LibertinusSerif-Bold.otf',
  '/fonts/LibertinusSerif-Italic.otf',
  '/fonts/LibertinusSerif-BoldItalic.otf',
  '/fonts/LinLibertine_R.ttf',
  '/fonts/LinLibertine_RB.ttf',
  '/fonts/LinLibertine_RBI.ttf',
  '/fonts/LinLibertine_RI.ttf',
  '/fonts/NewCMMath-Book.otf',
  '/fonts/NewCMMath-Regular.otf',
  '/fonts/NewCM10-Regular.otf',
  '/fonts/NewCM10-Bold.otf',
  '/fonts/NewCM10-Italic.otf',
  '/fonts/NewCM10-BoldItalic.otf',
  '/fonts/DejaVuSansMono.ttf',
  '/fonts/DejaVuSansMono-Bold.ttf',
  '/fonts/DejaVuSansMono-Oblique.ttf',
  '/fonts/DejaVuSansMono-BoldOblique.ttf',
];

// Typst's built-in default families. They are not all bundled, so when the
// desktop server can find them on this machine they are loaded too; without
// them Typst falls back to a font whose space glyph is zero-width, which
// visibly glues words together (most obviously under regex show rules).
var TYPST_DEFAULT_FAMILIES = ['Libertinus Serif', 'New Computer Modern', 'New Computer Modern Math', 'DejaVu Sans Mono'];

// Collect every family named in `font: "..."` / `font: ("a", "b")` arguments.
export function collectFontFamilies(sources) {
  var families = new Set(TYPST_DEFAULT_FAMILIES);
  var argRe = /\bfont\s*:\s*(\([^)]*\)|"[^"]*")/g;
  var strRe = /"([^"]+)"/g;
  for (var i = 0; i < sources.length; i++) {
    var src = sources[i];
    if (typeof src !== 'string' || src.indexOf('font') === -1) continue;
    var m;
    argRe.lastIndex = 0;
    while ((m = argRe.exec(src))) {
      var s;
      strRe.lastIndex = 0;
      while ((s = strRe.exec(m[1]))) families.add(s[1].trim());
    }
  }
  return Array.from(families).filter(Boolean);
}

// Ask the desktop server for installed font files that provide the given
// families. Returns same-origin URLs usable by preloadRemoteFonts; an empty
// list outside desktop mode or on any failure.
export async function resolveSystemFontUrls(families) {
  if (!families || !families.length) return [];
  try {
    var qs = families.map(function(f) { return 'family=' + encodeURIComponent(f); }).join('&');
    var res = await fetch('/api/fonts?' + qs, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!res.ok) return [];
    var body = await res.json();
    var list = Array.isArray(body && body.fonts) ? body.fonts : [];
    return list.map(function(f) { return '/api/fonts/file?id=' + encodeURIComponent(f.id); });
  } catch (_) {
    return [];
  }
}
