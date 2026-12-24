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
  tooltips,
  hoverTooltip,
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  isolateHistory,
  undo as cmUndo,
  redo as cmRedo,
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
import { linter, setDiagnostics } from '@codemirror/lint';
import { tags } from '@lezer/highlight';

import { TypstScopeEvaluator } from './scope.js';
import { coveredBy } from './view-insets.js';
import { parsePastedLinkUrl, createTypstLink } from './config.js';
import { TypstSyntaxHighlighter, semanticRanges, renderTypstMarkdownHtml } from './highlight.js';
import { TypstVFS } from './vfs.js';
import { openColorPicker } from './color-picker.js';
import { closeStatements, closesFence, completesMk, fencePairAt, opensFence } from './typst-mode.js';
import { rawHighlighting } from './raw-highlight.js';
import { topLevelStatements } from './preamble.js';
import { fileUriFor, offsetToPosition, positionToOffset } from './tinymist/client.js';
import { TypstWasmBridge } from './wasm-bridge.js';
import { referenceAt, referenceCardHtml } from './references.js';
import { initTinymistLsp, getTinymistLsp } from './tinymist/lsp-transport.js';
import { TypstCompletionEngine, createTinymistCmCompletionSource } from './completion.js';

const TYPST_KEYWORDS = new Set([
  'let', 'set', 'show', 'import', 'include', 'context', 'if', 'else',
  'for', 'while', 'in', 'return', 'break', 'continue', 'and', 'or',
  'not', 'true', 'false', 'none', 'auto', 'as',
]);
const TYPST_STMT_KEYWORDS = new Set([
  'let', 'set', 'show', 'import', 'include', 'context', 'if', 'for', 'while', 'return',
]);

