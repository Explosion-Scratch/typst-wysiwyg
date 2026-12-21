import { EditorConfig } from '../config.js';

export const TINYMIST_CONFIG = {
  colorTheme: 'light',
  triggerSuggest: true,
  triggerParameterHints: true,
  triggerSuggestAndParameterHints: true,
  supportHtmlInMarkdown: false,
  postfix: true,
  postfixUfcs: true,
  postfixUfcsLeft: true,
  postfixUfcsRight: true,
  semanticTokens: 'enable',
  formatterMode: 'typstyle',
  exportPdf: 'never',
  compileStatus: 'enable',
  lint: { enabled: true, when: 'onType' },
  completion: {
    triggerOnSnippetPlaceholders: true,
    symbol: 'step',
    postfix: true,
    postfixUfcs: true,
    postfixUfcsLeft: true,
    postfixUfcsRight: true,
    // `postfixSnippets` is a list of custom snippets in tinymist, not a flag;
    // passing `true` made the whole `completion` object fail to deserialize.
  },
};

export function fileUriFor(path) {
  const clean = String(path || EditorConfig.files.defaultMain)
    .trim()
    .replace(/^(\.\/|\/)+/, '');
  return 'file:///' + encodeURI(clean);
}

export function offsetToPosition(src, offset) {
  let line = 0;
  let character = 0;
  const end = Math.max(0, Math.min(offset, src.length));
  for (let i = 0; i < end; i++) {
    if (src[i] === '\n') {
      line++;
      character = 0;
    } else {
      character++;
    }
  }
  return { line, character };
}

export function positionToOffset(src, pos) {
  // Walks newlines with indexOf instead of splitting the whole document, so
  // per-diagnostic / per-edit conversions stay proportional to the target line.
  const text = String(src || '');
  const wantLine = Math.max(0, pos?.line ?? 0);
  let lineStart = 0;
  for (let l = 0; l < wantLine; l++) {
    const nl = text.indexOf('\n', lineStart);
    if (nl === -1) break;
    lineStart = nl + 1;
  }
  let lineEnd = text.indexOf('\n', lineStart);
  if (lineEnd === -1) lineEnd = text.length;
  const ch = Math.max(0, Math.min(pos?.character ?? 0, lineEnd - lineStart));
  return lineStart + ch;
}
