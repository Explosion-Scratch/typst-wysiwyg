// The document fills the window and scrolls underneath the header, sidebar and
// status bar. This measures what they cover; styles.css turns it into padding
// and scroll-padding of the workspace.

export function initViewInsets(onChange) {
  var area = document.querySelector('.main-area');
  var header = document.getElementById('appChrome');
  var footer = document.getElementById('statusFooter');
  var sidebar = document.getElementById('leftSidebar');
  var drawer = document.getElementById('debugDrawer');
  var phone = window.matchMedia('(max-width: 768px)');
  var GAP = 8; // around the floating panels
  var last = '';

  function measure() {
    var beside = function(panel) { return panel && panel.offsetWidth ? panel.offsetWidth + 2 * GAP : 0; };
    var sizes = {
      '--chrome-h': header.offsetHeight,
      '--footer-h': footer.offsetHeight,
      // On phones the sidebar lies over the page.
      '--side-w': phone.matches ? 0 : beside(sidebar),
      '--drawer-w': beside(drawer),
    };
    var key = JSON.stringify(sizes);
    if (key === last) return false;
    last = key;
    for (var name in sizes) area.style.setProperty(name, sizes[name] + 'px');
    return true;
  }

  function update() {
    if (measure()) onChange();
  }

  measure();
  phone.addEventListener('change', update);
  if (typeof ResizeObserver === 'undefined') {
    window.addEventListener('resize', update);
    return;
  }
  var observer = new ResizeObserver(update);
  [header, footer, sidebar, drawer].forEach(function(el) { if (el) observer.observe(el); });
}

// Whether the page is worked on with fingers: phones and tablets.
var fingers = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(pointer: coarse)') : null;
export function isTouch() { return Boolean(fingers && fingers.matches); }

// Whether text may take the focus unasked. With fingers that would bring up the
// keyboard on someone who is reading.
export function mayFocusText() {
  return !isTouch() || document.documentElement.classList.contains('keyboard-open');
}

// The height of the window above the on-screen keyboard.
export function windowHeight() {
  return isTouch() && window.visualViewport ? window.visualViewport.height : window.innerHeight;
}

// How much of a workspace is covered on each side, in px.
export function coveredBy(workspace) {
  var style = workspace && typeof getComputedStyle === 'function' ? getComputedStyle(workspace) : {};
  var px = function(value) { return parseFloat(value) || 0; };
  return {
    top: px(style.scrollPaddingTop),
    right: px(style.scrollPaddingRight),
    bottom: px(style.scrollPaddingBottom),
    left: px(style.scrollPaddingLeft),
  };
}
