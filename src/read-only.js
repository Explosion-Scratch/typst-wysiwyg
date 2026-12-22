// The "Read-only" button beside the file name of a workspace whose files must
// not change: says where edits go, and forgets them on request.
export function initReadOnly(api) {
  var wrap = document.getElementById('readOnlyWrap');
  var button = document.getElementById('btnReadOnly');
  var edited = document.getElementById('readOnlyEdited');
  var discard = document.getElementById('btnDiscardDrafts');
  wrap.hidden = false;

  var fill = function() {
    var count = api.draftPaths().length;
    edited.textContent = !count ? 'You have no edits yet.' : count === 1 ? '1 file has edits.' : count + ' files have edits.';
    discard.disabled = !count;
  };
  button.addEventListener('pointerdown', fill);
  button.addEventListener('focus', fill);
  discard.addEventListener('click', function() {
    api.discardAll();
    location.reload();
  });
}
