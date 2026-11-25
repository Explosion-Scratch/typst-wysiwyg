import { EditorState, Compartment, StateEffect, StateField, EditorSelection } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection,
  Decoration,
  ViewPlugin,
  WidgetType,
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from '@codemirror/commands';
import {
  StreamLanguage,
  HighlightStyle,
  syntaxHighlighting,
  bracketMatching,
  indentOnInput,
} from '@codemirror/language';
import {
  autocompletion,
  completionKeymap,
  startCompletion,
} from '@codemirror/autocomplete';
import { searchKeymap, openSearchPanel, highlightSelectionMatches } from '@codemirror/search';
import { tags } from '@lezer/highlight';

import { TypstScopeEvaluator } from './scope.js';
import { parsePastedLinkUrl, createTypstLink } from './config.js';
import { TypstSyntaxHighlighter, renderTypstMarkdownHtml } from './highlight.js';
import { TypstVFS } from './vfs.js';
import { fileUriFor, offsetToPosition, positionToOffset } from './tinymist/client.js';
import { initTinymistLsp, getTinymistLsp } from './tinymist/lsp-transport.js';
import { TypstCompletionEngine, createTinymistCmCompletionSource } from './completion.js';

const TYPST_KEYWORDS = new Set([
  'let', 'set', 'show', 'import', 'include', 'context', 'if', 'else',
  'for', 'while', 'in', 'return', 'break', 'continue', 'and', 'or',
  'not', 'true', 'false', 'none', 'auto', 'as',
]);

