// Lightweight chrome tooltips for elements with [data-tooltip] (and optional
// [data-kbd]). One shared floating element, positioned below the target, so it
// is never clipped by toolbar overflow. Cold hover waits briefly; moving
// between buttons right after one was shown is instant, like native toolbars.

var SHOW_DELAY_MS = 450;
var WARM_WINDOW_MS = 400;

export function initTooltips() {
  var tip = document.getElementById('uiTooltip');
  if (!tip) return;

  var current = null;
  var showTimer = 0;
  var lastHiddenAt = 0;

  function render(target) {
    var label = target.getAttribute('data-tooltip') || '';
    var kbd = target.getAttribute('data-kbd');
    tip.textContent = label;
    if (kbd) {
      var k = document.createElement('kbd');
      k.textContent = kbd;
      tip.appendChild(k);
    }
  }

  function place(target) {
    var r = target.getBoundingClientRect();
    tip.style.left = '0px';
    tip.style.top = '0px';
    var tw = tip.offsetWidth;
    var th = tip.offsetHeight;
    var left = Math.max(6, Math.min(window.innerWidth - tw - 6, r.left + r.width / 2 - tw / 2));
    var below = r.bottom + 6;
    var top = below + th > window.innerHeight - 6 ? r.top - th - 6 : below;
    tip.style.left = Math.round(left) + 'px';
    tip.style.top = Math.round(top) + 'px';
  }

  function show(target) {
    if (!target.isConnected || target.classList.contains('menu-open')) return;
    current = target;
    render(target);
    place(target);
    tip.classList.add('open');
  }

  function hide() {
    clearTimeout(showTimer);
    if (tip.classList.contains('open')) lastHiddenAt = performance.now();
    tip.classList.remove('open');
    current = null;
  }

  function schedule(target) {
    clearTimeout(showTimer);
    var warm = performance.now() - lastHiddenAt < WARM_WINDOW_MS;
    if (warm || tip.classList.contains('open')) {
      show(target);
    } else {
      showTimer = setTimeout(function() { show(target); }, SHOW_DELAY_MS);
    }
  }

  document.addEventListener('pointerover', function(e) {
    if (e.pointerType === 'touch') return;
    var target = e.target.closest ? e.target.closest('[data-tooltip]') : null;
    if (target === current) return;
    if (!target) {
      hide();
      return;
    }
    if (current) hide();
    schedule(target);
  }, true);

  document.addEventListener('focusin', function(e) {
    var target = e.target.closest ? e.target.closest('[data-tooltip]') : null;
    if (target && target.matches(':focus-visible')) schedule(target);
  });
  document.addEventListener('focusout', hide);
  document.addEventListener('pointerdown', hide, true);
  document.addEventListener('keydown', hide, true);
  document.addEventListener('scroll', hide, true);
  window.addEventListener('blur', hide);
}
