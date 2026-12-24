import { TypstWYSIWYGEditor } from './editor.js';
import { attachGlass } from './glass.js';
import { TypstVFS } from './vfs.js';
import { windowHeight } from './view-insets.js';

// Spell check with the Mac's own spell checker, reached through the local
// server (/api/spell): the page is not a native text field, so the browser
// does not check it, and offers scripts no way to ask. Without that server
// (the playground, or not on a Mac) an English dictionary takes its place, see
// dictionary.js. Misspelled words are painted with CSS highlights, which leave
// the DOM and the layout alone.

var BATCH = 1500;
var GUESS_BATCH = 20;
var NAME = 'misspelled';
var IGNORED_KEY = 'typst-wysiwyg:ignored-words';
// The language set for the whole document, if any.
var LANGUAGE = /#set\s+text\((?:[^()]|\([^()]*\))*?\blang:\s*"([a-z]+)"/;
var WORD = /\p{L}[\p{L}\p{M}'’]*/gu;

// The words of `text` worth checking, as { word, start }. Leaves out names in
// capitals, words with digits or inner capitals, and parts of addresses.
export function proseWords(text) {
  var out = [];
  for (var m of text.matchAll(WORD)) {
    var word = m[0].replace(/['’]+$/, '');
    var before = text[m.index - 1] || '';
    var after = text.slice(m.index + m[0].length, m.index + m[0].length + 2);
    if (word.length < 2 || /\p{Lu}/u.test(word.slice(1))) continue;
    if (/[\p{N}_@/\\#-]/u.test(before) && before !== '-' || /^[\p{N}_@/]/u.test(after) || /^[.:][\p{L}\p{N}/]/u.test(after)) continue;
    if (before === '.' && /[\p{L}\p{N}]/u.test(text[m.index - 2] || '')) continue;
    out.push({ word: word, start: m.index });
  }
  return out;
}

// Whether two words are at most one letter, or one swap of letters, apart.
export function nearlyEqual(a, b) {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  var i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2)) return true;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i);
}

function SpellChecker(editor) {
  this.editor = editor;
  this.known = new Map(); // word -> is it misspelled?
  this.guesses = new Map(); // word -> its corrections
  this.guessing = false;
  this.version = 0;
  this.timer = 0;
  this.asking = false;
  this.available = !TypstVFS.inBrowser;
  this.dictionary = null; // dictionary.js, once it is needed
  this.foreign = false; // is the document in a language the dictionary lacks?
  this.menu = null;
  try { this.ignored = new Set(JSON.parse(localStorage.getItem(IGNORED_KEY) || '[]')); } catch (_) { this.ignored = new Set(); }
}

SpellChecker.prototype.useDictionary = async function() {
  this.available = false;
  try {
    this.dictionary = await import('./dictionary.js');
  } catch (err) {
    console.warn('The spelling dictionary did not load:', err);
    return;
  }
  this.available = true;
  this.version++;
  this.schedule();
};

SpellChecker.prototype.guess = async function(word) {
  var list = this.guesses.get(word);
  if (!list) {
    list = this.dictionary ? this.dictionary.suggest(word) : (await this.request({ guess: word })).guesses || [];
    this.guesses.set(word, list);
  }
  return list.slice();
};

// Asking takes the Mac up to a second, so corrections for the words marked on
// the page are fetched before anyone asks for them.
SpellChecker.prototype.guessAhead = async function(words) {
  var self = this;
  if (this.guessing || this.dictionary) return;
  this.guessing = true;
  try {
    for (;;) {
      var batch = words.filter(function(word) { return !self.guesses.has(word); }).slice(0, GUESS_BATCH);
      if (!batch.length) break;
      var found = (await this.request({ suggest: batch })).suggestions;
      if (!found) throw new Error('The server is of an older version');
      batch.forEach(function(word) { self.guesses.set(word, found[word] || []); });
    }
    this.guessing = false;
  } catch (err) {
    // Left as it is, so this is not tried again: words are looked up one by one.
    console.warn('Could not fetch spelling suggestions ahead:', err);
  }
};

SpellChecker.prototype.request = async function(body) {
  var response = await fetch('/api/spell', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  var type = response.headers.get('content-type') || '';
  if (!response.ok || !type.includes('application/json')) {
    // Not on a Mac, or a build served without the local server.
    if ([404, 405, 501].includes(response.status) || response.ok) this.useDictionary();
    throw new Error('Spell check is unavailable (' + response.status + ')');
  }
  return response.json();
};

// The words of a block with the text nodes they are in. Lines are cut into
// several runs, so runs that touch in the source are read as one text.
SpellChecker.prototype.wordsOf = function(block) {
  var segs = block._segs && block._segs.list;
  if (!segs) return [];
  if (block._words && block._words.segs === segs) return block._words.list;
  var list = [];
  var group = [];
  var flush = function() {
    if (!group.length) return;
    var base = group[0].start;
    var text = group.map(function(seg) { return seg.textNode.nodeValue; }).join('');
    proseWords(text).forEach(function(w) {
      var from = base + w.start;
      var to = from + w.word.length;
      var parts = group.filter(function(seg) { return seg.start < to && seg.end > from; }).map(function(seg) {
        return { seg: seg, from: Math.max(0, from - seg.start), to: Math.min(seg.end, to) - seg.start };
      });
      list.push({ word: w.word, parts: parts });
    });
    group = [];
  };
  segs.forEach(function(seg) {
    var prose = seg.kind === 'run' && seg.textNode && seg.textNode.nodeValue.length === seg.end - seg.start &&
      !seg.el.closest('.t-code, .typst-url, .cm-editor, .src-expanded, .code-group-box, pre, code');
    if (!prose || (group.length && group[group.length - 1].end !== seg.start)) flush();
    if (prose) group.push(seg);
  });
  flush();
  block._words = { segs: segs, list: list };
  return list;
};

function wordStart(hit) {
  return hit.parts[0].seg.start + hit.parts[0].from;
}

SpellChecker.prototype.isMisspelled = function(word) {
  return !this.foreign && this.known.get(word.replace(/’/g, "'")) === true && !this.ignored.has(word);
};

// Paint what is known and collect what is not. Blocks that did not change
// keep their ranges.
SpellChecker.prototype.update = function() {
  var editor = this.editor;
  if (!this.available || editor.viewMode !== 'wysiwyg') return;
  var self = this;
  var ranges = [];
  var unknown = new Set();
  var heads = editor.cursors.map(function(c) { return c.head; });
  if (this.dictionary) {
    var language = LANGUAGE.exec(editor.rawSource);
    var foreign = Boolean(language) && language[1] !== 'en';
    if (foreign !== this.foreign) this.version++;
    this.foreign = foreign;
  }
  for (var block = editor.contentEl.firstElementChild; block; block = block.nextElementSibling) {
    var words = this.wordsOf(block);
    var kept = block._misspelled;
    if (!kept || kept.words !== words || kept.version !== this.version) {
      kept = { words: words, version: this.version, hits: [] };
      words.forEach(function(w) {
        var key = w.word.replace(/’/g, "'");
        if (!self.known.has(key)) {
          // The word at the caret is unfinished; look again once it is done.
          if (heads.indexOf(wordStart(w) + w.word.length) !== -1) {
            kept.words = null;
            return;
          }
          if (self.dictionary) self.known.set(key, !self.dictionary.isCorrect(key));
          else unknown.add(key);
        }
        if (self.isMisspelled(w.word)) kept.hits.push(w);
      });
      kept.hits.forEach(function(hit) {
        hit.ranges = hit.parts.map(function(p) {
          return new StaticRange({ startContainer: p.seg.textNode, startOffset: p.from, endContainer: p.seg.textNode, endOffset: p.to });
        });
      });
      block._misspelled = kept;
    }
    kept.hits.forEach(function(hit) {
      // Not while the word is still being typed.
      var end = wordStart(hit) + hit.word.length;
      if (heads.indexOf(end) === -1) ranges.push.apply(ranges, hit.ranges);
    });
  }
  CSS.highlights.set(NAME, new Highlight(...ranges));
  var marked = new Set();
  for (var el = editor.contentEl.firstElementChild; el; el = el.nextElementSibling) {
    ((el._misspelled && el._misspelled.hits) || []).forEach(function(hit) { if (!self.guesses.has(hit.word)) marked.add(hit.word); });
  }
  if (marked.size) this.guessAhead(Array.from(marked));
  if (unknown.size) this.ask(Array.from(unknown));
};

SpellChecker.prototype.ask = async function(words) {
  if (this.asking) return;
  this.asking = true;
  var self = this;
  try {
    var batch = words.slice(0, BATCH);
    var reply = await this.request({ words: batch });
    var wrong = new Set(reply.misspelled || []);
    batch.forEach(function(word) { self.known.set(word, wrong.has(word)); });
    this.version++;
  } catch (err) {
    console.warn('Spell check failed:', err);
    this.asking = false;
    return;
  }
  this.asking = false;
  this.schedule();
};

SpellChecker.prototype.schedule = function() {
  // Not put off by the next keystroke, so words are checked during typing.
  if (!this.available || this.timer) return;
  var self = this;
  this.timer = setTimeout(function() {
    self.timer = 0;
    self.update();
  }, 0);
};

SpellChecker.prototype.hitAt = function(offset) {
  for (var block = this.editor.contentEl.firstElementChild; block; block = block.nextElementSibling) {
    var hits = (block._misspelled && block._misspelled.hits) || [];
    for (var i = 0; i < hits.length; i++) {
      var start = wordStart(hits[i]);
      if (offset >= start && offset <= start + hits[i].word.length) return { word: hits[i].word, start: start };
    }
  }
  return null;
};

SpellChecker.prototype.closeMenu = function() {
  if (!this.menu) return;
  this.menu.remove();
  this.menu = null;
};

SpellChecker.prototype.openMenu = function(hit, x, y) {
  var self = this;
  var editor = this.editor;
  this.closeMenu();
  var menu = document.createElement('div');
  menu.className = 'table-context-menu spell-menu open';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Spelling of ' + hit.word);
  this.menu = menu;

  var item = function(label, run) {
    var el = document.createElement('button');
    el.type = 'button';
    el.className = 'ctx-item';
    el.setAttribute('role', 'menuitem');
    el.textContent = label;
    el.addEventListener('click', function() {
      self.closeMenu();
      run();
      editor.hiddenInput.focus({ preventScroll: true });
    });
    return el;
  };
  var note = function(text) {
    var el = document.createElement('div');
    el.className = 'spell-note';
    el.textContent = text;
    return el;
  };
  var place = function() {
    menu.style.left = Math.max(8, Math.min(window.innerWidth - menu.offsetWidth - 8, x)) + 'px';
    menu.style.top = Math.max(8, Math.min(windowHeight() - menu.offsetHeight - 8, y)) + 'px';
  };

  var guesses = document.createElement('div');
  guesses.appendChild(note('Looking up suggestions…'));
  var divider = document.createElement('div');
  divider.className = 'ctx-divider';
  var ignore = function() {
    self.ignored.add(hit.word);
    try { localStorage.setItem(IGNORED_KEY, JSON.stringify(Array.from(self.ignored))); } catch (_) {}
    self.version++;
    self.update();
  };
  menu.append(guesses, divider);
  // Without the Mac's dictionary there is only the list kept in this browser.
  if (this.dictionary) menu.append(item('Add to dictionary', ignore));
  else menu.append(
    item('Ignore', ignore),
    item('Add to dictionary', function() {
      self.known.set(hit.word.replace(/’/g, "'"), false);
      self.version++;
      self.update();
      self.request({ learn: hit.word }).catch(function(err) { console.warn('Could not add the word:', err); });
    }));
  menu.addEventListener('keydown', function(e) {
    e.stopPropagation();
    var items = Array.from(menu.querySelectorAll('button'));
    var at = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') items[(at + 1) % items.length].focus();
    else if (e.key === 'ArrowUp') items[(at - 1 + items.length) % items.length].focus();
    else if (e.key === 'Escape' || e.key === 'Tab') {
      self.closeMenu();
      editor.hiddenInput.focus({ preventScroll: true });
    } else return;
    e.preventDefault();
  });
  document.body.appendChild(menu);
  attachGlass(menu);
  place();
  menu.querySelector('button').focus({ preventScroll: true });

  this.guess(hit.word).then(function(list) {
    if (self.menu !== menu) return;
    // Names are in no dictionary, but perhaps elsewhere in this document.
    if (hit.word.length > 3) {
      self.known.forEach(function(_wrong, word) {
        if (list.length < 12 && list.indexOf(word) === -1 && nearlyEqual(hit.word, word)) list.push(word);
      });
    }
    guesses.replaceChildren.apply(guesses, list.length
      ? list.map(function(word) { return item(word, function() { self.replace(hit, word); }); })
      : [note('No suggestions')]);
    place();
    if (list.length) guesses.firstChild.focus({ preventScroll: true });
  }).catch(function() {
    if (self.menu === menu) guesses.replaceChildren(note('Suggestions are unavailable'));
  });
};

SpellChecker.prototype.replace = function(hit, word) {
  var editor = this.editor;
  var end = hit.start + hit.word.length;
  // The document may have changed while the menu was open.
  if (editor.rawSource.slice(hit.start, end) !== hit.word) return;
  editor.pushUndo();
  editor.rawSource = editor.rawSource.slice(0, hit.start) + word + editor.rawSource.slice(end);
  var at = hit.start + word.length;
  editor.cursors = [{ anchor: at, head: at, preferredX: null }];
  editor.render();
};

export function initSpellCheck(editor) {
  if (typeof Highlight === 'undefined' || !CSS.highlights) return;
  var spell = new SpellChecker(editor);
  var chromeUpdate = TypstWYSIWYGEditor.prototype.scheduleChromeUpdate;
  editor.scheduleChromeUpdate = function() {
    chromeUpdate.call(editor);
    spell.schedule();
  };
  editor.workspaceEl.addEventListener('contextmenu', function(e) {
    if (editor.viewMode !== 'wysiwyg') return;
    spell.update();
    var hit = spell.hitAt(editor.cursorEngine.visualToSourcePosition(e.clientX, e.clientY));
    if (!hit) return;
    e.preventDefault();
    spell.openMenu(hit, e.clientX, e.clientY);
  });
  document.addEventListener('pointerdown', function(e) {
    if (spell.menu && !spell.menu.contains(e.target)) spell.closeMenu();
  }, true);
  editor.workspaceEl.addEventListener('scroll', function() { spell.closeMenu(); }, { passive: true });
  if (TypstVFS.inBrowser) spell.useDictionary();
  else spell.schedule();
}
