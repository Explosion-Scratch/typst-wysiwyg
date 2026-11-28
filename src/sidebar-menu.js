var nativeFocusGroup = 'focusGroup' in HTMLElement.prototype;
var keyboardOpen = new WeakSet();

function menuForTrigger(trigger) {
  var id = trigger.getAttribute('commandfor') || trigger.getAttribute('popovertarget');
  return id ? document.getElementById(id) : null;
}

function upgradeTrigger(trigger) {
  if (!trigger || !trigger.hasAttribute('popovertarget') || !('command' in HTMLButtonElement.prototype)) return;
  trigger.setAttribute('commandfor', trigger.getAttribute('popovertarget'));
  trigger.setAttribute('command', 'toggle-popover');
  trigger.removeAttribute('popovertarget');
}

function menuItems(menu) {
  var group = menu.querySelector('[focusgroup~="menu"]') || menu;
  return Array.from(group.querySelectorAll('button:not([disabled])')).filter(function(item) {
    return item.closest('[focusgroup]') === group;
  });
}

function closeSideMenus() {
  document.querySelectorAll('.side-popover:popover-open').forEach(function(menu) {
    menu.hidePopover();
  });
}

function positionFallback(menu, trigger) {
  if (CSS.supports('position-area', 'block-end')) return;
  var rect = trigger.getBoundingClientRect();
  menu.style.position = 'fixed';
  menu.style.inset = 'auto';
  menu.style.margin = '0';
  menu.style.left = '0px';
  menu.style.top = '0px';
  var width = menu.offsetWidth;
  var height = menu.offsetHeight;
  menu.style.left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width)) + 'px';
  menu.style.top = Math.max(8, Math.min(window.innerHeight - height - 8, rect.bottom + 4)) + 'px';
}

export function initSidebarMenus() {
  document.querySelectorAll('[popovertarget]').forEach(upgradeTrigger);

  document.addEventListener('pointerover', function(event) {
    var trigger = event.target.closest && event.target.closest('.file-menu-trigger');
    if (trigger) upgradeTrigger(trigger);
  }, true);
  document.addEventListener('focusin', function(event) {
    var trigger = event.target.closest && event.target.closest('.file-menu-trigger');
    if (trigger) upgradeTrigger(trigger);
  }, true);

  document.addEventListener('toggle', function(event) {
    var menu = event.target;
    if (!menu.classList || !menu.classList.contains('side-popover')) return;
    var trigger = document.querySelector('[commandfor="' + menu.id + '"], [popovertarget="' + menu.id + '"]');
    if (trigger) trigger.setAttribute('aria-expanded', event.newState === 'open' ? 'true' : 'false');
    if (event.newState !== 'open') return;
    positionFallback(menu, trigger);
    if (!nativeFocusGroup) {
      var group = menu.querySelector('[focusgroup~="menu"]');
      if (group) {
        group.setAttribute('role', 'menu');
        menuItems(menu).forEach(function(item) {
          if (!item.hasAttribute('role')) item.setAttribute('role', 'menuitem');
        });
      }
    }
    if (trigger && keyboardOpen.has(menu)) {
      keyboardOpen.delete(menu);
      var first = menuItems(menu)[0];
      if (first) first.focus({ preventScroll: true });
    }
  }, true);

  document.addEventListener('keydown', function(event) {
    var trigger = event.target.closest && event.target.closest('.side-menu-trigger, .file-menu-trigger');
    if (trigger && (event.key === 'Enter' || event.key === ' ')) {
      var keyboardMenu = menuForTrigger(trigger);
      if (keyboardMenu) keyboardOpen.add(keyboardMenu);
    }
    if (trigger && event.key === 'ArrowDown') {
      event.preventDefault();
      var menu = menuForTrigger(trigger);
      if (!menu) return;
      keyboardOpen.add(menu);
      if (!menu.matches(':popover-open')) trigger.click();
      else {
        keyboardOpen.delete(menu);
        var first = menuItems(menu)[0];
        if (first) first.focus();
      }
      return;
    }
    if (nativeFocusGroup || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    var group = event.target.closest && event.target.closest('[focusgroup~="menu"]');
    if (!group) return;
    var items = menuItems(group.closest('.side-popover'));
    var current = items.indexOf(document.activeElement);
    if (current < 0) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    var next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 :
      (current + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
    items[next].focus({ preventScroll: true });
  }, true);

  document.addEventListener('click', function(event) {
    var trigger = event.target.closest && event.target.closest('.side-menu-trigger, .file-menu-trigger');
    if (trigger && event.detail === 0) {
      var menu = menuForTrigger(trigger);
      if (menu) keyboardOpen.add(menu);
    }
    if (event.target.closest && event.target.closest('.side-popover button')) {
      setTimeout(closeSideMenus, 0);
    }
  });

  document.addEventListener('focusin', function(event) {
    if (!event.target.closest || !event.target.closest('.side-popover, .side-menu-trigger, .file-menu-trigger')) closeSideMenus();
  });
}
