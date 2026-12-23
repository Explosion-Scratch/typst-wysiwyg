// The palette shown wherever a colour can be chosen: the toolbar's text and
// highlight colours, and the swatches in code. Its last button opens the
// system's own picker, and what is chosen there is kept for the next time.
import { attachGlass } from './glass.js';
import { icon } from './icons.js';
import { topLevelStatements } from './preamble.js';
import { TypstScopeEvaluator } from './scope.js';
import { isTouch, windowHeight } from './view-insets.js';

var STORAGE_KEY = 'typst-wysiwyg:custom-colors';
var COLUMNS = 10;
var PALETTE = [
  '000000 434343 666666 999999 b7b7b7 cccccc d9d9d9 efefef f3f3f3 ffffff',
  '980000 ff0000 ff9900 ffff00 00ff00 00ffff 4a86e8 0000ff 9900ff ff00ff',
  'e6b8af f4cccc fce5cd fff2cc d9ead3 d0e0e3 c9daf8 cfe2f3 d9d2e9 ead1dc',
  'dd7e6b ea9999 f9cb9c ffe599 b6d7a8 a2c4c9 a4c2f4 9fc5e8 b4a7d6 d5a6bd',
  'cc4125 e06666 f6b26b ffd966 93c47d 76a5af 6d9eeb 6fa8dc 8e7cc3 c27ba0',
  'a61c00 cc0000 e69138 f1c232 6aa84f 45818e 3c78d8 3d85c6 674ea7 a64d79',
  '85200c 990000 b45f06 bf9000 38761d 134f5c 1155cc 0b5394 351c75 741b47',
  '5b0f00 660000 783f04 7f6000 274e13 0c343d 1c4587 073763 20124d 4c1130',
].join(' ').split(' ').map(function(hex) { return '#' + hex; });

var shown = null; // { el, anchor, close }
var readSource = function() { return ''; };

// Where the open document's text comes from.
export function setColorSource(read) { readSource = read; }

// oklch(40%, 0.2, 240deg) and its like, which CSS writes without the commas.
function wideColor(code) {
  var m = /^(?:color\.)?(oklch|oklab|hsl)\(([^()]*)\)$/.exec(code.trim());
  if (!m || typeof document === 'undefined') return null;
  var css = m[1] + '(' + m[2].split(',').map(function(part) { return part.trim(); }).filter(Boolean).slice(0, 3).join(' ') + ')';
  if (!CSS.supports('color', css)) return null;
  var canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  var ctx = canvas.getContext('2d');
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  var px = ctx.getImageData(0, 0, 1, 1).data;
  return TypstScopeEvaluator.parseHexColor(TypstScopeEvaluator.rgbToHex(px[0], px[1], px[2]));
}

// The colours the document names itself, `#let accent = rgb("#1d5942")`, as
// { name, hex }. A name set twice has its last colour.
export function documentColors(source) {
  var scope = TypstScopeEvaluator.createScope();
  var named = new Map();
  topLevelStatements(source).forEach(function(statement) {
    var m = /^#let\s+([\p{L}_][\p{L}\p{N}_-]*)\s*=\s*([\s\S]+)$/u.exec(statement.text.trim());
    if (!m) return;
    var code = m[2].replace(/\s*\/\/[^\n]*$/, '').replace(/;\s*$/, '');
    var value = wideColor(code) || TypstScopeEvaluator.evalExpr(code, scope);
    scope.vars[m[1]] = value;
    named.delete(m[1]);
    if (value && value.type === 'color') named.set(m[1], value.hex);
  });
  return Array.from(named, function(entry) { return { name: entry[0], hex: entry[1] }; });
}

function customColors() {
  try {
    var kept = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return Array.isArray(kept) ? kept.filter(function(hex) { return /^#[0-9a-f]{6}$/.test(hex); }) : [];
  } catch (_) { return []; }
}

function rememberColor(hex) {
  if (PALETTE.indexOf(hex) !== -1) return;
  // One place in the row is for the button.
  var list = [hex].concat(customColors().filter(function(c) { return c !== hex; })).slice(0, COLUMNS - 1);
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(list)); } catch (_) {}
}

export function closeColorPicker() {
  if (shown) shown.close();
}

