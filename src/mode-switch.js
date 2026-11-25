export function initModeSwitch() {
  const modeSwitch = document.querySelector('.mode-switch');
  if (!modeSwitch) return;

  const indicator = modeSwitch.querySelector('.mode-switch-indicator');
  const buttons = Array.from(modeSwitch.querySelectorAll('.mode-switch-btn'));
  if (!indicator || buttons.length === 0) return;

  const getSelectedButton = () => buttons.find((button) => button.classList.contains('active')) || buttons[0];
  let selectedButton = getSelectedButton();
  let hoveredButton = null;
  let resizeFrame = 0;

  function moveIndicatorTo(button, animate = true) {
    if (!button) return;

    const switchRect = modeSwitch.getBoundingClientRect();
    const buttonRect = button.getBoundingClientRect();
    const x = buttonRect.left - switchRect.left - modeSwitch.clientLeft;

    if (!animate) modeSwitch.classList.add('is-resizing');

    indicator.style.setProperty('--mode-indicator-x', `${x}px`);
    indicator.style.setProperty('--mode-indicator-width', `${buttonRect.width}px`);
    buttons.forEach((item) => item.classList.toggle('is-indicated', item === button));

    if (!animate) {
      indicator.getBoundingClientRect();
      cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(() => modeSwitch.classList.remove('is-resizing'));
    }
  }

  buttons.forEach((button) => {
    button.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'touch') return;
      hoveredButton = button;
      moveIndicatorTo(button);
    });
  });

  modeSwitch.addEventListener('pointerleave', () => {
    hoveredButton = null;
    moveIndicatorTo(selectedButton);
  });

  const selectionObserver = new MutationObserver(() => {
    const nextSelectedButton = getSelectedButton();
    if (nextSelectedButton === selectedButton) return;

    selectedButton = nextSelectedButton;
    hoveredButton = null;
    moveIndicatorTo(selectedButton);
  });
  buttons.forEach((button) => {
    selectionObserver.observe(button, {
      attributes: true,
      attributeFilter: ['class']
    });
  });

  if (typeof ResizeObserver !== 'undefined') {
    const resizeObserver = new ResizeObserver(() => {
      cancelAnimationFrame(resizeFrame);
      moveIndicatorTo(hoveredButton || selectedButton, false);
    });
    resizeObserver.observe(modeSwitch);
  }

  moveIndicatorTo(selectedButton, false);
  requestAnimationFrame(() => modeSwitch.classList.add('is-ready'));
}
