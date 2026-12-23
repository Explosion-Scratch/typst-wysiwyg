// Working on the page with fingers: typing with an on-screen keyboard, long
// press to select, handles on a selection, pinch to zoom. Nothing here runs
// for a mouse.

import { EditorConfig, showToast } from './config.js';
import { isTouch } from './view-insets.js';

var TEXT_FIELD = 'input, textarea, select, [contenteditable="true"]';

var LONG_PRESS_MS = 420;
var MOVE_TOLERANCE = 10;
var CHIP_REACH = 14;

// ---------- Typing ----------
// On-screen keyboards rewrite what was typed: suggestions, composed words, and
// a Backspace that is only sent when there is something to delete. So the
// hidden field keeps the last word, and each change to it is made to the text.

var EMPTY = '\u200b\u200b';
var typed = EMPTY;

export function typedChange(before, after) {
  var n = 0;
  while (n < before.length && n < after.length && before[n] === after[n]) n++;
  return { removed: before.length - n, added: after.slice(n).replace(/\u200b/g, '') };
}

function resetTyped(editor) {
  typed = EMPTY;
  var input = editor.hiddenInput;
  if (input.value !== EMPTY) input.value = EMPTY;
  if (document.activeElement === input) input.setSelectionRange(EMPTY.length, EMPTY.length);
}

export function takeTyped(editor, e) {
  var value = editor.hiddenInput.value;
  var change = typedChange(typed, value);
  typed = value;
  if (change.removed && !editor.hasActiveRangeSelection() && change.removed + change.added.length > 1) {
    var head = editor.cursors[0].head;
    var from = Math.max(0, head - change.removed);
    editor.pushUndo();
    editor.rawSource = editor.rawSource.slice(0, from) + editor.rawSource.slice(head);
    editor.cursors = [{ anchor: from, head: from, preferredX: null }];
    if (!change.added) {
      editor.render();
      editor.scrollCursorIntoView();
    }
  } else if (change.removed && !change.added) editor.deleteAtCursors(-1);
  if (change.added === '\n') editor.handleEnterKey(e);
  else if (change.added && !(change.added === 'k' && editor.startMkEquation())) editor.insertTextAtCursors(change.added);
  if (!e.isComposing && (/\s$/.test(value) || value.length < EMPTY.length || value.length > 80)) resetTyped(editor);
}

// ---------- Chips ----------

// The chip a tap was meant for: they are smaller than a fingertip. A tap on
// text is for the text.
export function chipNear(editor, e) {
  if (e.target.closest('.t-run, [data-seg-kind="pill"], .cm-editor, .code-group-box')) return null;
  var best = null;
  var reach = CHIP_REACH;
  editor.cursorEngine.closedChips().forEach(function(chip) {
    var r = chip.el.getBoundingClientRect();
    if (!r.height) return;
    var off = Math.max(r.left - e.clientX, e.clientX - r.right, r.top - e.clientY, e.clientY - r.bottom, 0);
    if (off < reach) { reach = off; best = chip.el; }
  });
  return best;
}

// ---------- Zooming ----------

var LIMIT_GIVE = 0.3;

// Zooming past a limit gets harder and harder. With 1 / `give`, the way back.
export function pastLimit(scale, min, max, give) {
  var limit = Math.max(min, Math.min(max, scale));
  return limit * Math.pow(scale / limit, give);
}

// ---------- Clipboard ----------

function selectedText(editor) {
  var c = editor.cursors[0];
  return c ? editor.rawSource.slice(Math.min(c.anchor, c.head), Math.max(c.anchor, c.head)) : '';
}

async function copyText(editor, text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (_) {
    // Not over plain http: the copy event of the hidden field does it then.
    var input = editor.hiddenInput;
    input.value = text;
    input.focus({ preventScroll: true });
    input.select();
    var done = document.execCommand('copy');
    resetTyped(editor);
    return done;
  }
}

