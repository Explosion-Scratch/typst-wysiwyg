// Version history, laid out like Google Docs: the version on the left with its
// changes marked, every saved version on the right.
//
// The version list doubles as a timeline. A marker stays at a fixed height on
// the timeline and scrolling moves the versions past it; the one under the
// marker is the one on screen. Clicking a version scrolls it to the marker, so
// there is a single source of truth for the selection: the scroll position.
import { escapeHtml, showToast } from './config.js';
import { TypstVFS } from './vfs.js';
import { TypstWasmBridge } from './wasm-bridge.js';
import { capture, listVersions } from './history-store.js';
import { mapLine, sourceDiffHtml } from './source-diff.js';
import { wordStats } from './text-diff.js';
import { semanticRanges } from './highlight.js';
import { CHANGE_COLOR, renderDiff } from './typst-diff.js';
import { themeSvgColors } from './theme.js';
import { icon } from './icons.js';
import { attachGlass } from './glass.js';
import { initSegmentedSwitch } from './mode-switch.js';
import { documentFiles, projectRoot } from './doc-context.js';

var MINUTE = 60 * 1000;
var HOUR = 60 * MINUTE;
var DAY = 24 * HOUR;
var MAX_CACHED = 16;
var STALE = {};

// ---------------------------------------------------------------------------
// Dates and grouping

function startOfDay(t) {
  return new Date(t).setHours(0, 0, 0, 0);
}

