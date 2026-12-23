export function initSegmentedSwitch(root, buttonSelector, prefix, indicatorSelector) {
  if (!root) return null;

  const indicator = root.querySelector(indicatorSelector);
  const buttons = Array.from(root.querySelectorAll(buttonSelector));
  if (!indicator || buttons.length === 0) return null;

  const getSelectedButton = () => buttons.find((button) =>
    button.classList.contains('active') || button.getAttribute('aria-selected') === 'true' ||
    button.getAttribute('aria-pressed') === 'true'
  ) || buttons[0];
  let selectedButton = getSelectedButton();
  let hoveredButton = null;
  let resizeFrame = 0;

  function moveIndicatorTo(button, animate = true) {
    if (!button) return;

    const switchRect = root.getBoundingClientRect();
    const buttonRect = button.getBoundingClientRect();
    const x = buttonRect.left - switchRect.left - root.clientLeft;

    if (!animate) root.classList.add('is-resizing');

    indicator.style.setProperty('--' + prefix + '-indicator-x', `${x}px`);
    indicator.style.setProperty('--' + prefix + '-indicator-width', `${buttonRect.width}px`);
    buttons.forEach((item) => item.classList.toggle('is-indicated', item === button));

    if (!animate) {
      indicator.getBoundingClientRect();
      cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(() => root.classList.remove('is-resizing'));
    }
  }

  buttons.forEach((button) => {
    button.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'touch') return;
      hoveredButton = button;
      moveIndicatorTo(button);
    });
  });

  root.addEventListener('pointerleave', () => {
    hoveredButton = null;
    moveIndicatorTo(selectedButton);
  });

  const selectionObserver = new MutationObserver(() => {
    const nextSelectedButton = getSelectedButton();
    if (nextSelectedButton === selectedButton) return;

    selectedButton = nextSelectedButton;
    hoveredButton = null;
    moveIndicatorTo(selectedButton);
    requestAnimationFrame(() => moveIndicatorTo(selectedButton));
  });
  buttons.forEach((button) => {
    selectionObserver.observe(button, {
      attributes: true,
      attributeFilter: ['class', 'aria-selected', 'aria-pressed'],
    });
  });

  if (typeof ResizeObserver !== 'undefined') {
    const resizeObserver = new ResizeObserver(() => {
      cancelAnimationFrame(resizeFrame);
      moveIndicatorTo(hoveredButton || selectedButton, false);
    });
    resizeObserver.observe(root);
  }

  root.addEventListener('segmented:refresh', () => {
    moveIndicatorTo(hoveredButton || selectedButton, false);
  });

  moveIndicatorTo(selectedButton, false);
  requestAnimationFrame(() => root.classList.add('is-ready'));
  return () => moveIndicatorTo(selectedButton, false);
}

export function initModeSwitch() {
  return initSegmentedSwitch(document.querySelector('.mode-switch'), '.mode-switch-btn', 'mode', '.mode-switch-indicator');
}

export function initSidebarTabs() {
  return initSegmentedSwitch(document.querySelector('.sidebar-tabs'), '.sidebar-tab', 'sidebar', '.sidebar-tab-indicator');
}
