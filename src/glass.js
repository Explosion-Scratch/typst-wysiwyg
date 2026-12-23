// Liquid glass: the frost is plain CSS (see "Glass" in styles.css); this adds
// the refraction. Each pane gets an SVG displacement map of its own size that
// bends what lies behind it along the rim, as the bevel of a thick sheet would.
// CSS picks it up as --refract. Only Chromium applies SVG filters to a
// backdrop; other browsers show the frost alone.

var SVG_NS = 'http://www.w3.org/2000/svg';
var supported = /\bChrome\//.test(navigator.userAgent) && typeof ResizeObserver !== 'undefined';

// bezel: width of the bent rim; depth: how far it reaches inwards (both px).
// edges: the sides that have a rim, for bars that run off the window.
var PANES = [
  // Fades out behind the toolbar (see styles.css), so its rim is at the top.
  ['.app-chrome', { edges: 'tb', bezel: 48, depth: 46 }],
  ['.history-chrome', { edges: 'b', bezel: 26, depth: 40 }],
  // As thick as it is wide: bent all the way to its middle.
  ['.formatbar', { bezel: 20, depth: 38 }],
  ['.status-footer', { edges: 't', bezel: 16, depth: 22 }],
  ['.ruler-v', { edges: 'r', bezel: 10, depth: 14 }],
  ['.left-sidebar, .debug-drawer', { bezel: 30, depth: 48 }],
  ['.sidebar-tabs, .home-head', { bezel: 16, depth: 20 }],
  ['.dropdown-menu, .dropdown-submenu, .table-context-menu, .ctx-submenu, .side-popover, .lsp-popup, .err-hover-tooltip, .lsp-hover-tooltip, .modal-card, .palette, .fab-outline, .sheet-menu, .home-dialog, .home-drop, .color-pop', { bezel: 22, depth: 34 }],
  ['.sheet-caption', { bezel: 12, depth: 15 }],
];
var SELECTOR = PANES.map(function(p) { return p[0]; }).join(', ');
var MAX_UNUSED = 24;
var SETTLE_MS = 120;

var filters = new Map(); // geometry -> { id, el, users, ready: Promise, done }
var panes = new WeakMap(); // element -> { spec, key, timer }
var defs = null;
var nextId = 0;

function svg(name, attrs) {
  var el = document.createElementNS(SVG_NS, name);
  for (var key in attrs) el.setAttribute(key, attrs[key]);
  return el;
}