const typstStreamLanguage = StreamLanguage.define({
  startState() {
    return { blockCommentDepth: 0 };
  },
  token(stream, state) {
    if (state.blockCommentDepth > 0) {
      while (!stream.eol()) {
        if (stream.match('/*')) state.blockCommentDepth++;
        else if (stream.match('*/')) {
          state.blockCommentDepth--;
          if (state.blockCommentDepth === 0) break;
        } else stream.next();
      }
      return 'comment';
    }

    if (stream.sol() && stream.match(/^\s*={1,6}\s+.*$/)) {
      return 'heading';
    }

    if (stream.eatSpace()) return null;

    if (stream.match('//')) {
      stream.skipToEnd();
      return 'comment';
    }

    if (stream.match('/*')) {
      state.blockCommentDepth = 1;
      while (!stream.eol()) {
        if (stream.match('/*')) state.blockCommentDepth++;
        else if (stream.match('*/')) {
          state.blockCommentDepth--;
          if (state.blockCommentDepth === 0) break;
        } else stream.next();
      }
      return 'comment';
    }

    if (stream.peek() === '"') {
      stream.next();
      while (!stream.eol()) {
        const ch = stream.next();
        if (ch === '\\') stream.next();
        else if (ch === '"') break;
      }
      return 'string';
    }

    if (stream.peek() === '$') {
      stream.next();
      while (!stream.eol()) {
        const ch = stream.next();
        if (ch === '\\') stream.next();
        else if (ch === '$') break;
      }
      return 'atom';
    }

    if (stream.peek() === '*') {
      stream.next();
      while (!stream.eol()) {
        const ch = stream.next();
        if (ch === '\\') stream.next();
        else if (ch === '*') break;
      }
      return 'strong';
    }

    if (stream.peek() === '_') {
      stream.next();
      while (!stream.eol()) {
        const ch = stream.next();
        if (ch === '\\') stream.next();
        else if (ch === '_') break;
      }
      return 'emphasis';
    }

    if (stream.peek() === '`') {
      stream.next();
      while (!stream.eol()) {
        if (stream.next() === '`') break;
      }
      return 'monospace';
    }

    if (stream.match(/^<[a-zA-Z_][a-zA-Z0-9_:-]*>/)) return 'labelName';
    if (stream.match(/^@[a-zA-Z_][a-zA-Z0-9_:-]*/)) return 'labelName';

    if (stream.match(/^-?\d+(?:\.\d+)?(?:pt|mm|cm|in|em|%|deg|rad|fr)?\b/)) {
      return 'number';
    }

    if (stream.match(/^#[a-zA-Z_][a-zA-Z0-9_-]*/)) {
      const word = stream.current().slice(1);
      if (TYPST_KEYWORDS.has(word)) return 'keyword';
      if (stream.peek() === '(' || stream.peek() === '[') return 'function';
      return 'variableName';
    }

    if (stream.match(/^[a-zA-Z_][a-zA-Z0-9_-]*(?=\s*:)/)) {
      return 'propertyName';
    }

    if (stream.match(/^[a-zA-Z_][a-zA-Z0-9_-]*/)) {
      const word = stream.current();
      if (TYPST_KEYWORDS.has(word)) return 'keyword';
      if (stream.peek() === '(' || stream.peek() === '[') return 'function';
      return 'variableName';
    }

    if (stream.match(/^[=+\-*/<>!&|:,;.()[\]{}#]+/)) {
      return 'punctuation';
    }

    stream.next();
    return null;
  },
});

const typstHighlightStyle = HighlightStyle.define([
  { tag: tags.heading, color: '#0f172a', fontWeight: '700', textDecoration: 'underline', textUnderlineOffset: '3px' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.monospace, color: '#0f766e', backgroundColor: '#f1f5f9' },
  { tag: tags.keyword, color: '#7c3aed', fontWeight: '600' },
  { tag: tags.function(tags.variableName), color: '#2563eb', fontWeight: '500' },
  { tag: tags.propertyName, color: '#0369a1' },
  { tag: tags.string, color: '#059669' },
  { tag: tags.number, color: '#d97706' },
  { tag: tags.atom, color: '#0d9488' },
  { tag: tags.comment, color: '#94a3b8', fontStyle: 'italic' },
  { tag: tags.punctuation, color: '#64748b' },
  { tag: tags.labelName, color: '#0284c7' },
  { tag: tags.variableName, color: '#191919' },
]);

function createTypstTheme(isFullSource) {
  return EditorView.theme({
    '&': {
      backgroundColor: isFullSource ? '#ffffff' : 'transparent',
      color: '#191919',
      fontFamily: 'var(--font-mono)',
      fontSize: isFullSource ? '13px' : 'var(--chip-font-size)',
      lineHeight: isFullSource ? '1.55' : '1.45',
      height: isFullSource ? '100%' : 'auto',
    },
    '&.cm-focused': {
      outline: 'none',
    },
    '.cm-scroller': {
      fontFamily: 'var(--font-mono)',
      lineHeight: isFullSource ? '1.55' : '1.45',
      overflow: isFullSource ? 'auto' : 'visible',
    },
    '.cm-content': {
      padding: isFullSource ? '16px 20px' : '0',
      caretColor: '#2563eb',
    },
    '.cm-line': {
      padding: isFullSource ? '0 4px' : '0',
    },
    '.cm-cursor, .cm-dropCursor': {
      borderLeftColor: '#2563eb',
      borderLeftWidth: '1.8px',
      transition: 'left 65ms cubic-bezier(0.22, 1, 0.36, 1), top 65ms cubic-bezier(0.22, 1, 0.36, 1)',
    },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
      backgroundColor: 'rgba(37, 99, 235, 0.18)',
    },
    '.cm-gutters': {
      backgroundColor: '#f7f7f5',
      borderRight: '1px solid #e6e6e4',
      color: '#9b9b97',
      fontSize: '11px',
      userSelect: 'none',
    },
    '.cm-activeLineGutter': {
      backgroundColor: '#ebebea',
    },
    '.cm-activeLine': {
      backgroundColor: isFullSource ? 'rgba(241, 241, 239, 0.72)' : 'rgba(37, 99, 235, 0.04)',
    },
    '.cm-matchingBracket': {
      backgroundColor: 'rgba(37, 99, 235, 0.14)',
      outline: '1px solid rgba(37, 99, 235, 0.35)',
      borderRadius: '2px',
    },
    '.cm-tooltip': {
      backgroundColor: '#ffffff',
      border: '1px solid #e6e6e4',
      borderRadius: '7px',
      boxShadow: '0 10px 28px rgba(15, 23, 42, 0.12), 0 1px 3px rgba(15, 23, 42, 0.06)',
      fontFamily: 'var(--font-sans)',
      fontSize: '12px',
      zIndex: 140,
      maxWidth: '420px',
    },
    '.cm-tooltip-hover': {
      padding: '8px 10px',
      maxHeight: '260px',
      overflowY: 'auto',
      lineHeight: '1.45',
    },
    '.cm-tooltip-autocomplete > ul': {
      fontFamily: 'var(--font-mono)',
      fontSize: '11.5px',
      maxHeight: '230px',
      minWidth: '250px',
      padding: '4px',
    },
    '.cm-tooltip-autocomplete > ul > li': {
      padding: '4px 8px',
      borderRadius: '5px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '8px',
    },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
      backgroundColor: '#eff6ff',
      color: '#1d4ed8',
    },
    '.cm-completionLabel': {
      flex: '1',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
    },
    '.cm-completionDetail': {
      fontFamily: 'var(--font-sans)',
      fontSize: '11px',
      color: '#9b9b97',
      maxWidth: '160px',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
      fontStyle: 'normal',
    },
    '.cm-completionInfo': {
      padding: '8px 10px',
      maxWidth: '340px',
      fontSize: '11.5px',
      color: '#191919',
      lineHeight: '1.45',
    },
    '.cm-panels': {
      backgroundColor: '#f7f7f5',
      borderBottom: '1px solid #e6e6e4',
      color: '#191919',
      fontFamily: 'var(--font-sans)',
    },
    '.cm-search input, .cm-search button': {
      fontFamily: 'var(--font-sans)',
      fontSize: '12px',
    },
  });
}

class ColorSwatchWidget extends WidgetType {
  constructor(css, hex, start, end, mode) {
    super();
    this.css = css;
    this.hex = hex;
    this.start = start;
    this.end = end;
    this.mode = mode;
  }

  eq(other) {
    return (
      other.css === this.css &&
      other.hex === this.hex &&
      other.start === this.start &&
      other.end === this.end
    );
  }

  toDOM(view) {
    const span = document.createElement('span');
    span.className = 'color-swatch';
    span.style.background = this.css;
    span.title = 'Pick color (' + this.hex + ')';
    span.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const picker = document.getElementById('colorPickerInput');
      if (!picker) return;
      const alphaSuffix = this.hex.length === 9 ? this.hex.slice(7, 9) : '';
      picker.value = this.hex.slice(0, 7);
      picker.onchange = () => {
        const chosen = picker.value + alphaSuffix;
        const replacement = this.mode === 'expr' ? ('rgb("' + chosen + '")') : chosen;
        view.dispatch({
          changes: { from: this.start, to: this.end, insert: replacement },
        });
        view.focus();
      };
      picker.click();
    });
    return span;
  }

  ignoreEvent() {
    return true;
  }
}