function formatTime(t) {
  return new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function dayLabel(t) {
  var days = Math.round((startOfDay(Date.now()) - startOfDay(t)) / DAY);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return new Date(t).toLocaleDateString([], { weekday: 'long' });
  var sameYear = new Date(t).getFullYear() === new Date().getFullYear();
  return new Date(t).toLocaleDateString([], sameYear ? { month: 'long', day: 'numeric' } : { month: 'long', day: 'numeric', year: 'numeric' });
}

function fullLabel(t) {
  return dayLabel(t) + ', ' + formatTime(t);
}

function fileSuffix(t) {
  var d = new Date(t);
  var two = function(n) { return String(n).padStart(2, '0'); };
  return '-' + d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + '-' + two(d.getHours()) + two(d.getMinutes());
}

// Versions from one stretch of work, as lists of indexes (newest first).
// Beyond a week, everything from one day is a single group.
function groupVersions(versions) {
  var groups = [];
  versions.forEach(function(v, i) {
    var group = groups[groups.length - 1];
    if (group) {
      var newest = versions[group[0]].t;
      var sameDay = startOfDay(newest) === startOfDay(v.t);
      var sameSitting = versions[i - 1].t - v.t <= 30 * MINUTE && newest - v.t <= 3 * HOUR;
      if (sameDay && (sameSitting || Date.now() - newest > 7 * DAY)) {
        group.push(i);
        return;
      }
    }
    groups.push([i]);
  });
  return groups;
}

// ---------------------------------------------------------------------------
// View

export function initHistoryView(editor) {
  var dlg = null;
  var el = {};
  var file = '';            // whose versions are listed
  var versions = [];
  var groups = [];
  var expanded = new Set(); // positions in `groups`
  var rows = [];            // { i, base, group, isGroup, el, center }
  var selected = -1;        // position in `rows`
  var markerY = 0;          // --marker-y in styles.css
  var mode = 'source';
  var edits = [];
  var editAt = -1;
  var shownKey = '';
  var shown = null;         // { mode, source } of the version on screen
  var places = {};          // scroll position of each mode
  var autoTop = null;       // where show() scrolled to by itself, null once the reader has a place
  var loadSeq = 0;
  var rendered = new Map(); // pages of each compared pair, null when it cannot be rendered
  var preparing = '';       // the pair being rendered in the background
  var stats = new Map();
  var timers = {};

  function build() {
    dlg = document.createElement('dialog');
    dlg.className = 'history-view';
    dlg.setAttribute('aria-labelledby', 'historyTitle');
    dlg.innerHTML =
      '<section class="history-main">' +
        '<div class="history-chrome">' +
        '<header class="history-head">' +
          '<button type="button" class="tb-btn history-back" data-tooltip="Back to document" data-kbd="Esc" aria-label="Back to document">' + icon('arrowLeft') + '</button>' +
          '<h1 class="history-title" id="historyTitle"></h1>' +
          '<button type="button" class="side-btn history-restore">Restore this version</button>' +
          '<div class="menu-wrap">' +
            '<button type="button" class="btn btn-export" data-menu-toggle="menuHistoryExport" aria-haspopup="menu">' + icon('export') + '<span>Export</span></button>' +
            // The same items as the main Export menu; executeAction sends
            // them back here while the view is open.
            '<div class="dropdown-menu align-right" id="menuHistoryExport" role="menu">' + document.getElementById('menuExport').innerHTML + '</div>' +
          '</div>' +
        '</header>' +
        '<div class="history-bar">' +
          '<button type="button" class="tb-btn" data-action="print" data-tooltip="Print this version" aria-label="Print this version">' + icon('printer') + '</button>' +
          '<div class="history-modes" role="group" aria-label="Show changes in">' +
            '<span class="history-mode-indicator" aria-hidden="true"></span>' +
            '<button type="button" data-history-mode="source">Source</button>' +
            '<button type="button" data-history-mode="document"><span>Document</span><span class="history-spinner" aria-hidden="true"></span></button>' +
          '</div>' +
          '<select class="tb-select history-file" aria-label="File"></select>' +
          '<span class="history-count" role="status"></span>' +
          '<button type="button" class="tb-btn" data-history-step="-1" data-tooltip="Previous edit" aria-label="Previous edit">' + icon('caretUp') + '</button>' +
          '<button type="button" class="tb-btn" data-history-step="1" data-tooltip="Next edit" aria-label="Next edit">' + icon('caretDown') + '</button>' +
        '</div>' +
        '</div>' +
        '<div class="history-stage" tabindex="0" role="region" aria-label="Selected version"></div>' +
      '</section>' +
      '<aside class="history-panel" aria-label="Versions">' +
        '<h2 class="history-panel-title">Version history</h2>' +
        '<div class="history-timeline">' +
          '<div class="history-scroller" tabindex="0" role="region" aria-label="Timeline of versions"><div class="history-list"></div></div>' +
          '<div class="history-marker" aria-hidden="true"><span class="history-marker-time"></span></div>' +
        '</div>' +
      '</aside>';
    document.body.appendChild(dlg);
    attachGlass(dlg);
    initSegmentedSwitch(dlg.querySelector('.history-modes'), '.history-modes button', 'history', '.history-mode-indicator');

    el.title = dlg.querySelector('.history-title');
    el.restore = dlg.querySelector('.history-restore');
    el.file = dlg.querySelector('.history-file');
    el.documentTab = dlg.querySelector('[data-history-mode="document"]');
    el.count = dlg.querySelector('.history-count');
    el.stage = dlg.querySelector('.history-stage');
    el.timeline = dlg.querySelector('.history-timeline');
    el.scroller = dlg.querySelector('.history-scroller');
    el.list = dlg.querySelector('.history-list');
    el.markerTime = dlg.querySelector('.history-marker-time');

    dlg.querySelector('.history-back').addEventListener('click', function() { dlg.close(); });
    dlg.addEventListener('close', onClose);
    dlg.addEventListener('click', onClick);
    dlg.addEventListener('keydown', function(e) {
      // Esc closes an open menu first (main.js does that), then the view.
      if (e.key === 'Escape' && dlg.querySelector('.dropdown-menu.open')) e.preventDefault();
    });
    el.restore.addEventListener('click', restore);
    el.file.addEventListener('change', function() { showFile(el.file.value); });
    el.scroller.addEventListener('scroll', onScroll, { passive: true });
    el.scroller.addEventListener('keydown', onTimelineKey);
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(function() { if (isOpen()) layout(); }).observe(el.scroller);
    }
  }

  function isOpen() {
    return Boolean(dlg && dlg.open);
  }

  function open() {
    if (isOpen()) return;
    editor.syncToVFS();
    capture(TypstVFS.activeFile, editor.rawSource);
    if (!listVersions(TypstVFS.activeFile).length) {
      showToast('No version history for this file yet');
      return;
    }
    if (!dlg) build();
    // Only what is inside the dialog is drawn above the page.
    ['uiTooltip', 'statusToast'].forEach(function(id) {
      var node = document.getElementById(id);
      if (node) dlg.appendChild(node);
    });
    dlg.showModal();
    window.addEventListener('keydown', guardShortcuts, true);
    window.addEventListener('paste', stopEvent, true);
    var active = TypstVFS.normalizePath(TypstVFS.activeFile);
    el.file.innerHTML = Object.keys(TypstVFS.files).filter(function(name) {
      var entry = TypstVFS.files[name];
      return name === active || (/\.typ$/i.test(name) && entry.kind === 'text' && entry.content.trim());
    }).sort().map(function(name) { return '<option>' + escapeHtml(name) + '</option>'; }).join('');
    showFile(active);
    el.scroller.focus({ preventScroll: true });
  }

  function currentSource() {
    if (file === TypstVFS.normalizePath(TypstVFS.activeFile)) return editor.rawSource;
    var entry = TypstVFS.getFile(file, null, false);
    return entry ? entry.content : '';
  }

  function showFile(path) {
    loadSeq++;
    file = path;
    el.file.value = path;
    capture(file, currentSource());
    versions = listVersions(file);
    groups = groupVersions(versions);
    expanded.clear();
    rendered.clear();
    stats.clear();
    rows = [];
    edits = [];
    selected = -1;
    shownKey = '';
    shown = null;
    places = {};
    preparing = '';
    mode = 'source';
    markMode();
    el.stage.classList.remove('is-loading');
    el.stage.innerHTML = '';
    if (versions.length) renderRows({ i: 0, isGroup: true });
  }

  function onClose() {
    loadSeq++;
    Object.keys(timers).forEach(function(k) { clearTimeout(timers[k]); });
    window.removeEventListener('keydown', guardShortcuts, true);
    window.removeEventListener('paste', stopEvent, true);
    dlg.querySelectorAll('.dropdown-menu.open').forEach(function(m) { m.classList.remove('open'); });
    ['uiTooltip', 'statusToast'].forEach(function(id) {
      var node = document.getElementById(id);
      if (node) document.body.appendChild(node);
    });
    el.stage.innerHTML = '';
    el.list.innerHTML = '';
    versions = [];
    rows = [];
    edits = [];
    shown = null;
    preparing = '';
    rendered.clear();
    if (editor.viewMode === 'wysiwyg') editor.hiddenInput.focus({ preventScroll: true });
  }

  function stopEvent(e) {
    e.stopImmediatePropagation();
  }

  // The editor's shortcuts listen on the document and would act on the page
  // behind the view.
  function guardShortcuts(e) {
    if (!e.metaKey && !e.ctrlKey && !e.altKey) return;
    var key = e.key.toLowerCase();
    e.stopImmediatePropagation();
    if ('skop\\'.indexOf(key) !== -1) e.preventDefault();
    if ((e.metaKey || e.ctrlKey) && key === 'p') exportVersion('print');
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && key === 's') exportVersion('save-pdf-tab');
  }

  function onClick(e) {
    var target = e.target.closest('[data-history-mode], [data-history-step], [data-history-toggle], [data-history-row]');
    if (!target) return;
    var data = target.dataset;
    if (data.historyMode) setMode(data.historyMode);
    else if (data.historyStep) stepEdit(Number(data.historyStep));
    else if (data.historyToggle) toggleGroup(Number(data.historyToggle));
    else scrollToRow(Number(data.historyRow), true);
  }

  // --- Timeline -----------------------------------------------------------

  function rowHtml(row, position) {
    var v = versions[row.i];
    var group = groups[row.group];
    var isOpenGroup = expanded.has(row.group);
    var classes = 'history-row' + (row.isGroup ? ' is-group' : ' is-child') +
      (position === 0 ? ' is-first' : '') + (position === rows.length - 1 ? ' is-last' : '');
    var toggle = row.isGroup && group.length > 1
      ? '<button type="button" class="history-toggle" data-history-toggle="' + row.group + '" aria-expanded="' + isOpenGroup + '" aria-label="' +
        (isOpenGroup ? 'Hide' : 'Show') + ' detailed versions">' + icon('caretRight') + '</button>'
      : '';
    var name = row.i === 0 && row.isGroup ? 'Current version' : '';
    var count = row.isGroup && group.length > 1 ? group.length + ' versions' : '';
    return '<div class="' + classes + '">' + toggle +
      '<button type="button" class="history-pick" data-history-row="' + position + '">' +
        '<span class="history-time">' + escapeHtml(formatTime(v.t)) + '</span>' +
        '<span class="history-meta">' + [name, count].filter(Boolean).join(' · ') + '</span>' +
        '<span class="history-stats"></span>' +
      '</button></div>';
  }

  // Rebuild the list, keeping row `keep` under the marker. If it was folded
  // away, its group takes its place.
  function renderRows(keep) {
    rows = [];
    groups.forEach(function(group, g) {
      var isOpenGroup = expanded.has(g);
      // A group shows everything that changed during it, against the version
      // before it; the first group ever has only its own oldest version for
      // that. Unfolded, it also lists each version with its own changes.
      var before = Math.min(group[group.length - 1] + 1, versions.length - 1);
      rows.push({ i: group[0], base: before > group[0] ? before : versions.length, group: g, isGroup: true });
      if (isOpenGroup) group.forEach(function(i) { rows.push({ i: i, base: i + 1, group: g, isGroup: false }); });
    });
    var html = '';
    var day = '';
    rows.forEach(function(row, position) {
      var label = dayLabel(versions[row.i].t);
      if (label !== day) {
        html += '<div class="history-day' + (position === 0 ? ' is-first' : '') + '">' + escapeHtml(label) + '</div>';
        day = label;
      }
      html += rowHtml(row, position);
    });
    el.list.innerHTML = html;
    el.list.querySelectorAll('.history-row').forEach(function(node, position) { rows[position].el = node; });

    var next = rows.findIndex(function(r) { return r.i === keep.i && r.isGroup === keep.isGroup; });
    if (next === -1) next = rows.findIndex(function(r) { return r.isGroup && groups[r.group].indexOf(keep.i) !== -1; });
    selected = -1;
    select(Math.max(0, next));
    layout();
    fillStats();
  }

  // Pad the list so that the first and last versions can reach the marker.
  function layout() {
    if (!rows.length) return;
    markerY = parseFloat(getComputedStyle(dlg).getPropertyValue('--marker-y'));
    el.list.style.paddingTop = '0px';
    el.list.style.paddingBottom = '0px';
    var centerOf = function(row) { return row.el.offsetTop + row.el.offsetHeight / 2; };
    var top = Math.max(0, markerY - centerOf(rows[0]));
    var bottom = Math.max(0, el.scroller.clientHeight - markerY - (el.list.offsetHeight - centerOf(rows[rows.length - 1])));
    el.list.style.paddingTop = top + 'px';
    el.list.style.paddingBottom = bottom + 'px';
    rows.forEach(function(row) { row.center = centerOf(row); });
    scrollToRow(selected, false);
  }

  function scrollToRow(position, animate) {
    var row = rows[position];
    if (!row) return;
    var smooth = animate && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scroller.scrollTo({ top: row.center - markerY, behavior: smooth ? 'smooth' : 'instant' });
  }

  function onScroll() {
    cancelAnimationFrame(timers.frame);
    timers.frame = requestAnimationFrame(function() {
      if (!rows.length || !isOpen()) return;
      var y = el.scroller.scrollTop + markerY;
      var nearest = 0;
      rows.forEach(function(row, i) {
        if (Math.abs(row.center - y) < Math.abs(rows[nearest].center - y)) nearest = i;
      });
      // Between two versions the marker shows the time in between.
      var above = rows[nearest].center <= y || nearest === 0 ? nearest : nearest - 1;
      var below = Math.min(rows.length - 1, above + 1);
      var span = rows[below].center - rows[above].center;
      var part = span ? Math.max(0, Math.min(1, (y - rows[above].center) / span)) : 0;
      if (Math.abs(rows[nearest].center - y) < 2) part = nearest === above ? 0 : 1;
      var ta = versions[rows[above].i].t;
      el.markerTime.textContent = fullLabel(ta + (versions[rows[below].i].t - ta) * part);
      if (nearest !== selected) {
        select(nearest);
        el.timeline.classList.add('is-scrubbing');
      }
      clearTimeout(timers.scrub);
      timers.scrub = setTimeout(function() { el.timeline.classList.remove('is-scrubbing'); }, 700);
    });
  }

  function onTimelineKey(e) {
    var row = rows[selected];
    if (!row) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      scrollToRow(Math.max(0, Math.min(rows.length - 1, selected + (e.key === 'ArrowDown' ? 1 : -1))), false);
    } else if (e.key === 'ArrowRight' && !expanded.has(row.group)) {
      toggleGroup(row.group);
    } else if (e.key === 'ArrowLeft' && expanded.has(row.group)) {
      toggleGroup(row.group);
    } else {
      return;
    }
    e.preventDefault();
  }

  function toggleGroup(g) {
    if (groups[g].length < 2) return;
    var keep = rows[selected];
    var refocus = document.activeElement && document.activeElement.classList.contains('history-toggle');
    if (expanded.has(g)) expanded.delete(g);
    else expanded.add(g);
    renderRows(keep);
    if (refocus) el.list.querySelector('[data-history-toggle="' + g + '"]').focus({ preventScroll: true });
  }

  function select(position) {
    if (position === selected) return;
    selected = position;
    rows.forEach(function(row, i) {
      row.el.classList.toggle('is-selected', i === position);
      var pick = row.el.querySelector('.history-pick');
      if (i === position) pick.setAttribute('aria-current', 'true');
      else pick.removeAttribute('aria-current');
    });
    var version = versions[rows[position].i];
    el.title.textContent = fullLabel(version.t);
    el.restore.disabled = version.source === currentSource();
    // Wait for the scroll to settle before compiling anything.
    clearTimeout(timers.load);
    timers.load = setTimeout(load, shownKey ? 160 : 0);
  }

  // Word counts take a moment on long documents, so they fill in one by one.
  function fillStats() {
    clearTimeout(timers.stats);
    var queue = rows.slice();
    var step = function() {
      var row = queue.shift();
      if (!row) return;
      var base = versions[row.base];
      var text = 'First saved version';
      if (base) {
        var key = row.base + '>' + row.i;
        if (!stats.has(key)) stats.set(key, wordStats(base.source, versions[row.i].source));
        var s = stats.get(key);
        text = [s.added ? '+' + s.added : '', s.removed ? '−' + s.removed : ''].filter(Boolean).join(' ');
        text = text ? text + (s.added + s.removed === 1 ? ' word' : ' words') : 'Spacing only';
      }
      row.el.querySelector('.history-stats').textContent = text;
      timers.stats = setTimeout(step, 0);
    };
    step();
  }

  // --- Selected version ---------------------------------------------------

  function setMode(next) {
    mode = next;
    markMode();
    if (rows.length) load();
  }

  function markMode() {
    dlg.querySelectorAll('[data-history-mode]').forEach(function(b) {
      b.setAttribute('aria-pressed', String(b.dataset.historyMode === mode));
    });
  }

  // The tab opens once the pages of the selected version are there.
  function markDocumentTab(pair) {
    var done = rendered.has(pair);
    var failed = done && !rendered.get(pair);
    el.documentTab.classList.toggle('is-preparing', !done);
    el.documentTab.setAttribute('aria-busy', String(!done));
    el.documentTab.disabled = mode !== 'document' && (!done || failed);
    el.documentTab.title = failed ? 'This version could not be rendered' : done ? '' : 'Rendering this version…';
  }

  async function load() {
    clearTimeout(timers.load);
    var row = rows[selected];
    if (!row || !isOpen()) return;
    var version = versions[row.i];
    var base = versions[row.base] || version;
    var pair = row.base + '>' + row.i;
    var key = mode + ':' + pair;
    var seq = ++loadSeq;
    markDocumentTab(pair);
    if (key !== shownKey) {
      if (mode === 'source') {
        var colors = await Promise.all([sourceColors(base.source), sourceColors(version.source)]);
        if (seq !== loadSeq) return;
        show(key, sourceDiffHtml(base.source, version.source, colors[0], colors[1]), version.source);
      } else if (rendered.has(pair)) {
        showDocument(key, rendered.get(pair), version.source);
      } else {
        el.stage.classList.add('is-loading');
      }
    }
    if (!rendered.has(pair)) prepareDocument(pair, base.source, version.source);
  }

  // Render the version with its changes marked, out of sight.
  async function prepareDocument(pair, before, after) {
    if (preparing === pair) return;
    preparing = pair;
    var path = file;
    var parts = documentFiles(editor.rawSource).parts;
    var root = parts.indexOf(path) !== -1 ? projectRoot(editor.rawSource) : path;
    var pages = null;
    try {
      var result = await renderDiff(before, after, function(source) {
        if (preparing !== pair || path !== file) throw STALE;
        return TypstWasmBridge.renderStandalone(source, path, root);
      });
      pages = result && result.pages;
    } catch (err) {
      if (err === STALE) return;
      console.warn('Could not render the version diff:', err);
    }
    if (preparing !== pair || path !== file) return;
    preparing = '';
    if (rendered.size >= MAX_CACHED) rendered.delete(rendered.keys().next().value);
    rendered.set(pair, pages);
    load();
  }

  function showDocument(key, pages, source) {
    if (!pages) {
      return show(key, '<div class="history-message">This version could not be rendered. ' +
        '<button type="button" class="side-btn" data-history-mode="source">Show source changes</button></div>');
    }
    show(key, '<div class="history-pages">' + pages.map(function(svg) {
      return '<div class="svg-page-card">' + themeSvgColors(svg) + '</div>';
    }).join('') + '</div>', source);
  }

  // Coloured by Typst's own parser, like the source editor.
  async function sourceColors(source) {
    if (!TypstWasmBridge.ready) return [];
    try {
      return semanticRanges(source, await TypstWasmBridge.getSemanticTokens(source));
    } catch (err) {
      console.warn('Could not highlight this version:', err);
      return [];
    }
  }

  // The reader's place: the scroll position, and in the source also the line
  // at the top, since lines above it come and go between versions.
  function readPlace() {
    var place = { top: el.stage.scrollTop, source: shown.source, line: 0, offset: 0 };
    place.moved = autoTop === null || Math.abs(place.top - autoTop) > 2;
    if (shown.mode === 'source' && place.top > 0) {
      var top = el.stage.getBoundingClientRect().top;
      var row = Array.from(el.stage.querySelectorAll('[data-line]')).find(function(node) {
        return node.getBoundingClientRect().bottom > top;
      });
      if (row) {
        place.line = Number(row.dataset.line);
        place.offset = row.getBoundingClientRect().top - top;
      }
    }
    return place;
  }

  function restorePlace(place, source) {
    el.stage.scrollTop = place.top;
    if (!place.line) return;
    var row = el.stage.querySelector('[data-line="' + mapLine(place.line, place.source, source) + '"]');
    if (row) el.stage.scrollTop += row.getBoundingClientRect().top - el.stage.getBoundingClientRect().top - place.offset;
  }

  // `source` is the version shown; without it, `html` is only a message.
  function show(key, html, source) {
    if (shown) places[shown.mode] = readPlace();
    el.stage.classList.remove('is-loading');
    el.stage.innerHTML = html;
    shown = source === undefined ? null : { mode: mode, source: source };
    var place = shown && places[mode];
    var isKept = Boolean(place && place.moved);
    if (isKept) restorePlace(place, source);
    else el.stage.scrollTop = 0;
    shownKey = key;
    edits = mode === 'source' ? Array.from(el.stage.querySelectorAll('[data-edit]')) : findRenderedEdits();
    // Each version opens at its first change, until the reader scrolls: then
    // their place is kept.
    editAt = !isKept && edits.length ? 0 : -1;
    if (editAt === 0) revealEdit(0);
    autoTop = isKept ? null : el.stage.scrollTop;
    updateCount();
  }

  // Neighbouring runs of marked text count as one edit.
  function findRenderedEdits() {
    var found = [];
    var inEdit = false;
    el.stage.querySelectorAll('.typst-text, [stroke*="' + CHANGE_COLOR + '" i]').forEach(function(node) {
      var marked = node.outerHTML.toLowerCase().indexOf(CHANGE_COLOR) !== -1;
      if (marked && !inEdit) found.push(node);
      inEdit = marked;
    });
    return found;
  }

  function updateCount() {
    var row = rows[selected];
    var total = edits.length;
    el.count.textContent = !versions[row.base] ? 'First saved version'
      : !total ? (mode === 'source' ? 'No edits' : 'No visible edits')
      : editAt >= 0 ? 'Edit ' + (editAt + 1) + ' of ' + total
      : 'Total: ' + total + (total === 1 ? ' edit' : ' edits');
    dlg.querySelectorAll('[data-history-step]').forEach(function(b) { b.disabled = !total; });
  }

  function revealEdit(i) {
    var top = edits[i].getBoundingClientRect().top - el.stage.getBoundingClientRect().top;
    el.stage.scrollTop += top - el.stage.clientHeight / 3;
  }

  function stepEdit(dir) {
    if (!edits.length) return;
    editAt = editAt < 0 ? (dir > 0 ? 0 : edits.length - 1) : (editAt + dir + edits.length) % edits.length;
    revealEdit(editAt);
    updateCount();
  }

  // --- Actions ------------------------------------------------------------

  async function exportVersion(action) {
    var row = rows[selected];
    if (!row) return;
    var version = versions[row.i];
    var target = { file: file, source: version.source, suffix: fileSuffix(version.t), svg: null, pages: [] };
    if (action.indexOf('export-') === 0) {
      showToast('Preparing this version…');
      var out = await TypstWasmBridge.renderStandalone(version.source, file);
      if (!out.svg) {
        showToast('This version has errors: ' + (out.errors[0] ? out.errors[0].message : 'it could not be compiled'));
        return;
      }
      target.svg = out.svg;
      target.pages = out.pages;
    }
    await editor.executeAction(action, target);
    // The PDF compile left this version's text in the compiler; make the next
    // sync put the current text back.
    delete TypstVFS._syncedSignatures['/' + file];
  }

  function restore() {
    var version = versions[rows[selected].i];
    var path = file;
    dlg.close();
    if (path !== TypstVFS.normalizePath(TypstVFS.activeFile)) editor.switchToFile(path);
    capture(TypstVFS.activeFile, editor.rawSource);
    editor.pushUndo();
    editor.destroyActiveInlineCm();
    editor.rawSource = version.source;
    editor.cursors = [{ anchor: 0, head: 0, preferredX: null }];
    editor.render();
    capture(TypstVFS.activeFile, editor.rawSource);
    showToast('Restored the version from ' + fullLabel(version.t));
  }

  return { open: open, isOpen: isOpen, exportVersion: exportVersion };
}
