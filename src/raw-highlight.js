import { LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { Prec, StateEffect } from '@codemirror/state';
import { Decoration, ViewPlugin } from '@codemirror/view';
import { highlightTree, tagHighlighter, tags as t } from '@lezer/highlight';

// Typst's own tokens see a code block as one piece of raw text. This colours
// what is in it by its language, with the classes of those tokens.
const highlighter = tagHighlighter([
  { tag: [t.keyword, t.tagName, t.null, t.self], class: 'cm-sem-keyword' },
  { tag: [t.string, t.regexp, t.attributeValue], class: 'cm-sem-string' },
  { tag: t.number, class: 'cm-sem-number' },
  { tag: [t.bool, t.atom], class: 'cm-sem-bool' },
  { tag: t.comment, class: 'cm-sem-comment' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.standard(t.variableName), t.macroName], class: 'cm-sem-function' },
  { tag: [t.typeName, t.className, t.namespace], class: 'cm-sem-type' },
  { tag: [t.variableName, t.propertyName, t.attributeName], class: 'cm-sem-parameter' },
  { tag: t.labelName, class: 'cm-sem-label' },
  { tag: [t.punctuation, t.operator], class: 'cm-sem-punct' },
  { tag: t.escape, class: 'cm-sem-escape' },
  { tag: t.meta, class: 'cm-sem-marker' },
  { tag: t.heading, class: 'cm-sem-heading' },
  { tag: t.strong, class: 'cm-sem-strong' },
  { tag: t.emphasis, class: 'cm-sem-emph' },
  { tag: t.link, class: 'cm-sem-link' },
]);

const FENCED = /(`{3,})([^\s`]+)([\s\S]*?)\1/g;
const languageLoaded = StateEffect.define();

// Spans of the last few blocks, so typing around them does not parse them again.
const spansOf = new Map();

function highlightCode(language, code) {
  const key = language.name + '\0' + code;
  let spans = spansOf.get(key);
  if (spans) return spans;
  spans = [];
  let pos = 0;
  const plain = (to) => { if (to > pos) spans.push({ from: pos, to, cls: 'cm-raw-code' }); };
  highlightTree(language.parser.parse(code), highlighter, (from, to, cls) => {
    plain(from);
    spans.push({ from, to, cls });
    pos = to;
  });
  plain(code.length);
  if (spansOf.size > 200) spansOf.clear();
  spansOf.set(key, spans);
  return spans;
}

export function rawHighlighting(typstLanguage) {
  return Prec.highest(ViewPlugin.fromClass(class {
    constructor(view) {
      this.loading = new Set();
      this.decorations = this.build(view);
    }

    update(update) {
      const loaded = update.transactions.some((tr) => tr.effects.some((e) => e.is(languageLoaded)));
      if (update.docChanged || loaded) this.decorations = this.build(update.view);
    }

    destroy() {
      this.loading = null;
    }

    // The language called `name`; null when there is none or it is on its way.
    languageFor(view, name) {
      if (/^typ(?:st|c)?$/i.test(name)) return typstLanguage;
      const found = LanguageDescription.matchLanguageName(languages, name, false)
        || LanguageDescription.matchFilename(languages, 'code.' + name.toLowerCase());
      if (!found) return null;
      if (found.support) return found.support.language;
      if (!this.loading.has(found)) {
        this.loading.add(found);
        found.load().then(() => {
          if (this.loading) view.dispatch({ effects: languageLoaded.of(null) });
        }, () => {});
      }
      return null;
    }

    build(view) {
      const marks = [];
      for (const m of view.state.doc.toString().matchAll(FENCED)) {
        const language = this.languageFor(view, m[2]);
        if (!language) continue;
        const start = m.index + m[1].length + m[2].length;
        for (const s of highlightCode(language, m[3])) {
          marks.push(Decoration.mark({ class: s.cls }).range(start + s.from, start + s.to));
        }
      }
      return Decoration.set(marks);
    }
  }, { decorations: (v) => v.decorations }));
}
