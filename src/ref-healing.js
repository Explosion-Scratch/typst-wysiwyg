// Code to put in front of a document whose only errors are references to
// labels that do not exist, exist twice, or mark something without a number:
// those are printed as they were typed instead. Empty when that is not enough.
export function refHealing(diagnostics) {
  var labels = new Set();
  var errors = diagnostics.filter(function(d) { return d.severity === 'error'; });
  for (var i = 0; i < errors.length; i++) {
    var m = /^label\s+`?<([^>`\s]+)>`?\s+(?:does not exist|occurs multiple times)/.exec(errors[i].message);
    if (!m) return '';
    labels.add(m[1]);
  }
  return Array.from(labels).map(function(label) {
    var quoted = JSON.stringify(label);
    return '#show ref.where(target: label(' + quoted + ')): it => text("@" + ' + quoted + ');';
  }).join('');
}