const typstStreamLanguage = StreamLanguage.define({
  startState() {
    return {
      blockCommentDepth: 0,
      stack: [],
      afterCall: false,
      afterCallParen: false,
      afterDot: false,
    };
  },
  copyState(state) {
    return {
      blockCommentDepth: state.blockCommentDepth,
      stack: state.stack.slice(),
      afterCall: state.afterCall,
      afterCallParen: state.afterCallParen,
      afterDot: state.afterDot,
    };
  },
  token(stream, state) {
    if (stream.sol()) {
      const topMode = state.stack.length ? state.stack[state.stack.length - 1] : 'markup';
      if (topMode === 'code-stmt' && !/^\s*(?:else\b|\.|,|\[|\(|;)/.test(stream.string)) {
        state.stack.pop();
      }
    }
    const mode = state.stack.length ? state.stack[state.stack.length - 1] : 'markup';
    const isMarkup = mode === 'markup' || mode === 'content';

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

    if (isMarkup && stream.sol() && stream.match(/^\s*={1,6}\s+.*$/)) {
      state.afterCall = false;
      state.afterCallParen = false;
      state.afterDot = false;
      return 'heading';
    }

    if (stream.eatSpace()) return null;

    if (stream.match('//')) {
      stream.skipToEnd();
      state.afterCall = false;
      state.afterCallParen = false;
      state.afterDot = false;
      return 'comment';
    }

    if (stream.match('/*')) {
      state.blockCommentDepth = 1;
      state.afterCall = false;
      state.afterCallParen = false;
      state.afterDot = false;
      while (!stream.eol()) {
        if (stream.match('/*')) state.blockCommentDepth++;
        else if (stream.match('*/')) {
          state.blockCommentDepth--;
          if (state.blockCommentDepth === 0) break;
        } else stream.next();
      }
      return 'comment';
    }

    const wasAfterCall = state.afterCall;
    const wasAfterCallParen = state.afterCallParen;
    const wasAfterDot = state.afterDot;
    state.afterCall = false;
    state.afterCallParen = false;
    state.afterDot = false;

    if (stream.peek() === '\\') {
      stream.next();
      if (!stream.eol()) stream.next();
      return 'escape';
    }

    if (stream.peek() === '$') {
      stream.next();
      if (mode === 'math') state.stack.pop();
      else state.stack.push('math');
      return 'atom';
    }

    if (!isMarkup && stream.peek() === '"') {
      stream.next();
      while (!stream.eol()) {
        const ch = stream.next();
        if (ch === '\\') { if (!stream.eol()) stream.next(); }
        else if (ch === '"') break;
      }
      return 'string';
    }

    if (stream.peek() === '`') {
      stream.next();
      while (!stream.eol()) {
        if (stream.next() === '`') break;
      }
      return 'monospace';
    }

    if (stream.match(/^#?<[a-zA-Z_][a-zA-Z0-9_.:-]*>/)) return 'labelName';
    if (stream.match(/^@[a-zA-Z_][a-zA-Z0-9_.:-]*/)) return 'labelName';

    if (stream.match('#{')) {
      state.stack.push('code-brace');
      return 'punctuation';
    }
    if (stream.match('#(')) {
      state.stack.push('code-paren');
      return 'punctuation';
    }
    if (stream.match('#[')) {
      state.stack.push('content');
      return 'punctuation';
    }

    if (stream.match(/^#[a-zA-Z_][a-zA-Z0-9_-]*/)) {
      const word = stream.current().slice(1);
      if (TYPST_KEYWORDS.has(word)) {
        if (TYPST_STMT_KEYWORDS.has(word) || word === 'else') {
          state.stack.push('code-stmt');
        }
        return 'keyword';
      }
      if (stream.peek() === '.') {
        state.afterDot = true;
        return 'variableName';
      }
      if (/^\s*[\(\[]/.test(stream.string.slice(stream.pos))) {
        state.afterCall = true;
        return 'variableName.function';
      }
      return 'variableName';
    }

    if (wasAfterDot && stream.match(/^[a-zA-Z_][a-zA-Z0-9_-]*/)) {
      if (stream.peek() === '.') {
        state.afterDot = true;
        return 'propertyName';
      }
      if (/^\s*[\(\[]/.test(stream.string.slice(stream.pos))) {
        state.afterCall = true;
        return 'variableName.function';
      }
      return 'propertyName';
    }

    if (stream.peek() === '.' && (!isMarkup || wasAfterCallParen || wasAfterDot)) {
      stream.next();
      state.afterDot = true;
      return 'punctuation';
    }

    if (!isMarkup) {
      if (stream.match(/^(?:0x[0-9a-fA-F]+|0b[01]+|0o[0-7]+|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)(?:pt|mm|cm|in|em|%|deg|rad|fr)?(?![a-zA-Z0-9_])/)) {
        return 'number';
      }
      if (stream.match(/^[a-zA-Z_][a-zA-Z0-9_-]*(?=\s*:)/)) {
        return 'propertyName';
      }
      if (stream.match(/^[a-zA-Z_][a-zA-Z0-9_-]*/)) {
        const word = stream.current();
        if (TYPST_KEYWORDS.has(word)) return 'keyword';
        if (stream.peek() === '.') {
          state.afterDot = true;
          return 'variableName';
        }
        if (/^\s*[\(\[]/.test(stream.string.slice(stream.pos))) {
          state.afterCall = true;
          return 'variableName.function';
        }
        return mode === 'math' ? 'atom' : 'variableName';
      }
    }

    if (mode === 'content' && stream.peek() === ']') {
      stream.next();
      state.stack.pop();
      return 'punctuation';
    }

    if (stream.peek() === '(') {
      stream.next();
      if (wasAfterCall || !isMarkup) {
        state.stack.push('code-paren');
      }
      return 'punctuation';
    }

    if (stream.peek() === ')') {
      stream.next();
      if (mode === 'code-paren') {
        state.stack.pop();
        state.afterCallParen = true;
      }
      return 'punctuation';
    }

    if (stream.peek() === '{' && !isMarkup) {
      stream.next();
      state.stack.push('code-brace');
      return 'punctuation';
    }

    if (stream.peek() === '}' && mode === 'code-brace') {
      stream.next();
      state.stack.pop();
      return 'punctuation';
    }

    if (stream.peek() === ';' && mode === 'code-stmt') {
      stream.next();
      state.stack.pop();
      return 'punctuation';
    }

    if (stream.peek() === '[' && (wasAfterCall || wasAfterCallParen || !isMarkup)) {
      stream.next();
      state.stack.push('content');
      return 'punctuation';
    }

    if (isMarkup) {
      const prevChar = stream.pos > 0 ? stream.string[stream.pos - 1] : '';
      const atWordBoundary = stream.pos === 0 || /[\s([{"']/.test(prevChar);
      const restOfLine = stream.string.slice(stream.pos + 1);
      if (atWordBoundary && stream.peek() === '*' && restOfLine.length > 0 && !/^\s/.test(restOfLine) && /(?:^|[^\\])\*/.test(restOfLine)) {
        stream.next();
        while (!stream.eol()) {
          const ch = stream.next();
          if (ch === '\\') { if (!stream.eol()) stream.next(); }
          else if (ch === '*') break;
        }
        return 'strong';
      }
      if (atWordBoundary && stream.peek() === '_' && restOfLine.length > 0 && !/^\s/.test(restOfLine) && /(?:^|[^\\])_/.test(restOfLine)) {
        stream.next();
        while (!stream.eol()) {
          const ch = stream.next();
          if (ch === '\\') { if (!stream.eol()) stream.next(); }
          else if (ch === '_') break;
        }
        return 'emphasis';
      }
      if (stream.match(/^[a-zA-Z_][a-zA-Z0-9_-]*/)) {
        return null;
      }
    }

    if (stream.match(/^[=+\-*/<>!&|:,;.()[\]{}#_^~]+/)) {
      return 'punctuation';
    }

    stream.next();
    return null;
  },
});

// Colors follow VS Code's default "Light+" theme with the Tinymist grammar.
const typstHighlightStyle = HighlightStyle.define([
  { tag: tags.heading, color: 'light-dark(#800000, #569cd6)', fontWeight: '700' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.monospace, color: 'light-dark(#a31515, #ce9178)' },
  { tag: tags.keyword, color: 'light-dark(#af00db, #c586c0)' },
  { tag: tags.function(tags.variableName), color: 'light-dark(#795e26, #dcdcaa)' },
  { tag: tags.propertyName, color: 'light-dark(#001080, #9cdcfe)' },
  { tag: tags.string, color: 'light-dark(#a31515, #ce9178)' },
  { tag: tags.number, color: 'light-dark(#098658, #b5cea8)' },
  { tag: tags.atom, color: 'light-dark(#001080, #9cdcfe)' },
  { tag: tags.comment, color: 'light-dark(#008000, #6a9955)' },
  { tag: tags.punctuation, color: 'light-dark(#3b3b3b, #d4d4d4)' },
  { tag: tags.labelName, color: 'light-dark(#267f99, #4ec9b0)' },
  { tag: tags.variableName, color: 'light-dark(#001080, #9cdcfe)' },
  { tag: tags.escape, color: 'light-dark(#ee0000, #d7ba7d)' },
]);

// CodeMirror's own defaults assume a light page; these follow the app theme.
export const themedChrome = {
  '.cm-panels': {
    backgroundColor: 'light-dark(#f7f7f5, #1e2022)',
    color: 'var(--text-main)',
  },
  '.cm-textfield': {
    backgroundColor: 'var(--bg-surface)',
    border: '1px solid var(--border-strong)',
  },
  '.cm-button': {
    backgroundImage: 'none',
    backgroundColor: 'var(--bg-subtle)',
    border: '1px solid var(--border-strong)',
  },
  '.cm-searchMatch': { backgroundColor: 'light-dark(#ffff0054, #c9a22755)' },
  '.cm-searchMatch-selected': { backgroundColor: 'light-dark(#ff6a0054, #e07b2f88)' },
  '.cm-selectionMatch': { backgroundColor: 'light-dark(#99ff7780, #6fae5a55)' },
  // Must be at least as specific as CodeMirror's light-theme rule, or its
  // pale lavender wins (glaring on a dark page).
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionLayer .cm-selectionBackground': {
    background: 'var(--selection-bg)',
  },
};

// Made once each: a new theme adds a style sheet, and restyles the whole page,
// every time an editor opens.
const typstThemes = new Map();
function createTypstTheme(isFullSource) {
  if (!typstThemes.has(isFullSource)) typstThemes.set(isFullSource, buildTypstTheme(isFullSource));
  return typstThemes.get(isFullSource);
}

function buildTypstTheme(isFullSource) {
  return EditorView.theme({
    '&': {
      backgroundColor: isFullSource ? 'var(--bg-page)' : 'transparent',
      color: 'light-dark(#191919, #e6e6e6)',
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
      // The text scrolls underneath the header and the status bar.
      padding: isFullSource ? 'calc(16px + var(--view-top, 0px)) 20px calc(16px + var(--view-bottom, 0px))' : '0',
      caretColor: 'var(--accent)',
    },
    '.cm-line': {
      padding: isFullSource ? '0 4px' : '0',
    },
    '.cm-cursor, .cm-dropCursor': {
      borderLeftColor: 'var(--accent)',
      borderLeftWidth: '1.8px',
    },
    '.cm-gutters': {
      backgroundColor: 'light-dark(#f7f7f5, #1e2022)',
      borderRight: '1px solid light-dark(#e6e6e4, #35383c)',
      color: 'light-dark(#9b9b97, #7d8187)',
      fontSize: '11px',
      userSelect: 'none',
    },
    '.cm-activeLineGutter': {
      backgroundColor: 'light-dark(#ebebea, #2c2e31)',
    },
    '.cm-activeLine': {
      backgroundColor: isFullSource ? 'light-dark(rgba(241, 241, 239, 0.72), rgba(255, 255, 255, 0.045))' : 'light-dark(rgba(37, 99, 235, 0.04), rgba(110, 160, 255, 0.056))',
    },
    '.cm-matchingBracket': {
      backgroundColor: 'light-dark(rgba(37, 99, 235, 0.14), rgba(110, 160, 255, 0.196))',
      outline: '1px solid light-dark(rgba(37, 99, 235, 0.35), rgba(110, 160, 255, 0.49))',
      borderRadius: '2px',
    },
    '.cm-tooltip': {
      backgroundColor: 'var(--glass-menu)',
      backdropFilter: 'blur(18px) saturate(1.7)',
      border: '1px solid var(--border-subtle)',
      borderRadius: '12px',
      boxShadow: '0 10px 28px light-dark(rgba(15, 23, 42, 0.12), rgba(0, 0, 0, 0.36)), 0 1px 3px light-dark(rgba(15, 23, 42, 0.06), rgba(0, 0, 0, 0.18))',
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
    '.cm-lintRange-error': {
      backgroundImage:
        'url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%276%27 height=%273%27 viewBox=%270 0 6 3%27%3E%3Cpath d=%27M0 2.3 Q1.5 0.5 3 2.3 T6 2.3%27 fill=%27none%27 stroke=%27%23dc2626%27 stroke-width=%271.15%27 stroke-linecap=%27round%27/%3E%3C/svg%3E")',
      backgroundPosition: 'left bottom',
      backgroundRepeat: 'repeat-x',
      backgroundColor: 'rgba(220, 38, 38, 0.06)',
      textDecoration: 'none',
      paddingBottom: '1px',
      borderRadius: '2px',
    },
    '.cm-lintRange-warning': {
      backgroundImage:
        'url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%276%27 height=%273%27 viewBox=%270 0 6 3%27%3E%3Cpath d=%27M0 2.3 Q1.5 0.5 3 2.3 T6 2.3%27 fill=%27none%27 stroke=%27%23d97706%27 stroke-width=%271.15%27 stroke-linecap=%27round%27/%3E%3C/svg%3E")',
      backgroundPosition: 'left bottom',
      backgroundRepeat: 'repeat-x',
      backgroundColor: 'rgba(217, 119, 6, 0.06)',
      textDecoration: 'none',
      paddingBottom: '1px',
      borderRadius: '2px',
    },
    '.cm-lintRange-info': {
      backgroundImage: 'none',
      borderBottom: '1px dotted var(--accent)',
    },
    '.cm-tooltip-lint': {
      padding: '0',
      overflow: 'hidden',
    },
    '.cm-diagnostic': {
      padding: '8px 10px',
      borderLeft: 'none',
      fontFamily: 'var(--font-sans)',
      fontSize: '12px',
      lineHeight: '1.4',
    },
    '.cm-diagnostic-error': {
      backgroundColor: 'light-dark(#fef2f2, #3a1f1f)',
      color: 'light-dark(#191919, #e6e6e6)',
    },
    '.cm-diagnostic-warning': {
      backgroundColor: 'light-dark(#fffbeb, #352b14)',
      color: 'light-dark(#191919, #e6e6e6)',
    },
    '.cm-lint-tip-msg': {
      fontWeight: '500',
      color: 'light-dark(#191919, #e6e6e6)',
    },
    '.cm-lint-tip-hint': {
      marginTop: '4px',
      fontSize: '11px',
      color: 'light-dark(#6b6b6b, #a0a5ac)',
    },
    '.cm-tooltip-autocomplete > ul': {
      fontFamily: 'var(--font-mono)',
      fontSize: '11.5px',
      maxHeight: '230px',
      // Fixed, so filtering or long citation details never resize the menu.
      width: '360px',
      minWidth: '0',
      maxWidth: 'calc(100vw - 16px)',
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
      backgroundColor: 'var(--bg-hover)',
      color: 'var(--text-main)',
    },
    '.cm-completionLabel': {
      flex: '1',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
    },
    '.cm-completionDetail': {
      fontFamily: 'var(--font-sans)',
      fontSize: '11px',
      color: 'light-dark(#9b9b97, #7d8187)',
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
      color: 'light-dark(#191919, #e6e6e6)',
      lineHeight: '1.45',
    },
    '.cm-search input, .cm-search button': {
      fontFamily: 'var(--font-sans)',
      fontSize: '12px',
    },
    ...themedChrome,
    '.cm-panels': {
      ...themedChrome['.cm-panels'],
      borderBottom: '1px solid light-dark(#e6e6e4, #35383c)',
      fontFamily: 'var(--font-sans)',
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
      const alphaSuffix = this.hex.length === 9 ? this.hex.slice(7, 9) : '';
      const token = view.state.sliceDoc(this.start, this.end);
      openColorPicker({
        anchor: span,
        value: this.hex,
        onClose: () => view.focus(),
        onPick: (hex) => {
          // The code may have changed while the palette was open.
          if (view.state.sliceDoc(this.start, this.end) !== token) return;
          const chosen = hex + alphaSuffix;
          const replacement = this.mode === 'expr' ? ((token.startsWith('#') ? '#' : '') + 'rgb("' + chosen + '")') : chosen;
          view.dispatch({
            changes: { from: this.start, to: this.end, insert: replacement },
          });
        },
      });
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
  const re = /(#?(?:rgb|luma)\(\s*(?:"#[0-9a-fA-F]{3,8}"|'#[0-9a-fA-F]{3,8}'|[^)\n]+)\s*\))|(["']#[0-9a-fA-F]{3,8}["'])|(#([a-zA-Z]+)\b)/g;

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
      } else if (m[3] && Object.prototype.hasOwnProperty.call(TypstScopeEvaluator.namedColors, m[4])) {
        const namedHex = TypstScopeEvaluator.namedColors[m[4]];
        const parsedNamed = TypstScopeEvaluator.parseHexColor(namedHex);
        builder.push(
          Decoration.widget({
            widget: new ColorSwatchWidget(parsedNamed.css, namedHex, absStart, absStart + tok.length, 'expr'),
            side: -1,
          }).range(absStart),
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
// Colours from the simple built-in tokenizer. It guesses, so it only stands in
// until the compiler's own tokens arrive.
const provisionalColors = new Compartment();

const semanticDecosField = StateField.define({
  create() {
    return Decoration.none;
  },
  update(decos, tr) {
    for (const e of tr.effects) {
      if (e.is(setSemanticDecosEffect)) return e.value;
    }
    if (!tr.docChanged) return decos;
    // Tokens on edited lines describe text that no longer exists (typing
    // "a" inside "#t|" must not leave "#t" styled and "a" plain). Drop every
    // token on those lines; fresh tokens for the new text replace them.
    let mapped = decos.map(tr.changes);
    tr.changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
      const fFrom = tr.newDoc.lineAt(fromB).from;
      const fTo = tr.newDoc.lineAt(Math.min(tr.newDoc.length, toB)).to;
      mapped = mapped.update({
        filterFrom: fFrom,
        filterTo: fTo,
        filter: (from, to) => to < fFrom || from > fTo,
      });
    });
    return mapped;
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
          // Show the editor first; provisional colours are already there.
          this.scheduleFetch(view, 60);
        }

        update(update) {
          if (update.docChanged) {
            this._seq++;
            this.scheduleFetch(update.view, 0);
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
          const seq = ++this._seq;
          const fullText = isFullSource ? view.state.doc.toString() : (getRawSource ? getRawSource() : '');
          const blockStart = isFullSource ? 0 : (getBlockStart ? getBlockStart() : 0);
          try {
            // Typst's own parser, from the bundled compiler. Tinymist keeps
            // answering with tokens of an older revision after an edit.
            // A missing quote would turn everything after it into a string.
            const closed = closeStatements(fullText, topLevelStatements(fullText));
            const tokens = await TypstWasmBridge.getSemanticTokens(closed.source);
            if (this._destroyed || seq !== this._seq) return;

            const currentFull = isFullSource ? view.state.doc.toString() : (getRawSource ? getRawSource() : '');
            const currentBlockStart = isFullSource ? 0 : (getBlockStart ? getBlockStart() : 0);
            if (currentFull !== fullText || currentBlockStart !== blockStart) return;

            const docLen = view.state.doc.length;
            const marks = [];
            semanticRanges(closed.source, tokens).forEach((t) => {
              const from = closed.toSource(t.from) - blockStart;
              const to = closed.toSource(t.to) - blockStart;
              if (from < 0 || to > docLen || to <= from) return;
              marks.push(Decoration.mark({ class: t.cls }).range(from, to));
            });

            if (!this._destroyed && seq === this._seq) {
              const effects = [setSemanticDecosEffect.of(Decoration.set(marks, true))];
              if (!this._hasTokens) effects.push(provisionalColors.reconfigure([]));
              this._hasTokens = true;
              view.dispatch({ effects });
            }
          } catch (_) {}
        }
      },
    ),
  ];
}


// Bibliography entry or label target of the reference under the pointer.
function createReferenceHover({ isFullSource, getBlockStart, getRawSource }) {
  return hoverTooltip((view, pos) => {
    const src = isFullSource ? view.state.doc.toString() : getRawSource();
    const base = isFullSource ? 0 : getBlockStart();
    const hit = referenceAt(src, base + pos);
    if (!hit) return null;
    return {
      pos: Math.max(0, hit.start - base),
      end: Math.min(view.state.doc.length, hit.end - base),
      create: () => {
        const dom = document.createElement('div');
        dom.className = 'cm-hover-card cm-ref-hover';
        dom.innerHTML = referenceCardHtml(hit.ref);
        return { dom };
      },
    };
  }, { hoverTime: 200 });
}

// The first editor to open takes several times longer than the next ones, so
// open one out of sight before the user does.
export function warmTypstCodeEditor() {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-9999px;top:0;width:400px;visibility:hidden';
  document.body.appendChild(host);
  const editor = createTypstCodeEditor({ parentEl: host, initialText: '#set text(size: 11pt)\n#let a = rgb("#123456")' });
  setTimeout(() => {
    editor.destroy();
    host.remove();
  }, 200);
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
    onExitLeft,
    onExitRight,
    onExtendOut,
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

  // Shift+arrow at the edge of an inline block carries the selection outside it.
  const extendOut = (key, dir, atEdge) => ({
    key,
    run: (cmView) => {
      const sel = cmView.state.selection.main;
      if (isFullSource || !onExtendOut || !atEdge(cmView.state, sel.head)) return false;
      onExtendOut(dir, sel.anchor);
      return true;
    },
  });

  // "mk" in prose starts an equation here too (see startMkEquation).
  let mkAt = null;
  const inEmptyMk = (s) => mkAt !== null && s.selection.ranges.length === 1 && s.selection.main.empty &&
    s.selection.main.head === mkAt + 1 && s.sliceDoc(mkAt, mkAt + 2) === '$$';
  const mkInput = EditorView.inputHandler.of((cmView, from, to, text) => {
    const s = cmView.state;
    // The equation's own end is there already.
    if (text === '$' && from === to && mkAt !== null && s.sliceDoc(from, from + 1) === '$' &&
        s.sliceDoc(mkAt, mkAt + 1) === '$' && from > mkAt + 1 && !s.sliceDoc(mkAt + 1, from).includes('$')) {
      mkAt = null;
      cmView.dispatch({ selection: { anchor: from + 1 } });
      return true;
    }
    if (text !== 'k' || from !== to || s.selection.ranges.length !== 1) return false;
    const base = isFullSource ? 0 : getBlockStart();
    if (!completesMk(isFullSource ? s.doc.toString() : getRawSource(), base + from)) return false;
    cmView.dispatch({ changes: { from, insert: 'k' }, selection: { anchor: from + 1 }, userEvent: 'input' });
    mkAt = from - 1;
    cmView.dispatch({
      changes: { from: mkAt, to: mkAt + 2, insert: '$$' },
      selection: { anchor: mkAt + 1 },
      annotations: isolateHistory.of('full'),
    });
    return true;
  });

  // Three backticks bring the closing three along; typing those steps over them.
  const sourceAt = (s, pos) => (isFullSource ? [s.doc.toString(), pos] : [getRawSource(), getBlockStart() + pos]);
  const fenceInput = EditorView.inputHandler.of((cmView, from, to, text) => {
    const s = cmView.state;
    if (text !== '`' || from !== to || s.selection.ranges.length !== 1) return false;
    const at = sourceAt(s, from);
    const steps = closesFence(...at);
    if (!steps && !opensFence(...at)) return false;
    cmView.dispatch({
      changes: steps ? undefined : { from, insert: '````' },
      selection: { anchor: from + 1 },
      userEvent: 'input',
    });
    return true;
  });
  const fenceAtCaret = (s) => {
    const sel = s.selection.main;
    return !s.readOnly && s.selection.ranges.length === 1 && sel.empty ? fencePairAt(...sourceAt(s, sel.head)) : null;
  };

  const extraKeymaps = [
    {
      key: 'Enter',
      run: (cmView) => {
        const fence = fenceAtCaret(cmView.state);
        if (!fence) return false;
        const { head } = cmView.state.selection.main;
        const line = '\n' + fence.indent;
        cmView.dispatch({
          changes: { from: head, insert: line + line },
          selection: { anchor: head + line.length },
          scrollIntoView: true,
          userEvent: 'input',
        });
        return true;
      },
    },
    {
      key: 'Backspace',
      run: (cmView) => {
        const fence = fenceAtCaret(cmView.state);
        if (!fence || fence.lang || fence.ticks !== 3) return false;
        const { head } = cmView.state.selection.main;
        cmView.dispatch({ changes: { from: head - 1, to: head + 3 }, userEvent: 'delete.backward' });
        return true;
      },
    },
    {
      key: 'Backspace',
      run: (cmView) => {
        if (!inEmptyMk(cmView.state)) return false;
        const at = mkAt;
        mkAt = null;
        cmView.dispatch({
          changes: { from: at, to: at + 2, insert: 'mk' },
          selection: { anchor: at + 2 },
          annotations: isolateHistory.of('full'),
        });
        return true;
      },
    },
    ...headingKeymaps,
    extendOut('Shift-ArrowUp', -1, (s, head) => s.doc.lineAt(head).number === 1),
    extendOut('Shift-ArrowLeft', -1, (_s, head) => head === 0),
    extendOut('Shift-ArrowDown', 1, (s, head) => s.doc.lineAt(head).number === s.doc.lines),
    extendOut('Shift-ArrowRight', 1, (s, head) => head === s.doc.length),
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
    {
      key: 'ArrowLeft',
      run: (cmView) => {
        if (!isFullSource && onExitLeft) {
          const sel = cmView.state.selection.main;
          if (sel.empty && sel.head === 0) {
            onExitLeft();
            return true;
          }
        }
        return false;
      },
    },
    {
      key: 'ArrowRight',
      run: (cmView) => {
        if (!isFullSource && onExitRight) {
          const sel = cmView.state.selection.main;
          if (sel.empty && sel.head === cmView.state.doc.length) {
            onExitRight();
            return true;
          }
        }
        return false;
      },
    },
  ];

  const extensions = [
    typstStreamLanguage,
    provisionalColors.of(syntaxHighlighting(typstHighlightStyle)),
    createTypstTheme(isFullSource),
    history(),
    drawSelection(),
    bracketMatching(),
    indentOnInput(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    colorSwatchPlugin,
    mkInput,
    fenceInput,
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
    ...(isFullSource ? [EditorView.scrollMargins.of((v) => {
      const { top, bottom } = coveredBy(v.dom.closest('.workspace'));
      return { top, bottom };
    })] : []),
    ...(isFullSource ? [] : [tooltips({ parent: document.body, position: 'fixed' })]),
    rawHighlighting(typstStreamLanguage),
    createSemanticTokensPlugin({ isFullSource, getBlockStart, getRawSource }),
    createReferenceHover({ isFullSource, getBlockStart, getRawSource }),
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
    extensions.push(lineNumbers(), highlightActiveLineGutter(), linter(null));
  }

  function expandDiagnosticRange(doc, rawFrom, rawTo) {
    const len = doc.length;
    if (len === 0) return { from: 0, to: 0 };
    let from = Math.max(0, Math.min(len, rawFrom || 0));
    let to = Math.max(from, Math.min(len, rawTo || from));
    if (to > from) return { from, to };
    const line = doc.lineAt(from);
    const rest = line.text.slice(from - line.from);
    const tokenMatch = rest.match(/^(?:#?[a-zA-Z_][a-zA-Z0-9_-]*|[^\s]+)/);
    if (tokenMatch && tokenMatch[0].length > 0) {
      to = Math.min(line.to, from + tokenMatch[0].length);
    } else if (from < line.to) {
      to = from + 1;
    } else if (line.from < line.to) {
      from = Math.max(line.from, from - 1);
      to = line.to;
    }
    return { from, to };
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
      const mainSel = view.state.selection.main;
      const sameSel = safeAnchor === undefined || (mainSel.anchor === safeAnchor && mainSel.head === safeHead);
      if (cur === text && sameSel) return;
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
    // Source offset of the first visible line; null at the top of the file.
    getTopOffset: () => {
      const { scrollTop } = view.scrollDOM;
      if (scrollTop < 4) return null;
      const box = view.scrollDOM.getBoundingClientRect();
      const covered = coveredBy(view.dom.closest('.workspace')).top;
      return view.posAtCoords({ x: view.contentDOM.getBoundingClientRect().left + 30, y: box.top + covered + 4 }, false);
    },
    // Source offset of the line at a viewport height.
    offsetAtClientY: (clientY) => view.lineBlockAtHeight(clientY - view.documentTop).from,
    scrollToOffset: (offset) => {
      const pos = Math.max(0, Math.min(view.state.doc.length, offset));
      view.dispatch({ effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: pos ? 0 : 20 }) });
    },
    revealCursor: () => view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { yMargin: 28 }) }),
    setDiagnostics: (items) => {
      if (!isFullSource) return;
      const doc = view.state.doc;
      const cmDiags = (items || []).map((d) => {
        const range = expandDiagnosticRange(doc, d.offset, d.endOffset);
        const sev = d.severity === 'warning' ? 'warning' : (d.severity === 'info' || d.severity === 'hint' ? 'info' : 'error');
        const msg = String(d.message || 'Typst error');
        const hint = d.hint ? String(d.hint) : '';
        return {
          from: range.from,
          to: range.to,
          severity: sev,
          message: msg,
          renderMessage: () => {
            const wrap = document.createElement('div');
            const msgEl = document.createElement('div');
            msgEl.className = 'cm-lint-tip-msg';
            msgEl.textContent = msg;
            wrap.appendChild(msgEl);
            if (hint) {
              const hintEl = document.createElement('div');
              hintEl.className = 'cm-lint-tip-hint';
              hintEl.textContent = hint;
              wrap.appendChild(hintEl);
            }
            return wrap;
          },
        };
      });
      view.dispatch(setDiagnostics(view.state, cmDiags));
    },
    undo: () => cmUndo(view),
    redo: () => cmRedo(view),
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

export { typstStreamLanguage };
