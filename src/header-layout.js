// Header behaviour, modelled on Google Docs:
// - The toolbar stays on one line. Groups carry data-priority (0 = always
//   shown, 1 = most needed … 4 = least needed); when space runs out the
//   lowest-priority groups hide first, rightmost first. Every hidden tool is
//   still in the menubar.
// - The caret at the toolbar's end hides the title bar and menus (⌃⇧F).

import { isTouch } from './view-insets.js';

var STORAGE_KEY = 'typst-wysiwyg:menus-hidden';

export function initHeaderLayout() {
  var chrome = document.getElementById('appChrome');
  var scroller = document.getElementById('formatbarScroll');
  var toggle = document.getElementById('btnToggleTools');
  if (!chrome || !scroller) return { toggleMenus: function() {} };

  var groups = Array.from(scroller.querySelectorAll(':scope > .tb-group'));
  var frame = 0;

  function fits() {
    return scroller.scrollWidth <= scroller.clientWidth + 1;
  }

  function layout() {
    groups.forEach(function(g) { g.hidden = false; });
    if (isTouch()) return; // swiped instead
    for (var p = 4; p >= 1 && !fits(); p--) {
      for (var i = groups.length - 1; i >= 0 && !fits(); i--) {
        if (Number(groups[i].getAttribute('data-priority')) === p) groups[i].hidden = true;
      }
    }
  }

  function schedule() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(layout);
  }

  function setMenusHidden(hidden) {
    chrome.setAttribute('data-menus', hidden ? 'hidden' : 'shown');
    var label = hidden ? 'Show the menus' : 'Hide the menus';
    if (toggle) {
      toggle.setAttribute('aria-expanded', hidden ? 'false' : 'true');
      toggle.setAttribute('data-tooltip', label);
      toggle.setAttribute('aria-label', label);
    }
    var item = document.querySelector('.menu-item[data-action="toggle-menus"] .menu-label');
    if (item) item.textContent = label;
    try { localStorage.setItem(STORAGE_KEY, hidden ? '1' : '0'); } catch (_) {}
    schedule();
    window.dispatchEvent(new Event('resize'));
  }

  function toggleMenus() {
    setMenusHidden(chrome.getAttribute('data-menus') !== 'hidden');
  }

  if (toggle) {
    toggle.addEventListener('click', function(e) {
      e.stopPropagation();
      toggleMenus();
    });
  }

  document.addEventListener('keydown', function(e) {
    if (e.ctrlKey && e.shiftKey && !e.metaKey && !e.altKey && e.code === 'KeyF') {
      e.preventDefault();
      toggleMenus();
    }
  });

  var stored = null;
  try { stored = localStorage.getItem(STORAGE_KEY); } catch (_) {}
  setMenusHidden(stored === '1');

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(schedule).observe(scroller);
  }
  window.addEventListener('resize', schedule);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(schedule);

  return { toggleMenus: toggleMenus };
}
