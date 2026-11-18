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
  postfixSnippets: true,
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
    postfixSnippets: true,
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
  const lines = String(src || '').split('\n');
  const line = Math.max(0, Math.min(pos?.line ?? 0, lines.length - 1));
  const ch = Math.max(0, Math.min(pos?.character ?? 0, lines[line].length));
  let off = 0;
  for (let i = 0; i < line; i++) {
    off += lines[i].length + 1;
  }
  return off + ch;
}