var ACTIONS = {
  Cut: async function(editor) {
    if (await copyText(editor, selectedText(editor))) editor.deleteAtCursors(-1);
    else showToast('Could not copy');
  },
  Copy: async function(editor) {
    showToast(await copyText(editor, selectedText(editor)) ? 'Copied' : 'Could not copy');
  },
  Paste: async function(editor) {
    var text;
    try { text = await navigator.clipboard.readText(); } catch (_) {
      showToast('Use the Paste key of the keyboard');
      return;
    }
    if (text) editor.insertTextAtCursors(text);
  },
  'Select all': function(editor) { editor.executeAction('select-all'); },
};

// ---------- Selecting ----------

function setSelection(editor, anchor, head) {
  var c = editor.cursors[0];
  if (c && editor.cursors.length === 1 && c.anchor === anchor && c.head === head) return;
  editor.cursors = [{ anchor: anchor, head: head, preferredX: null }];
  editor.cursorEngine.renderSelections(editor.cursors);
  editor.cursorEngine.renderCarets(editor.cursors);
  editor.scheduleChromeUpdate();
}

function targetAt(editor, x, y) {
  return editor.cursorEngine.dragTarget(x, y, document.elementFromPoint(x, y));
}

// Goes on scrolling while a finger that selects is near the top or bottom.
function scrollAtEdge(editor, y) {
  var view = editor.visibleRect();
  var over = y < view.top + 40 ? y - view.top - 40 : y > view.bottom - 40 ? y - view.bottom + 40 : 0;
  if (over) editor.workspaceEl.scrollTop += over / 3;
  return over !== 0;
}

