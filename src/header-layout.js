// Keeps the header on one line. Toolbar groups carry data-priority
// (0 = always shown, 1 = most needed ... 4 = least needed). When the compact
// row runs out of room, the lowest-priority groups hide first, rightmost
// first. The expand button switches to a two-row header showing every tool;
// anything hidden is also reachable from Search menus.

var STORAGE_KEY = 'typst-wysiwyg:header-expanded';

export function initHeaderLayout() {
  var chrome = document.getElementById('appChrome');
  var scroller = document.getElementById('formatbarScroll');
  var toggle = document.getElementById('btnToggleTools');
  if (!chrome || !scroller || !toggle) return;

  var groups = Array.from(scroller.querySelectorAll(':scope > .tb-group'));
  var frame = 0;

  function isExpanded() {
    return chrome.getAttribute('data-layout') === 'expanded';
  }

  function fits() {
    return scroller.scrollWidth <= scroller.clientWidth + 1;
  }

  function layout() {
    groups.forEach(function(g) { g.hidden = false; });
    var hiddenCount = 0;
    if (!isExpanded()) {
      for (var p = 4; p >= 1 && !fits(); p--) {
        for (var i = groups.length - 1; i >= 0 && !fits(); i--) {
          if (Number(groups[i].getAttribute('data-priority')) === p) {
            groups[i].hidden = true;
            hiddenCount++;
          }
        }
      }
    }
    toggle.classList.toggle('has-hidden', hiddenCount > 0);
  }

  function schedule() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(layout);
  }

  function setExpanded(expanded) {
    chrome.setAttribute('data-layout', expanded ? 'expanded' : 'compact');
    toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    var label = expanded ? 'Fewer tools' : 'Show all tools';
    toggle.setAttribute('data-tooltip', label);
    toggle.setAttribute('aria-label', label);
    try { localStorage.setItem(STORAGE_KEY, expanded ? '1' : '0'); } catch (_) {}
    layout();
    window.dispatchEvent(new Event('resize'));
  }

  toggle.addEventListener('click', function(e) {
    e.stopPropagation();
    setExpanded(!isExpanded());
  });

  var stored = null;
  try { stored = localStorage.getItem(STORAGE_KEY); } catch (_) {}
  setExpanded(stored === '1');

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(schedule).observe(chrome);
  }
  window.addEventListener('resize', schedule);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(schedule);
}
