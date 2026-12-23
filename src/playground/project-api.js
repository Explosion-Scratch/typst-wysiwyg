// One project of the playground, behind the interface the editor uses for a
// folder of the local server.
import { LocalAPIError, LocalWorkspaceAPI } from '../local-api.js';
import { PROJECT_PREFIX, rootOf } from './projects.js';

export class ProjectAPI extends LocalWorkspaceAPI {
  constructor(store, id) {
    super();
    this.store = store;
    this.id = id;
    this.onStorage = null;
  }

  async connect() {
    return this.workspace();
  }

  async workspace() {
    var project = this.store.get(this.id);
    if (!project) throw new LocalAPIError('This project was deleted.', 404, 'not_found');
    return {
      name: project.name,
      root: rootOf(this.id),
      activeFile: project.active,
      directories: project.directories,
      files: this.store.paths(this.id).map((path) => this.store.fileMeta(this.id, path)).filter(Boolean),
    };
  }

  async readFile(path) {
    return this.store.readFile(this.id, path);
  }

  async writeFile(path, data) {
    if (data instanceof Blob) data = await data.arrayBuffer();
    if (data instanceof ArrayBuffer) data = new Uint8Array(data);
    // First, so that a project deleted in another tab does not come back in part.
    this.store.update(this.id, { updatedAt: Date.now() });
    return { file: this.store.putFile(this.id, path, data) };
  }

  async createDirectory(path) {
    var directories = this.store.get(this.id)?.directories || [];
    this.store.update(this.id, { directories: Array.from(new Set(directories.concat(path))) });
    return {};
  }

  async deleteFile(path) {
    this.store.removeFile(this.id, path);
    return {};
  }

  async renameFile(from, to) {
    await this.writeFile(to, this.store.readFile(this.id, from).data);
    return this.deleteFile(from);
  }

  // The only thing the editor asks the server for by address is packages.
  async request(path, options) {
    var spec = /^\/api\/packages\/preview\/([^/]+)\/([^/]+)$/.exec(path);
    if (!spec) throw new LocalAPIError('This is not available in the playground.', 404);
    var response = await fetch('https://packages.typst.org/preview/' + spec[1] + '-' + spec[2] + '.tar.gz', options);
    if (!response.ok) throw new LocalAPIError('Could not download the package (' + response.status + ').', response.status);
    return response;
  }

  // The same project open in another tab.
  connectEvents(handlers) {
    this.disconnectEvents();
    var prefix = PROJECT_PREFIX + this.id + '/';
    this.onStorage = (event) => {
      if (!event.key || !event.key.startsWith(prefix)) return;
      var path = event.key.slice(prefix.length);
      var meta = this.store.fileMeta(this.id, path);
      handlers.onWorkspace({ changes: [meta ? Object.assign({}, meta, { type: 'changed' }) : { path: path, type: 'deleted' }] });
    };
    window.addEventListener('storage', this.onStorage);
  }

  disconnectEvents() {
    if (this.onStorage) window.removeEventListener('storage', this.onStorage);
    this.onStorage = null;
  }
}
