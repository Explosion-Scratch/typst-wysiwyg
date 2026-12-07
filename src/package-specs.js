export function packageKey(spec) {
  return spec.namespace + '/' + spec.name + '@' + spec.version;
}

export function scanPackageSpecs(files) {
  var specs = new Map();
  var pattern = /@(preview)\/([A-Za-z0-9_-]+):([0-9][A-Za-z0-9._+-]*)/g;
  Object.keys(files || {}).forEach(function(name) {
    var entry = files[name];
    if (!entry || entry.kind !== 'text' || typeof entry.content !== 'string') return;
    var match;
    while ((match = pattern.exec(entry.content)) !== null) {
      var spec = { namespace: match[1], name: match[2], version: match[3] };
      specs.set(packageKey(spec), spec);
    }
  });
  return Array.from(specs.values());
}
