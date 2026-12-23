// The spell checker for where the Mac's own cannot be reached: a Hunspell
// dictionary of US English. Loaded only when needed, as it is half a megabyte.
import nspell from 'nspell';
// By path, as the package only exports its loader for Node.
import aff from '../node_modules/dictionary-en/index.aff?raw';
import dic from '../node_modules/dictionary-en/index.dic?raw';

var speller = nspell(aff, dic).add('Typst').add('typst');

function letters(word) {
  return Array.from(word.toLowerCase()).sort().join('');
}

export function isCorrect(word) {
  // It knows nothing of other scripts, and few words with accents.
  return !/^[a-z']+$/i.test(word) || speller.correct(word);
}

// Swapped letters are the likeliest slip, so those words come first.
export function suggest(word) {
  var own = letters(word);
  var list = speller.suggest(word);
  return list.filter(function(w) { return letters(w) === own; })
    .concat(list.filter(function(w) { return letters(w) !== own; }))
    .slice(0, 8);
}
