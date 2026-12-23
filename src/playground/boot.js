// Starts the single-file build (see scripts/single-file.js). Everything the
// app would load from a server is in this page instead, compressed, as
// <script type="text/plain" data-asset="name">. Requests for those names are
// answered from there; workers ask their page for them.
(async function() {
  var elements = new Map();
  var loaded = new Map();
  document.querySelectorAll('script[data-asset]').forEach(function(el) { elements.set(el.dataset.asset, el); });
  var names = Array.from(elements.keys());

  function decode(text) {
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(text);
    var binary = atob(text);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  async function unpack(el) {
    var packed = new Blob([decode(el.textContent)]);
    el.remove();
    var data = await new Response(packed.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    return new Blob([data], { type: el.dataset.type });
  }

  function load(name) {
    if (!loaded.has(name)) loaded.set(name, unpack(elements.get(name)));
    return loaded.get(name);
  }

  function nameOf(input) {
    return String(input && input.url || input).split(/[?#]/)[0].split('/').pop();
  }

  var realFetch = window.fetch.bind(window);
  window.fetch = function(input, init) {
    var name = nameOf(input);
    return elements.has(name) ? load(name).then(function(blob) { return new Response(blob); }) : realFetch(input, init);
  };

  // Runs in the worker, before its own code.
  function workerStart(names, nameOf) {
    var waiting = new Map();
    var last = 0;
    self.addEventListener('message', function(event) {
      if (!event.data || !event.data.assetReply) return;
      event.stopImmediatePropagation();
      waiting.get(event.data.assetReply)(new Response(event.data.blob));
      waiting.delete(event.data.assetReply);
    });
    var realFetch = self.fetch.bind(self);
    self.fetch = function(input, init) {
      var name = nameOf(input);
      if (names.indexOf(name) === -1) return realFetch(input, init);
      return new Promise(function(resolve) {
        waiting.set(++last, resolve);
        self.postMessage({ assetRequest: last, name: name });
      });
    };
  }

  // Starting a worker cannot wait, so scripts are unpacked up front.
  var scripts = new Map();
  await Promise.all(names.filter(function(name) { return /\.js$/.test(name); }).map(async function(name) {
    scripts.set(name, await (await load(name)).text());
  }));
  var RealWorker = window.Worker;
  window.Worker = function(url, options) {
    var code = scripts.get(nameOf(url));
    if (code === undefined) return new RealWorker(url, options);
    var start = '(' + workerStart + ')(' + JSON.stringify(names) + ',' + nameOf + ');\n';
    var worker = new RealWorker(URL.createObjectURL(new Blob([start, code], { type: 'text/javascript' })));
    worker.addEventListener('message', async function(event) {
      if (!event.data || !event.data.assetRequest) return;
      event.stopImmediatePropagation();
      worker.postMessage({ assetReply: event.data.assetRequest, blob: await load(event.data.name) });
    });
    return worker;
  };

  var css = await (await load(document.documentElement.dataset.style)).text();
  var fonts = new Map();
  var fontUrl = /url\(["']?[^"')]*\/fonts\/([^"')]+)["']?\)/g;
  for (var match of css.matchAll(fontUrl)) fonts.set(match[1], '');
  await Promise.all(Array.from(fonts.keys()).map(async function(name) {
    fonts.set(name, URL.createObjectURL(await load(name)));
  }));
  var style = document.createElement('style');
  style.textContent = css.replace(fontUrl, function(_all, name) { return 'url(' + fonts.get(name) + ')'; });
  document.head.append(style);

  var app = document.createElement('script');
  app.type = 'module';
  app.textContent = scripts.get(document.documentElement.dataset.app);
  document.body.append(app);
})();
