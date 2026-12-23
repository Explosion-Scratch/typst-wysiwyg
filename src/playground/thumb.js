// A small picture of the open document's first page, for the home page.
import { TypstWasmBridge } from '../wasm-bridge.js';

var WIDTH = 400;

export function drawThumb() {
  var svg = TypstWasmBridge.getPageSvgs()[0];
  if (!svg) return Promise.resolve('');
  return new Promise(function(resolve) {
    var url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
    var img = new Image();
    var done = function(result) {
      URL.revokeObjectURL(url);
      resolve(result);
    };
    img.onerror = function() { done(''); };
    img.onload = function() {
      var canvas = document.createElement('canvas');
      canvas.width = WIDTH;
      canvas.height = Math.round(WIDTH * Math.min(3, img.naturalHeight / img.naturalWidth || Math.SQRT2));
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      try {
        done(canvas.toDataURL('image/jpeg', 0.75));
      } catch (_) {
        done('');
      }
    };
    img.src = url;
  });
}