export function setupTouch(editor) {
  if (typeof window === 'undefined' || !window.matchMedia) return;
  var workspace = editor.workspaceEl;
  var input = editor.hiddenInput;
  var engine = editor.cursorEngine;
  if (!workspace || !input || !('ontouchstart' in window)) return;

  // Safari zooms into any small field that gets the focus. There this only
  // stops that; pinching still works. (Elsewhere it would stop pinching.)
  if (/iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1)) {
    var meta = document.querySelector('meta[name="viewport"]');
    if (meta) meta.content += ', maximum-scale=1';
  }

  // The window minus the on-screen keyboard.
  var vv = window.visualViewport;
  var shown = 0;
  // Brings what is being typed in out from under the keyboard.
  var reveal = function() {
    var at = document.activeElement;
    if (editor.viewMode === 'source') {
      if (editor._sourceCm && editor._sourceCm.hasFocus()) editor._sourceCm.revealCursor();
    } else if (at === input || (editor._activeInlineCm && editor._activeInlineCm.instance.hasFocus())) editor.scrollCursorIntoView();
    else if (at && workspace.contains(at) && at.matches(TEXT_FIELD)) editor.scrollIntoView(at.getBoundingClientRect());
  };
  var fitHeight = function() {
    if (!isTouch() || vv.scale > 1.01) return;
    if (window.scrollY || vv.offsetTop) window.scrollTo(0, 0);
    var height = Math.round(vv.height);
    if (height === shown) return;
    var isSmaller = height < shown;
    shown = height;
    // The window itself may shrink too, so its shape does not tell.
    var turned = screen.orientation ? /^landscape/.test(screen.orientation.type) : Math.abs(window.orientation) === 90;
    var full = turned ? Math.min(screen.width, screen.height) : Math.max(screen.width, screen.height);
    var at = document.activeElement;
    var isOpen = Boolean(at && at.matches(TEXT_FIELD) && height < full * 0.68);
    var root = document.documentElement;
    root.classList.toggle('keyboard-open', isOpen);
    root.classList.toggle('keyboard-tight', isOpen && height < 330);
    root.style.setProperty('--app-h', height + 'px');
    // Closing it is no reason to leave the place being read.
    if (isOpen && isSmaller) requestAnimationFrame(reveal);
  };
  if (vv) {
    vv.addEventListener('resize', fitHeight);
    vv.addEventListener('scroll', fitHeight);
    fitHeight();
  }

  // Pressing a button or a menu leaves the focus in the text, and with it the
  // keyboard open.
  document.addEventListener('mousedown', function(e) {
    var at = document.activeElement;
    if (!isTouch() || (at !== input && !workspace.contains(at))) return;
    if (e.target.closest(TEXT_FIELD + ', .workspace, .left-sidebar, .modal-backdrop, dialog')) return;
    e.preventDefault();
  }, true);

  input.addEventListener('focus', function() { if (isTouch()) resetTyped(editor); });
  input.addEventListener('keydown', function(e) {
    // Handled as a key, so the field never sees it.
    if (isTouch() && !e.isComposing && e.keyCode !== 229 && e.key.length > 1) resetTyped(editor);
  });
  workspace.addEventListener('mousedown', function() { if (isTouch()) resetTyped(editor); }, true);

  // The two ends of the selection, and what to do with it.
  var layer = document.createElement('div');
  layer.className = 'touch-layer';
  layer.innerHTML = '<div class="sel-handle is-start"></div><div class="sel-handle is-end"></div>';
  editor.pageEl.appendChild(layer);
  var handles = Array.from(layer.children);
  var bar = document.createElement('div');
  bar.className = 'touch-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Selection');
  Object.keys(ACTIONS).forEach(function(name) {
    var button = document.createElement('button');
    button.type = 'button';
    button.textContent = name;
    button.addEventListener('click', async function(e) {
      e.stopPropagation();
      hideBar();
      await ACTIONS[name](editor);
      input.focus({ preventScroll: true });
      if (name === 'Select all') showBar();
    });
    bar.appendChild(button);
  });
  document.body.appendChild(bar);

  var hideBar = function() { bar.classList.remove('open'); };
  var showBar = function() {
    var c = editor.cursors[0];
    if (!c || editor.viewMode !== 'wysiwyg' || editor._activeInlineCm) return;
    var hasRange = c.anchor !== c.head;
    bar.children[0].hidden = bar.children[1].hidden = !hasRange;
    bar.classList.add('open');
    var from = engine.sourceToVisualPosition(Math.min(c.anchor, c.head));
    var to = engine.sourceToVisualPosition(Math.max(c.anchor, c.head));
    var top = engine.modelToClient(from.x, from.y);
    var bottom = engine.modelToClient(to.x, to.y + to.height);
    var view = editor.visibleRect();
    var width = bar.offsetWidth;
    var height = bar.offsetHeight;
    var y = top.y - height - 12;
    if (y < view.top + 4) y = bottom.y + 30;
    y = Math.max(view.top + 4, Math.min(view.bottom - height - 4, y));
    bar.style.top = y.toFixed(0) + 'px';
    bar.style.left = Math.max(8, Math.min(window.innerWidth - width - 8, top.x - width / 2)).toFixed(0) + 'px';
  };

  var drawSelections = engine.renderSelections;
  engine.renderSelections = function(selections) {
    drawSelections.call(engine, selections);
    var c = selections && selections.length === 1 ? selections[0] : null;
    var isShown = Boolean(isTouch() && c && c.anchor !== c.head);
    layer.classList.toggle('open', isShown);
    if (!isShown) { hideBar(); return; }
    layer.style.setProperty('--unscale', String(1 / (engine.scale || 1)));
    [Math.min(c.anchor, c.head), Math.max(c.anchor, c.head)].forEach(function(offset, i) {
      var at = engine.sourceToVisualPosition(offset);
      handles[i].style.left = at.x.toFixed(1) + 'px';
      handles[i].style.top = (at.y + at.height).toFixed(1) + 'px';
    });
  };

  handles.forEach(function(handle, i) {
    var drag = null;
    var follow = function() {
      if (!drag) return;
      drag.frame = 0;
      var head = targetAt(editor, drag.x, drag.y - drag.lift);
      var range = engine.snapSelection(drag.fixed, head);
      if (range.anchor !== range.head) setSelection(editor, range.anchor, range.head);
      if (scrollAtEdge(editor, drag.y)) drag.frame = requestAnimationFrame(follow);
    };
    handle.addEventListener('touchstart', function(e) {
      e.preventDefault();
      e.stopPropagation();
      var c = editor.cursors[0];
      var touch = e.touches[0];
      var ends = [Math.min(c.anchor, c.head), Math.max(c.anchor, c.head)];
      var at = engine.sourceToVisualPosition(ends[i]);
      hideBar();
      // The finger is under the text it moves the end over.
      drag = { fixed: ends[1 - i], x: touch.clientX, y: touch.clientY, lift: touch.clientY - engine.modelToClient(at.x, at.y + at.height / 2).y, frame: 0 };
    }, { passive: false });
    handle.addEventListener('touchmove', function(e) {
      if (!drag) return;
      e.preventDefault();
      e.stopPropagation();
      drag.x = e.touches[0].clientX;
      drag.y = e.touches[0].clientY;
      if (!drag.frame) drag.frame = requestAnimationFrame(follow);
    }, { passive: false });
    var end = function(e) {
      if (!drag) return;
      e.preventDefault();
      e.stopPropagation();
      cancelAnimationFrame(drag.frame);
      drag = null;
      input.focus({ preventScroll: true });
      showBar();
    };
    handle.addEventListener('touchend', end);
    handle.addEventListener('touchcancel', end);
  });

  // Long press selects a word; moving on from there, more of them.
  var press = null; // { x, y, timer, word }
  var pinch = null;
  var endPress = function() {
    if (press) { clearTimeout(press.timer); cancelAnimationFrame(press.frame); }
    press = null;
  };
  var selectWord = function() {
    var offset = engine.visualToSourcePosition(press.x, press.y);
    var word = editor.getWordBoundsAt(offset);
    var range = engine.snapSelection(word.start, word.end);
    press.word = { start: Math.min(range.anchor, range.head), end: Math.max(range.anchor, range.head) };
    editor.selectedTableCells = null;
    editor.cursors = [{ anchor: press.word.start, head: press.word.end, preferredX: null }];
    editor._dismissedBlockAt = null;
    editor.render(true);
    if (navigator.vibrate) navigator.vibrate(8);
  };
  var extend = function() {
    if (!press || !press.word) return;
    press.frame = 0;
    var word = editor.getWordBoundsAt(targetAt(editor, press.x, press.y));
    var isBack = word.start < press.word.start;
    var range = engine.snapSelection(isBack ? press.word.end : press.word.start, isBack ? word.start : Math.max(word.end, press.word.end));
    setSelection(editor, range.anchor, range.head);
    if (scrollAtEdge(editor, press.y)) press.frame = requestAnimationFrame(extend);
  };

  // Pinching. What was between the fingers stays there; a finger left over
  // goes on moving the page.
  var middle = function(touches) {
    var a = touches[0];
    var b = touches[1] || a;
    return {
      x: (a.clientX + b.clientX) / 2,
      y: (a.clientY + b.clientY) / 2,
      apart: touches.length > 1 ? Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)) : 1,
    };
  };
  var zoomTo = function(scale, at, to) {
    editor.zoomFactor = scale;
    editor.updateResponsiveScale();
    layer.style.setProperty('--unscale', String(1 / scale));
    var now = engine.modelToClient(at.x, at.y);
    workspace.scrollLeft += now.x - to.x;
    workspace.scrollTop += now.y - to.y;
  };
  var startPinch = function(touches) {
    if (pinch) cancelAnimationFrame(pinch.frame);
    var from = middle(touches);
    var pg = EditorConfig.page;
    pinch = {
      from: from,
      now: from,
      scale: pastLimit(engine.scale || 1, pg.zoomMin, pg.zoomMax, 1 / LIMIT_GIVE),
      at: engine.clientToModel(from.x, from.y),
      isZooming: false,
      frame: 0,
    };
    editor.pageEl.classList.add('is-pinching');
  };
  var followPinch = function() {
    if (!pinch) return;
    pinch.frame = 0;
    // Two fingers that only move the page are never quite as far apart.
    if (!pinch.isZooming && Math.abs(pinch.now.apart - pinch.from.apart) > 8) {
      pinch.isZooming = true;
      pinch.from = pinch.now;
    }
    var pg = EditorConfig.page;
    var scale = pinch.isZooming ? pinch.scale * pinch.now.apart / pinch.from.apart : pinch.scale;
    zoomTo(pastLimit(scale, pg.zoomMin, pg.zoomMax, LIMIT_GIVE), pinch.at, pinch.now);
  };
  // Lets go: back within the limits, and onto the width of the screen when
  // that is near.
  var settle = null; // { frame, finish }
  var settlePinch = function() {
    cancelAnimationFrame(pinch.frame);
    if (pinch.frame) followPinch();
    var at = pinch.at;
    var to = pinch.now;
    pinch = null;
    var pg = EditorConfig.page;
    var from = engine.scale || 1;
    var fit = editor._fitScale || 1;
    var isFit = Math.abs(from / fit - 1) < 0.05;
    var target = isFit ? fit : Math.max(pg.zoomMin, Math.min(pg.zoomMax, from));
    var left = workspace.scrollLeft;
    var start = performance.now();
    var finish = function() {
      cancelAnimationFrame(settle.frame);
      settle = null;
      zoomTo(target, at, to);
      if (isFit) {
        editor.zoomFactor = null;
        editor.updateResponsiveScale();
      }
      editor.pageEl.classList.remove('is-pinching');
      editor.scheduleSessionSave();
    };
    settle = { frame: 0, finish: finish };
    var isStill = target === from && (!isFit || editor._fitLeft === null || Math.abs(left - editor._fitLeft) < 1);
    if (isStill || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { finish(); return; }
    var step = function(time) {
      var t = Math.max(0, Math.min(1, (time - start) / 180));
      if (t === 1) { finish(); return; }
      var eased = 1 - Math.pow(1 - t, 3);
      zoomTo(from + (target - from) * eased, at, to);
      if (isFit && editor._fitLeft !== null) workspace.scrollLeft = left + (editor._fitLeft - left) * eased;
      settle.frame = requestAnimationFrame(step);
    };
    settle.frame = requestAnimationFrame(step);
  };

  workspace.addEventListener('touchstart', function(e) {
    hideBar();
    endPress();
    if (editor.viewMode === 'source') return;
    if (settle) settle.finish();
    if (e.touches.length > 1) {
      if (e.cancelable) e.preventDefault(); // or the browser scrolls as well
      startPinch(e.touches);
      return;
    }
    if (e.touches.length !== 1 || editor.viewMode !== 'wysiwyg') return;
    if (e.target.closest('.cm-editor, .typ-field-edit, .typ-image-frame, button')) return;
    press = { x: e.touches[0].clientX, y: e.touches[0].clientY, timer: setTimeout(selectWord, LONG_PRESS_MS), word: null, frame: 0 };
  }, { passive: false });
  workspace.addEventListener('touchmove', function(e) {
    if (pinch) {
      if (e.cancelable) e.preventDefault();
      pinch.now = middle(e.touches);
      if (!pinch.frame) pinch.frame = requestAnimationFrame(followPinch);
      return;
    }
    if (!press) return;
    var touch = e.touches[0];
    if (!press.word) {
      if (Math.hypot(touch.clientX - press.x, touch.clientY - press.y) > MOVE_TOLERANCE) endPress();
      return;
    }
    e.preventDefault();
    press.x = touch.clientX;
    press.y = touch.clientY;
    if (!press.frame) press.frame = requestAnimationFrame(extend);
  }, { passive: false });
  var release = function(e) {
    if (pinch) {
      if (e.cancelable) e.preventDefault();
      if (e.touches.length) startPinch(e.touches);
      else settlePinch();
      return;
    }
    var hasSelected = Boolean(press && press.word);
    endPress();
    if (!hasSelected) return;
    // Otherwise the click that follows would put the caret there.
    if (e.cancelable) e.preventDefault();
    if (editor._activeInlineCm) return;
    input.focus({ preventScroll: true });
    showBar();
  };
  workspace.addEventListener('touchend', release);
  workspace.addEventListener('touchcancel', release);
  // Safari's own pinch.
  workspace.addEventListener('gesturestart', function(e) { if (isTouch() && editor.viewMode !== 'source') e.preventDefault(); });
  workspace.addEventListener('contextmenu', function(e) { if (isTouch()) e.preventDefault(); });
  workspace.addEventListener('scroll', hideBar, { passive: true });
}
