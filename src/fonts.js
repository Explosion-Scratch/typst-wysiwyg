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

// Every string in the sources that could be a font family. Templates take
// fonts under any argument name (`fonts: (body: "EB Garamond")`, `main-font:
// "…"`, a #let variable), so this does not look at the name; the server only
// returns families that are installed. Missing one matters: under `fallback:
// false`, text in an unknown font has no glyphs and the pages come out blank.
export function collectFontFamilies(sources) {
  var families = new Set(TYPST_DEFAULT_FAMILIES);
  var strRe = /"([^"\\\n]{2,60})"/g;
  for (var i = 0; i < sources.length; i++) {
    var src = sources[i];
    if (typeof src !== 'string' || src.indexOf('font') === -1) continue;
    var m;
    strRe.lastIndex = 0;
    while ((m = strRe.exec(src))) {
      var name = m[1].trim();
      if (/^[\p{L}\p{N}][\p{L}\p{N} ._&'+-]*$/u.test(name) && !/\.[a-z]{2,4}$/i.test(name)) families.add(name);
    }
  }
  return Array.from(families);
}

// Ask the desktop server for installed font files that provide the given
// families. Returns same-origin URLs usable by preloadRemoteFonts; an empty
// list outside desktop mode or on any failure.
export async function resolveSystemFontUrls(families) {
  if (!families || !families.length) return [];
  // The server accepts 64 families per request.
  if (families.length > 64) {
    var urls = await Promise.all([resolveSystemFontUrls(families.slice(0, 64)), resolveSystemFontUrls(families.slice(64))]);
    return Array.from(new Set(urls[0].concat(urls[1])));
  }
  try {
    var qs = families.map(function(f) { return 'family=' + encodeURIComponent(f); }).join('&');
    var res = await fetch('/api/fonts?' + qs, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!res.ok) return [];
    var body = await res.json();
    var list = Array.isArray(body && body.fonts) ? body.fonts : [];
    return list.map(function(f) { return '/api/fonts/file?id=' + encodeURIComponent(f.id) + '&family=' + encodeURIComponent(f.family); });
  } catch (_) {
    return [];
  }
}

// Weight, width and slant of a font file, as CSS writes them. Null for
// collections, which pages cannot load.
export function faceOf(buffer) {
  var view = new DataView(buffer);
  if (view.byteLength < 12 || view.getUint32(0) === 0x74746366) return null;
  for (var i = 0, count = view.getUint16(4); i < count; i++) {
    var record = 12 + i * 16;
    if (view.getUint32(record) !== 0x4f532f32) continue; // 'OS/2'
    var at = view.getUint32(record + 8);
    var stretch = ['50%', '62.5%', '75%', '87.5%', '100%', '112.5%', '125%', '150%', '200%'];
    // Typst sets variable fonts in their default weight, so there is only one.
    return {
      weight: String(Math.max(1, Math.min(1000, view.getUint16(at + 4) || 400))),
      stretch: stretch[view.getUint16(at + 6) - 1] || '100%',
      style: view.getUint16(at + 62) & 0x201 ? 'italic' : 'normal',
    };
  }
  return null;
}

// Gives the page the font files the compiler uses. Not every browser lets it
// use installed fonts (Safari hides those the user added), and text in another
// font breaks into other lines than Typst's. Resolves to how many were loaded.
export async function loadPageFonts(urls) {
  if (typeof FontFace === 'undefined' || !document.fonts) return 0;
  var bundled = TYPST_DEFAULT_FAMILIES.map(function(f) { return f.toLowerCase(); });
  var loaded = await Promise.all(urls.map(async function(url) {
    try {
      var family = new URL(url, location.href).searchParams.get('family');
      if (!family || bundled.includes(family.toLowerCase())) return false;
      var res = await fetch(url, { credentials: 'same-origin' });
      if (!res.ok) return false;
      var buffer = await res.arrayBuffer();
      var face = faceOf(buffer);
      if (!face) return false;
      document.fonts.add(await new FontFace('"' + family + '"', buffer, face).load());
      return true;
    } catch (err) {
      console.warn('Font could not be shown:', url, err);
      return false;
    }
  }));
  return loaded.filter(Boolean).length;
}