function buildColorSwatchDecorations(view) {
  const builder = [];
  const doc = view.state.doc;
  const re = /(#?(?:rgb|luma)\(\s*(?:"#[0-9a-fA-F]{3,8}"|'#[0-9a-fA-F]{3,8}'|[^)\n]+)\s*\))|(["']#[0-9a-fA-F]{3,8}["'])/g;

  for (const { from, to } of view.visibleRanges) {
    const text = doc.sliceString(from, to);
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(text)) !== null) {
      const tok = m[0];
      const absStart = from + m.index;
      if (m[1]) {
        const clean = tok.replace(/^#/, '');
        const hexIn = clean.match(/^rgb\(\s*["'](#[0-9a-fA-F]{3,8})["']\s*\)$/);
        const evalCol = TypstScopeEvaluator.evalExpr(clean, null);
        if (evalCol && evalCol.type === 'color') {
          if (hexIn) {
            const qIdx = tok.indexOf(hexIn[1]);
            builder.push(
              Decoration.widget({
                widget: new ColorSwatchWidget(evalCol.css, hexIn[1], absStart + qIdx, absStart + qIdx + hexIn[1].length, 'hex'),
                side: -1,
              }).range(absStart + qIdx),
            );
          } else {
            builder.push(
              Decoration.widget({
                widget: new ColorSwatchWidget(evalCol.css, evalCol.hex || '#2563eb', absStart, absStart + tok.length, 'expr'),
                side: -1,
              }).range(absStart),
            );
          }
        }
      } else if (m[2]) {
        const hexVal = tok.slice(1, -1);
        const parsed = TypstScopeEvaluator.parseHexColor(hexVal);
        builder.push(
          Decoration.widget({
            widget: new ColorSwatchWidget(parsed.css, hexVal, absStart + 1, absStart + tok.length - 1, 'hex'),
            side: -1,
          }).range(absStart + 1),
        );
      }
    }
  }
  return Decoration.set(builder, true);
}

const colorSwatchPlugin = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.decorations = buildColorSwatchDecorations(view);
    }
    update(update) {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = buildColorSwatchDecorations(update.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

let activeTooltipObserver = null;
let tooltipScopeProvider = () => null;

function enhanceTooltipNode(root) {
  if (!root || root.nodeType !== 1) return;
  const tooltips = root.classList.contains('cm-tooltip')
    ? [root]
    : Array.from(root.querySelectorAll('.cm-tooltip'));

  for (let i = 0; i < tooltips.length; i++) {
    const tip = tooltips[i];
    if (tip.classList.contains('cm-tooltip-autocomplete')) continue;

    const codeBlocks = tip.querySelectorAll('pre > code');
    if (codeBlocks.length > 0) {
      for (let c = 0; c < codeBlocks.length; c++) {
        const codeEl = codeBlocks[c];
        if (codeEl.getAttribute('data-typst-hl') === '1') continue;
        const rawCode = (codeEl.textContent || '').replace(/\n+$/, '');
        codeEl.innerHTML = TypstSyntaxHighlighter.renderSyntaxSpan(rawCode, 0, 'chip-inner', tooltipScopeProvider());
        codeEl.setAttribute('data-typst-hl', '1');
        if (codeEl.parentElement) codeEl.parentElement.classList.add('tm-md-code');
      }
      continue;
    }

    const hoverTargets = tip.classList.contains('cm-tooltip-hover') || tip.classList.contains('cm-completionInfo')
      ? [tip]
      : Array.from(tip.querySelectorAll('.cm-tooltip-hover, .cm-completionInfo'));

    for (let h = 0; h < hoverTargets.length; h++) {
      const target = hoverTargets[h];
      if (target.getAttribute('data-typst-md') === '1') continue;
      const txt = target.textContent || '';
      if (target.children.length === 0 && txt.includes('```')) {
        target.innerHTML = renderTypstMarkdownHtml(txt, tooltipScopeProvider());
        target.setAttribute('data-typst-md', '1');
      }
    }
  }
}

function ensureTooltipHighlighter(getScope) {
  tooltipScopeProvider = getScope;
  if (activeTooltipObserver || typeof MutationObserver === 'undefined') return;
  activeTooltipObserver = new MutationObserver((mutations) => {
    for (let i = 0; i < mutations.length; i++) {
      const added = mutations[i].addedNodes;
      for (let j = 0; j < added.length; j++) {
        enhanceTooltipNode(added[j]);
      }
    }
  });
  activeTooltipObserver.observe(document.body, { childList: true, subtree: true });
}
const setSemanticDecosEffect = StateEffect.define();

const semanticDecosField = StateField.define({
  create() {
    return Decoration.none;
  },
  update(decos, tr) {
    for (const e of tr.effects) {
      if (e.is(setSemanticDecosEffect)) return e.value;
    }
    return tr.docChanged ? decos.map(tr.changes) : decos;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function createSemanticTokensPlugin({ isFullSource, getBlockStart, getRawSource }) {
  return [
    semanticDecosField,
    ViewPlugin.fromClass(
      class {
        constructor(view) {
          this._timer = null;
          this._seq = 0;
          this._destroyed = false;
          this.scheduleFetch(view, 40);
        }

        update(update) {
          if (update.docChanged) {
            this.scheduleFetch(update.view, 140);
          }
        }

        destroy() {
          this._destroyed = true;
          clearTimeout(this._timer);
        }

        scheduleFetch(view, delay) {
          clearTimeout(this._timer);
          this._timer = setTimeout(() => this.fetchTokens(view), delay);
        }

        async fetchTokens(view) {
          if (this._destroyed) return;
          const lsp = getTinymistLsp();
          if (!lsp || !lsp.isReady()) return;
          const legend = lsp.getSemanticLegend && lsp.getSemanticLegend();
          if (!legend || !Array.isArray(legend.tokenTypes)) return;

          const seq = ++this._seq;
          const fullText = isFullSource ? view.state.doc.toString() : (getRawSource ? getRawSource() : '');
          const uri = fileUriFor(TypstVFS.activeFile);
          try {
            await lsp.syncDocument(uri, fullText);
            const res = await lsp.requestInternal('textDocument/semanticTokens/full', {
              textDocument: { uri },
            });
            if (this._destroyed || seq !== this._seq || !res || !Array.isArray(res.data)) return;

            const data = res.data;
            const blockStart = isFullSource ? 0 : (getBlockStart ? getBlockStart() : 0);
            const docLen = view.state.doc.length;
            const marks = [];
            let line = 0;
            let char = 0;

            for (let i = 0; i + 4 < data.length; i += 5) {
              const dLine = data[i];
              const dStart = data[i + 1];
              const len = data[i + 2];
              const typeIdx = data[i + 3];
              const modMask = data[i + 4];
              if (dLine > 0) {
                line += dLine;
                char = dStart;
              } else {
                char += dStart;
              }

              const gFrom = positionToOffset(fullText, { line, character: char });
              const lFrom = gFrom - blockStart;
              const lTo = lFrom + len;
              if (lFrom < 0 || lTo > docLen || lTo <= lFrom) continue;

              const tName = legend.tokenTypes[typeIdx] || '';
              const safeType = tName.replace(/[^a-zA-Z0-9_-]/g, '-');
              const modClasses = [];
              if (Array.isArray(legend.tokenModifiers)) {
                for (let m = 0; m < legend.tokenModifiers.length; m++) {
                  if (modMask & (1 << m)) {
                    modClasses.push('cm-sem-mod-' + legend.tokenModifiers[m].replace(/[^a-zA-Z0-9_-]/g, '-'));
                  }
                }
              }
              const cls = ('cm-sem-' + safeType + ' ' + modClasses.join(' ')).trim();
              marks.push(Decoration.mark({ class: cls }).range(lFrom, lTo));
            }

            if (!this._destroyed && seq === this._seq) {
              view.dispatch({ effects: setSemanticDecosEffect.of(Decoration.set(marks, true)) });
            }
          } catch (_) {}
        }
      },
    ),
  ];
}


export function createTypstCodeEditor(opts) {
  const {
    parentEl,
    initialText,
    isFullSource = false,
    getBlockStart = () => 0,
    getRawSource = () => '',
    getScope = () => null,
    onDocChange,
    onSelectionChange,
    onExitUp,
    onExitDown,
    onEscape,
    onSave,
    onSetHeadingLevel,
  } = opts;

  let suppressEvents = false;
  const readOnlyCompartment = new Compartment();
  const lspCompartment = new Compartment();

  ensureTooltipHighlighter(getScope);

  const lsp = initTinymistLsp();
  let sliceUri = null;
  let pluginUri = fileUriFor(TypstVFS.activeFile);
  let view = null;

  if (!isFullSource) {
    sliceUri = lsp.registerSlice({
      fileName: TypstVFS.activeFile,
      getBlockStart,
      getRawSource,
      getSliceText: () => (view ? view.state.doc.toString() : (initialText || '')),
    });
    pluginUri = sliceUri;
  }

  const headingKeymaps = [0, 1, 2, 3, 4, 5, 6].map((lvl) => ({
    key: `Mod-Alt-${lvl}`,
    run: () => {
      if (onSetHeadingLevel) {
        onSetHeadingLevel(lvl);
        return true;
      }
      return false;
    },
  }));

  const extraKeymaps = [
    ...headingKeymaps,
    {
      key: 'Mod-s',
      run: () => {
        if (onSave) onSave();
        return true;
      },
    },
    {
      key: 'Escape',
      run: () => {
        if (onEscape) {
          onEscape();
          return true;
        }
        return false;
      },
    },
    {
      key: 'ArrowUp',
      run: (cmView) => {
        if (!isFullSource && onExitUp) {
          const head = cmView.state.selection.main.head;
          const line = cmView.state.doc.lineAt(head);
          if (line.number === 1) {
            onExitUp();
            return true;
          }
        }
        return false;
      },
    },
    {
      key: 'ArrowDown',
      run: (cmView) => {
        if (!isFullSource && onExitDown) {
          const head = cmView.state.selection.main.head;
          const line = cmView.state.doc.lineAt(head);
          if (line.number === cmView.state.doc.lines) {
            onExitDown();
            return true;
          }
        }
        return false;
      },
    },
  ];

  const extensions = [
    typstStreamLanguage,
    syntaxHighlighting(typstHighlightStyle),
    createTypstTheme(isFullSource),
    history(),
    drawSelection(),
    bracketMatching(),
    indentOnInput(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    colorSwatchPlugin,
    EditorView.domEventHandlers({
      paste(event) {
        if (!isFullSource) return false;
        const text = event.clipboardData ? event.clipboardData.getData('text/plain') : '';
        const url = parsePastedLinkUrl(text);
        if (!url || !view.state.selection.ranges.some((range) => !range.empty)) return false;
        event.preventDefault();
        view.dispatch(view.state.changeByRange((range) => {
          const selected = view.state.doc.sliceString(range.from, range.to);
          const insert = range.empty ? url : createTypstLink(url, selected);
          return {
            range: EditorSelection.cursor(range.from + insert.length),
            changes: { from: range.from, to: range.to, insert },
          };
        }));
        return true;
      },
    }),
    lspCompartment.of(lsp.client.plugin(pluginUri, 'typst')),
    autocompletion({
      override: [
        createTinymistCmCompletionSource({
          getFileName: () => TypstVFS.activeFile,
          getBlockStart: () => (isFullSource ? 0 : getBlockStart()),
          getRawSource: () => (isFullSource && view ? view.state.doc.toString() : getRawSource()),
          getScope,
        }),
      ],
      activateOnTyping: true,
      icons: true,
    }),
    createSemanticTokensPlugin({ isFullSource, getBlockStart, getRawSource }),
    keymap.of([
      ...extraKeymaps,
      ...completionKeymap,
      ...searchKeymap,
      ...historyKeymap,
      indentWithTab,
      ...defaultKeymap,
    ]),
    readOnlyCompartment.of(EditorState.readOnly.of(false)),
    EditorView.lineWrapping,
    EditorView.updateListener.of((update) => {
      if (suppressEvents) return;

      if (update.docChanged) {
        const newText = update.state.doc.toString();
        const sel = update.state.selection.main;
        if (onDocChange) {
          onDocChange(newText, sel.anchor, sel.head);
        }
      } else if (update.selectionSet && onSelectionChange) {
        const sel = update.state.selection.main;
        onSelectionChange(sel.anchor, sel.head);
      }
    }),
  ];

  if (isFullSource) {
    extensions.push(lineNumbers(), highlightActiveLineGutter());
  }

  const state = EditorState.create({
    doc: initialText || '',
    extensions,
  });

  view = new EditorView({
    state,
    parent: parentEl,
  });

  return {
    view,
    getValue: () => view.state.doc.toString(),
    setValue: (text, anchorOffset, headOffset) => {
      const cur = view.state.doc.toString();
      const targetLen = String(text || '').length;
      const safeAnchor = anchorOffset !== undefined ? Math.max(0, Math.min(targetLen, anchorOffset)) : undefined;
      const safeHead = headOffset !== undefined ? Math.max(0, Math.min(targetLen, headOffset)) : safeAnchor;
      if (cur === text && safeAnchor === undefined) return;
      suppressEvents = true;
      try {
        view.dispatch({
          changes: cur !== text ? { from: 0, to: cur.length, insert: text || '' } : undefined,
          selection: safeAnchor !== undefined ? { anchor: safeAnchor, head: safeHead } : undefined,
        });
      } finally {
        suppressEvents = false;
      }
    },
    setFileUri: (nextFileName) => {
      if (!isFullSource) return;
      const nextUri = fileUriFor(nextFileName);
      if (nextUri === pluginUri) return;
      pluginUri = nextUri;
      view.dispatch({
        effects: lspCompartment.reconfigure(lsp.client.plugin(pluginUri, 'typst')),
      });
    },
    setSelection: (anchor, head) => {
      const len = view.state.doc.length;
      const a = Math.max(0, Math.min(len, anchor));
      const h = Math.max(0, Math.min(len, head !== undefined ? head : anchor));
      suppressEvents = true;
      try {
        view.dispatch({
          selection: { anchor: a, head: h },
          scrollIntoView: true,
        });
      } finally {
        suppressEvents = false;
      }
    },
    openFind: () => openSearchPanel(view),
    triggerCompletion: () => startCompletion(view),
    focus: () => view.focus(),
    hasFocus: () => view.hasFocus,
    destroy: () => {
      if (sliceUri) {
        lsp.unregisterSlice(sliceUri);
        sliceUri = null;
      }
      view.destroy();
    },
  };
}
