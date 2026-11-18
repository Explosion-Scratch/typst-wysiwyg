import { EditorState, Compartment, StateField, StateEffect } from '@codemirror/state';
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
  hoverTooltip,
  showTooltip,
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
  snippet,
} from '@codemirror/autocomplete';
import { searchKeymap, openSearchPanel, highlightSelectionMatches } from '@codemirror/search';
import { setDiagnostics } from '@codemirror/lint';
import { tags } from '@lezer/highlight';

import { TypstCompletionEngine } from './completion.js';
import { TypstScopeEvaluator } from './scope.js';
import { TypstVFS } from './vfs.js';

const TYPST_KEYWORDS = new Set([
  'let', 'set', 'show', 'import', 'include', 'context', 'if', 'else',
  'for', 'while', 'in', 'return', 'break', 'continue', 'and', 'or',
  'not', 'true', 'false', 'none', 'auto', 'as',
]);

const typstStreamLanguage = StreamLanguage.define({
  startState() {
    return { blockCommentDepth: 0, inMath: false };
  },
  token(stream, state) {
    if (state.blockCommentDepth > 0) {
      while (!stream.eol()) {
        if (stream.match('/*')) {
          state.blockCommentDepth++;
        } else if (stream.match('*/')) {
          state.blockCommentDepth--;
          if (state.blockCommentDepth === 0) break;
        } else {
          stream.next();
        }
      }
      return 'comment';
    }

    if (stream.eatSpace()) return null;

    if (stream.match('//')) {
      stream.skipToEnd();
      return 'comment';
    }

    if (stream.match('/*')) {
      state.blockCommentDepth = 1;
      while (!stream.eol()) {
        if (stream.match('/*')) {
          state.blockCommentDepth++;
        } else if (stream.match('*/')) {
          state.blockCommentDepth--;
          if (state.blockCommentDepth === 0) break;
        } else {
          stream.next();
        }
      }
      return 'comment';
    }

    if (stream.peek() === '"') {
      stream.next();
      while (!stream.eol()) {
        const ch = stream.next();
        if (ch === '\\') {
          stream.next();
        } else if (ch === '"') {
          break;
        }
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

    if (stream.match(/^<[a-zA-Z_][a-zA-Z0-9_:-]*>/)) {
      return 'labelName';
    }
    if (stream.match(/^@[a-zA-Z_][a-zA-Z0-9_:-]*/)) {
      return 'labelName';
    }

    if (stream.match(/^-?\d+(?:\.\d+)?(?:pt|mm|cm|in|em|%|deg|rad|fr)?\b/)) {
      return 'number';
    }

    if (stream.match(/^#[a-zA-Z_][a-zA-Z0-9_-]*/)) {
      const word = stream.current().slice(1);
      if (TYPST_KEYWORDS.has(word)) return 'keyword';
      if (stream.peek() === '(' || stream.peek() === '[') return 'function';
      return 'variableName';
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
  { tag: tags.keyword, color: '#7c3aed', fontWeight: '600' },
  { tag: tags.function(tags.variableName), color: '#2563eb' },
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
      maxWidth: '150px',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
      fontStyle: 'normal',
    },
    '.cm-completionInfo': {
      padding: '8px 10px',
      maxWidth: '300px',
      fontSize: '11.5px',
      color: '#191919',
      whiteSpace: 'pre-wrap',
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

const setSignatureTooltipEffect = StateEffect.define();
const signatureTooltipField = StateField.define({
  create: () => null,
  update(val, tr) {
    for (const eff of tr.effects) {
      if (eff.is(setSignatureTooltipEffect)) return eff.value;
    }
    if (tr.docChanged || tr.selection) {
      return val;
    }
    return val;
  },
  provide: (f) => showTooltip.from(f),
});

function toCmSnippetTemplate(rawSnippet) {
  let out = String(rawSnippet || '');
  out = out.replace(/\$0\b/g, '${}');
  out = out.replace(/\$(\d+)\b/g, '${$1}');
  return out;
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
  } = opts;

  let suppressEvents = false;
  let sigRequestTimer = null;

  const readOnlyCompartment = new Compartment();

  const completionSource = async (context) => {
    const blockStart = getBlockStart();
    const globalOffset = blockStart + context.pos;
    const rawSource = getRawSource();
    const scope = getScope();

    const res = await TypstCompletionEngine.getCompletionsAsync(
      rawSource,
      globalOffset,
      scope,
      TypstVFS.activeFile,
      context.explicit,
    );

    if (!res || !res.items || res.items.length === 0) return null;

    const firstTokenStart = Math.max(0, res.items[0].tokenStart - blockStart);
    const docLen = context.state.doc.length;

    const options = res.items.map((item) => {
      const localFrom = Math.max(0, Math.min(docLen, item.tokenStart - blockStart));
      const localTo = Math.max(localFrom, Math.min(docLen, item.tokenEnd - blockStart));

      return {
        label: item.label,
        type: item.kind,
        detail: item.detail || '',
        apply: (view) => {
          const curLen = view.state.doc.length;
          const safeFrom = Math.max(0, Math.min(curLen, localFrom));
          const safeTo = Math.max(safeFrom, Math.min(curLen, localTo));

          if (item.rawSnippet) {
            try {
              const fn = snippet(toCmSnippetTemplate(item.rawSnippet));
              fn(view, null, safeFrom, safeTo);
              return;
            } catch (_) {}
          }

          const insertText = item.insert || item.label;
          const caretPos = Math.max(safeFrom, safeFrom + insertText.length - (item.cursorBack || 0));
          view.dispatch({
            changes: { from: safeFrom, to: safeTo, insert: insertText },
            selection: { anchor: caretPos },
          });
        },
        info: async () => {
          const resolved = await TypstCompletionEngine.resolveCompletionItem(item);
          const docStr = resolved?.documentation || resolved?.detail;
          if (!docStr) return null;
          const el = document.createElement('div');
          el.textContent = docStr;
          return el;
        },
      };
    });

    return {
      from: Math.min(docLen, firstTokenStart),
      options,
      filter: false,
    };
  };

  const typstHover = hoverTooltip(async (view, pos) => {
    const rawSource = getRawSource();
    const globalOffset = getBlockStart() + pos;
    const hover = await TypstCompletionEngine.requestHover(rawSource, globalOffset, TypstVFS.activeFile);
    if (!hover || !hover.contents) return null;

    let text = '';
    if (typeof hover.contents === 'string') text = hover.contents;
    else if (typeof hover.contents.value === 'string') text = hover.contents.value;
    else if (Array.isArray(hover.contents)) {
      text = hover.contents.map((c) => (typeof c === 'string' ? c : c.value || '')).join('\n');
    }
    text = text.trim();
    if (!text) return null;

    return {
      pos,
      above: true,
      create() {
        const dom = document.createElement('div');
        dom.className = 'cm-hover-card';
        dom.textContent = text.slice(0, 600);
        return { dom };
      },
    };
  });

  const extraKeymaps = [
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
      run: (view) => {
        if (!isFullSource && onExitUp) {
          const head = view.state.selection.main.head;
          const line = view.state.doc.lineAt(head);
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
      run: (view) => {
        if (!isFullSource && onExitDown) {
          const head = view.state.selection.main.head;
          const line = view.state.doc.lineAt(head);
          if (line.number === view.state.doc.lines) {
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
    signatureTooltipField,
    typstHover,
    autocompletion({
      override: [completionSource],
      activateOnTyping: true,
      icons: true,
      optionClass: () => 'cm-lsp-option',
    }),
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

        const isTyping = update.transactions.some((tr) => tr.isUserEvent('input.type'));
        if (isTyping) {
          const pos = sel.head;
          const rawSource = getRawSource();
          const ctx = TypstCompletionEngine.detectContext(rawSource, getBlockStart() + pos);
          if (
            ctx &&
            !ctx.midToken &&
            (ctx.mode === 'param-value' ||
              ctx.mode === 'quote-param' ||
              ctx.mode === 'label-ref' ||
              ctx.mode === 'quote-image' ||
              ctx.mode === 'quote-import' ||
              ctx.triggerCharacter === '#' ||
              ctx.triggerCharacter === '.')
          ) {
            setTimeout(() => startCompletion(update.view), 0);
          }
        }
      } else if (update.selectionSet && onSelectionChange) {
        const sel = update.state.selection.main;
        onSelectionChange(sel.anchor, sel.head);
      }

      if (update.docChanged || update.selectionSet) {
        clearTimeout(sigRequestTimer);
        sigRequestTimer = setTimeout(async () => {
          if (!update.view.hasFocus) return;
          const pos = update.view.state.selection.main.head;
          const rawSource = getRawSource();
          const globalOffset = getBlockStart() + pos;
          const ctx = TypstCompletionEngine.detectContext(rawSource, globalOffset);
          if (ctx && ctx.inCall) {
            const sig = await TypstCompletionEngine.requestSignatureHelp(rawSource, globalOffset, TypstVFS.activeFile);
            if (sig && Array.isArray(sig.signatures) && sig.signatures.length > 0) {
              const activeSig = sig.signatures[sig.activeSignature || 0] || sig.signatures[0];
              update.view.dispatch({
                effects: setSignatureTooltipEffect.of({
                  pos,
                  above: true,
                  create() {
                    const dom = document.createElement('div');
                    dom.className = 'cm-sig-tooltip';
                    dom.textContent = activeSig.label;
                    return { dom };
                  },
                }),
              });
              return;
            }
          }
          update.view.dispatch({ effects: setSignatureTooltipEffect.of(null) });
        }, 120);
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

  const view = new EditorView({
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
    setDiagnostics: (diags) => {
      const blockStart = getBlockStart();
      const docLen = view.state.doc.length;
      const blockEnd = blockStart + docLen;
      const cmDiags = [];

      for (let i = 0; i < (diags || []).length; i++) {
        const d = diags[i];
        if (!d || typeof d.offset !== 'number') continue;
        if (d.offset < blockStart || d.offset > blockEnd) continue;
        const from = Math.max(0, Math.min(docLen, d.offset - blockStart));
        const to = Math.max(from, Math.min(docLen, (d.endOffset || d.offset + 1) - blockStart));
        cmDiags.push({
          from,
          to: to === from && from < docLen ? from + 1 : to,
          severity: d.severity === 'warning' ? 'warning' : (d.severity === 'info' ? 'info' : 'error'),
          message: d.message + (d.hint ? '\n' + d.hint : ''),
        });
      }
      view.dispatch(setDiagnostics(view.state, cmDiags));
    },
    openFind: () => openSearchPanel(view),
    triggerCompletion: () => startCompletion(view),
    focus: () => view.focus(),
    hasFocus: () => view.hasFocus,
    destroy: () => {
      clearTimeout(sigRequestTimer);
      view.destroy();
    },
  };
}