// anchor: the element it opens at; closed instead if it is open there already.
// value: the colour as it is now. onPick gets the new one as #rrggbb.
export function openColorPicker(options) {
  var anchor = options.anchor;
  var isOpenHere = shown && shown.anchor === anchor;
  closeColorPicker();
  if (isOpenHere) return;

  var value = options.value ? TypstScopeEvaluator.parseHexColor(options.value).hex : '';
  // The anchor may be drawn again while this is open.
  var at = anchor.getBoundingClientRect();
  var pop = document.createElement('div');
  pop.className = 'color-pop';
  pop.tabIndex = -1;
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', options.label || 'Color');

  var pick = function(hex) {
    close();
    options.onPick(hex);
  };
  var swatch = function(hex, name) {
    var el = document.createElement('button');
    el.type = 'button';
    el.className = 'color-cell';
    el.style.background = hex;
    el.title = name ? name + ' (' + hex + ')' : hex;
    el.setAttribute('aria-label', el.title);
    el.setAttribute('aria-pressed', String(hex === value));
    var c = TypstScopeEvaluator.parseHexColor(hex);
    // The check has to show on the colour.
    if (0.299 * c.r + 0.587 * c.g + 0.114 * c.b > 150) el.classList.add('is-light');
    el.addEventListener('click', function() { pick(hex); });
    return el;
  };
  var grid = function(cells) {
    var el = document.createElement('div');
    el.className = 'color-grid';
    el.append.apply(el, cells);
    return el;
  };

  var heading = document.createElement('div');
  heading.className = 'color-heading';
  heading.textContent = 'Custom';
  var add = document.createElement('button');
  add.type = 'button';
  add.className = 'color-cell color-add';
  add.title = 'Choose a custom color';
  add.setAttribute('aria-label', 'Choose a custom color');
  add.innerHTML = icon('plus');
  add.addEventListener('click', function() {
    var system = document.getElementById('colorPickerInput');
    var rect = add.getBoundingClientRect();
    // The system's picker opens next to its input.
    system.style.left = rect.left + 'px';
    system.style.top = rect.bottom + 'px';
    system.value = value || '#1d6f78';
    system.onchange = function() {
      system.onchange = null;
      rememberColor(system.value);
      pick(system.value);
    };
    system.click();
  });
  var named = documentColors(readSource());
  var isNamed = function(hex) { return named.some(function(c) { return c.hex === hex; }); };
  var custom = customColors().filter(function(hex) { return !isNamed(hex); });
  if (value && PALETTE.indexOf(value) === -1 && !isNamed(value) && custom.indexOf(value) === -1) custom = [value].concat(custom).slice(0, COLUMNS - 1);
  var plain = function(hex) { return swatch(hex); };
  // The document's own come first.
  pop.append(grid(PALETTE.map(plain)), heading, grid(named.map(function(c) { return swatch(c.hex, c.name); }).concat(custom.map(plain), add)));

  var onOutside = function(e) {
    if (!pop.contains(e.target) && !anchor.contains(e.target)) close(true);
  };
  var onScroll = function(e) {
    if (!pop.contains(e.target)) close();
  };
  var onResize = function() { close(); };
  // `elsewhere`: the pointer is about to put the focus somewhere itself.
  function close(elsewhere) {
    if (!shown || shown.el !== pop) return;
    shown = null;
    document.removeEventListener('pointerdown', onOutside, true);
    document.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', onResize);
    pop.remove();
    if (elsewhere !== true && options.onClose) options.onClose();
  }

  pop.addEventListener('keydown', function(e) {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    var cells = Array.from(pop.querySelectorAll('.color-cell'));
    if (e.key === 'Tab') {
      // Stays within: closing is what leads back to the text.
      var isIn = cells.indexOf(document.activeElement);
      if (e.shiftKey ? isIn > 0 : isIn < cells.length - 1) return;
      e.preventDefault();
      cells[e.shiftKey ? cells.length - 1 : 0].focus();
      return;
    }
    var step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLUMNS, ArrowDown: COLUMNS }[e.key];
    if (!step) return;
    e.preventDefault();
    var from = cells.indexOf(document.activeElement);
    if (from === -1) {
      var current = pop.querySelector('[aria-pressed="true"]');
      (current || cells[0]).focus();
      return;
    }
    var to = from + step;
    if (to >= cells.length && from < PALETTE.length) to = cells.length - 1;
    if (cells[to]) cells[to].focus();
  });

  shown = { el: pop, anchor: anchor, close: close };
  document.body.appendChild(pop);
  attachGlass(pop);
  var w = pop.offsetWidth;
  var h = pop.offsetHeight;
  var top = at.bottom + 6;
  if (top + h > windowHeight() - 8 && at.top - h - 6 >= 8) top = at.top - h - 6;
  pop.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, at.left)) + 'px';
  pop.style.top = Math.max(8, Math.min(windowHeight() - h - 8, top)) + 'px';
  document.addEventListener('pointerdown', onOutside, true);
  document.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', onResize);
  // With fingers the focus stays in the text, and the keyboard open.
  if (!isTouch()) pop.focus({ preventScroll: true });
}

// What a call's arguments become with this fill in them.
export function withFill(args, hex) {
  var fill = 'fill: rgb("' + hex + '")';
  if (!args || !args.trim()) return fill;
  // A name or a call, with the methods called on it: red, rgb("#f00"), c.lighten(20%).
  var call = '\\((?:[^()]|\\([^()]*\\))*\\)';
  var re = new RegExp('\\bfill\\s*:\\s*#?[\\w-]+(?:' + call + ')?(?:\\.[\\w-]+(?:' + call + ')?)*');
  return re.test(args) ? args.replace(re, function() { return fill; }) : fill + ', ' + args;
}