// Red and green hold the horizontal and vertical shift; 128 is none. Drawn at
// half size, as it is smooth.
function drawMap(w, h, radius, spec) {
  var cw = Math.max(1, Math.ceil(w / 2));
  var ch = Math.max(1, Math.ceil(h / 2));
  var canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  var ctx = canvas.getContext('2d');
  var image = ctx.createImageData(cw, ch);
  var data = image.data;
  // Sides without a rim are moved far outside.
  var far = function(side) { return !spec.edges || spec.edges.indexOf(side) >= 0 ? 0 : 1000; };
  var left = -far('l');
  var top = -far('t');
  var halfW = (w + far('r') - left) / 2;
  var halfH = (h + far('b') - top) / 2;
  var midX = left + halfW;
  var midY = top + halfH;
  var bezel = Math.min(spec.bezel, halfW, halfH);
  // Corners at least as round as the rim is wide, so the bend has no crease.
  var r = Math.min(Math.max(radius, bezel), halfW, halfH);
  for (var y = 0, i = 0; y < ch; y++) {
    var dy = (y + 0.5) * h / ch - midY;
    var qy = Math.abs(dy) - (halfH - r);
    for (var x = 0; x < cw; x++, i += 4) {
      var dx = (x + 0.5) * w / cw - midX;
      var qx = Math.abs(dx) - (halfW - r);
      var nx = 0;
      var ny = 0;
      var inside;
      if (qx > 0 && qy > 0) {
        var len = Math.hypot(qx, qy);
        inside = r - len;
        nx = qx / len;
        ny = qy / len;
      } else if (qx > qy) {
        inside = r - qx;
        nx = 1;
      } else {
        inside = r - qy;
        ny = 1;
      }
      var bend = 0;
      if (inside < bezel) {
        // The slope of a quarter circle: flat inside, steep at the very edge.
        var t = Math.min(1, 1 - inside / bezel);
        bend = 1 - Math.sqrt(1 - t * t);
      }
      data[i] = 128 - Math.sign(dx) * nx * bend * 127;
      data[i + 1] = 128 - Math.sign(dy) * ny * bend * 127;
      data[i + 2] = 128;
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

function createFilter(w, h, radius, spec) {
  if (!defs) {
    var root = svg('svg', { width: 0, height: 0, 'aria-hidden': 'true' });
    root.setAttribute('class', 'glass-defs');
    root.style.cssText = 'position:absolute;pointer-events:none';
    defs = root.appendChild(svg('defs'));
    document.body.appendChild(root);
  }
  var url = drawMap(w, h, radius, spec);
  // A little over, as panes can be a fraction of a pixel larger.
  var box = { x: 0, y: 0, width: w + 1, height: h + 1 };
  var el = svg('filter', Object.assign({ id: 'glass-' + (++nextId), filterUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' }, box));
  el.appendChild(svg('feImage', Object.assign({ href: url, preserveAspectRatio: 'none', result: 'map' }, box)));
  el.appendChild(svg('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale: spec.depth * 2, xChannelSelector: 'R', yChannelSelector: 'G' }));
  defs.appendChild(el);
  var entry = { id: el.id, el: el, users: 0, done: false };
  // Until the map is decoded the filter would shift the whole backdrop.
  var image = new Image();
  image.src = url;
  entry.ready = image.decode().then(function() {
    return new Promise(function(resolve) {
      requestAnimationFrame(function() { entry.done = true; resolve(); });
    });
  });
  return entry;
}

function dropUnused() {
  var unused = Array.from(filters).filter(function(pair) { return !pair[1].users; });
  unused.slice(0, Math.max(0, unused.length - MAX_UNUSED)).forEach(function(pair) {
    pair[1].el.remove();
    filters.delete(pair[0]);
  });
}

function release(el, pane) {
  clearTimeout(pane.timer);
  pane.timer = 0;
  var used = filters.get(pane.key);
  if (used) used.users--;
  pane.key = '';
  el.style.removeProperty('--refract');
}

function acquire(el, pane, key, make) {
  var entry = filters.get(key);
  if (!entry) filters.set(key, entry = make());
  entry.users++;
  pane.key = key;
  var show = function() {
    if (pane.key === key) el.style.setProperty('--refract', 'url(#' + entry.id + ')');
  };
  if (entry.done) show();
  else entry.ready.then(show, function() {});
  dropUnused();
}

function fit(el) {
  var pane = panes.get(el);
  var w = el.offsetWidth;
  var h = el.offsetHeight;
  if (!w || !h) { release(el, pane); return; }
  var radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
  var spec = pane.spec;
  var key = [w, h, radius, spec.edges || '', spec.bezel, spec.depth].join('|');
  if (key === pane.key) return;
  var resized = Boolean(pane.key) || Boolean(pane.timer);
  release(el, pane);
  var apply = function() {
    pane.timer = 0;
    acquire(el, pane, key, function() { return createFilter(w, h, radius, spec); });
  };
  // While a pane is being resized it is only frosted.
  if (filters.has(key) || !resized) apply();
  else pane.timer = setTimeout(apply, SETTLE_MS);
}

var observer = supported ? new ResizeObserver(function(entries) {
  entries.forEach(function(entry) { fit(entry.target); });
}) : null;

function attach(el) {
  if (panes.has(el)) return;
  var found = PANES.find(function(p) { return el.matches(p[0]); });
  panes.set(el, { spec: found[1], key: '', timer: 0 });
  observer.observe(el);
}

// Adds refraction to the glass panes in `root`, itself included.
export function attachGlass(root) {
  if (!supported) return;
  if (root.matches && root.matches(SELECTOR)) attach(root);
  root.querySelectorAll(SELECTOR).forEach(attach);
}

export function initGlass() {
  if (!supported) return;
  attachGlass(document);
  // The file list makes its popovers anew each time it is drawn.
  document.addEventListener('beforetoggle', function(e) {
    if (e.target.matches && e.target.matches('.side-popover')) attachGlass(e.target);
  }, true);
}
