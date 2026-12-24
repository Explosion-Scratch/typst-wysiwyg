// Asks the macOS spell checker (NSSpellChecker), so the user's languages and
// learned words apply. Run by spell.go and the Vite dev server as
//   osascript -l JavaScript spellcheck.jxa.js
// with a JSON request on stdin: { words, guess, suggest, learn }
//   words: which of these are misspelled?   -> { misspelled: [...] }
//   guess: corrections for one word         -> { guesses: [...] }
//   suggest: the same for several words  -> { suggestions: { word: [...] } }
//   learn: add one word to the dictionary   -> {}
ObjC.import('AppKit');

// How many letters differ, counting two swapped neighbours as one.
function distance(a, b) {
  var rows = [];
  for (var i = 0; i <= a.length; i++) {
    rows.push([i]);
    for (var j = 1; j <= b.length; j++) {
      if (!i) { rows[0][j] = j; continue; }
      var cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
    }
  }
  return rows[a.length][b.length];
}

// The checker's own corrections come first. It often has one or none, so
// words that start the same way and are spelled nearly alike follow.
function suggestions(checker, word) {
  var lower = word.toLowerCase();
  var capital = word[0] !== lower[0];
  var languages = [ObjC.unwrap(checker.language), 'en', 'en_GB'];
  var own = [];
  var similar = [];
  var add = function(list, found) {
    (ObjC.deepUnwrap(found) || []).forEach(function(text) {
      if (capital) text = text[0].toUpperCase() + text.slice(1);
      if (text !== word && own.indexOf(text) === -1 && similar.indexOf(text) === -1) list.push(text);
    });
  };
  languages.forEach(function(language, n) {
    if (languages.indexOf(language) !== n) return;
    [word, lower].forEach(function(form, k) {
      if (k && form === word) return;
      add(own, checker.guessesForWordRangeInStringLanguageInSpellDocumentWithTag($.NSMakeRange(0, form.length), $(form), language, 0));
    });
  });
  for (var length = lower.length - 1; length >= 3 && length >= lower.length - 4; length--) {
    var start = lower.slice(0, length);
    add(similar, checker.completionsForPartialWordRangeInStringLanguageInSpellDocumentWithTag($.NSMakeRange(0, length), $(start), languages[0], 0));
  }
  var limit = Math.max(2, Math.floor(lower.length / 3));
  similar = similar.map(function(text) { return { text: text, away: distance(lower, text.toLowerCase()) }; })
    .filter(function(s) { return s.away <= limit; })
    .sort(function(a, b) { return a.away - b.away; })
    .map(function(s) { return s.text; });
  return own.concat(similar).slice(0, 10);
}

function run() {
  var input = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  var request = JSON.parse(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(input, $.NSUTF8StringEncoding)));
  var checker = $.NSSpellChecker.sharedSpellChecker;
  var reply = {};
  if (request.words && request.words.length) {
    reply.misspelled = request.words.filter(function(word) {
      return checker.checkSpellingOfStringStartingAt($(word), 0).length > 0;
    });
  }
  if (request.guess) {
    reply.guesses = suggestions(checker, request.guess);
  }
  if (request.suggest) {
    reply.suggestions = {};
    request.suggest.forEach(function(word) { reply.suggestions[word] = suggestions(checker, word); });
  }
  if (request.learn) checker.learnWord($(request.learn));
  return JSON.stringify(reply);
}
