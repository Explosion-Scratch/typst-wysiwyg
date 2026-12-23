// Number fields you can type into, step with ↑/↓, or drag vertically to
// scrub (like the zoom box in design tools). A press without movement just
// focuses the field for typing.
//
// opts: { get(): number, preview(n), commit(n), step, min, max, pxPerStep, format(n) }
export function makeScrubbable(input, opts) {
  var step = opts.step || 1;
  var pxPerStep = opts.pxPerStep || 4;
  var format = opts.format || function(n) { return String(n); };
  function clamp(n) {
    return Math.max(opts.min, Math.min(opts.max, Math.round(n / step) * step));
  }

  input.classList.add('scrub-input');

  input.addEventListener('pointerdown', function(e) {
    if (e.button !== 0 || document.activeElement === input) return;
    e.preventDefault();
    var startY = e.clientY;
    var startVal = opts.get();
    var cur = startVal;
    var scrubbing = false;
    function move(ev) {
      var dy = startY - ev.clientY;
      if (!scrubbing && Math.abs(dy) < 3) return;
      if (!scrubbing) {
        scrubbing = true;
        document.body.classList.add('scrubbing');
      }
      var next = clamp(startVal + Math.round(dy / pxPerStep) * step);
      if (next !== cur) {
        cur = next;
        input.value = format(cur);
        if (opts.preview) opts.preview(cur);
      }
    }
    function up() {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('scrubbing');
      if (scrubbing) {
        if (cur !== startVal) opts.commit(cur);
      } else {
        input.focus();
        input.select();
      }
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });

  input.addEventListener('keydown', function(e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      var n = parseFloat(input.value);
      if (isFinite(n) && n > 0) opts.commit(clamp(n));
      input.blur();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      input.value = format(opts.get());
      input.blur();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      opts.commit(clamp(opts.get() + (e.key === 'ArrowUp' ? step : -step)));
      input.value = format(opts.get());
      input.select();
    }
  });

  input.addEventListener('blur', function() {
    input.value = format(opts.get());
  });
}
