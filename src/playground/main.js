// The playground: the editor without a server. The address says what is open:
// `#<project id>` is a project in the editor, anything else the home page.
import '../styles.css';
import './playground.css';
import logo from './logo.svg?raw';
import { icon } from '../icons.js';
import { initTheme } from '../theme.js';
import { TypstVFS } from '../vfs.js';
import { ProjectAPI } from './project-api.js';
import { ProjectStore } from './projects.js';
import { showHome } from './home.js';
import { drawThumb } from './thumb.js';

var store = new ProjectStore();
var id = location.hash.slice(1);
var project = /^[a-z0-9]+$/.test(id) ? store.get(id) : null;

var favicon = document.createElement('link');
favicon.rel = 'icon';
favicon.href = 'data:image/svg+xml,' + encodeURIComponent(logo.replace('>', '><style>svg{color:#1f2328}@media(prefers-color-scheme:dark){svg{color:#e8eaed}rect{fill:#5fb8c2}}</style>'));
document.head.append(favicon);

if (project) await openProject();
else {
  initTheme();
  showHome(store);
  document.documentElement.dataset.ready = '';
  window.addEventListener('hashchange', function() { location.reload(); });
}

async function openProject() {
  TypstVFS.inBrowser = true;
  TypstVFS.localApi = new ProjectAPI(store, id);

  var home = document.createElement('a');
  home.className = 'tb-btn home-link';
  home.href = '#';
  home.innerHTML = icon('arrowLeft');
  home.setAttribute('aria-label', 'All projects');
  home.setAttribute('data-tooltip', 'All projects');
  document.querySelector('.titlebar').prepend(home);
  document.querySelector('[data-action="open-folder"] .menu-label').textContent = 'All projects';

  // The page stays hidden until here (see boot.js); the editor shows its own progress.
  document.documentElement.dataset.ready = '';
  var { editor } = await import('../main.js');

  // Remember the open file, and keep the picture on the home page current.
  var timer = 0;
  var remember = async function() {
    clearTimeout(timer);
    timer = 0;
    if (!store.get(id)) return;
    if (TypstVFS.activeFile !== store.get(id).active) store.update(id, { active: TypstVFS.activeFile });
    var picture = await drawThumb();
    if (picture && store.get(id)) store.setThumb(id, picture);
  };
  var rendered = editor.onDocumentRendered;
  editor.onDocumentRendered = function() {
    if (rendered) rendered();
    clearTimeout(timer);
    timer = setTimeout(function() { remember().catch(console.warn); }, 1500);
  };

  window.addEventListener('hashchange', async function() {
    var saved = await editor.flushAutosave();
    if ((!saved || saved.failed) && !confirm('Your last changes could not be saved, because this browser has no room left. Leave and lose them?')) {
      history.replaceState(null, '', '#' + id);
      return;
    }
    if (timer) await remember().catch(console.warn);
    location.reload();
  });
}
