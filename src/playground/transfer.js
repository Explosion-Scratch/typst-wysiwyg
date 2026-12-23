// Projects in and out of the playground. A project is a plain ZIP of its
// files. A backup is a ZIP with a folder for each project and a manifest.
import { createZip, readZip } from '../zip.js';
import { TypstVFS } from '../vfs.js';

var MANIFEST = 'typst-playground.json';

export function fileName(name) {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/^\.+/, '') || 'project';
}

export function exportProject(store, id) {
  return createZip(store.files(id).map(function(file) { return { name: file.path, data: file.data }; }));
}

export function exportAll(store) {
  var taken = new Set();
  var entries = [];
  var projects = store.list().map(function(project) {
    var folder = fileName(project.name);
    for (var n = 2; taken.has(folder.toLowerCase()); n++) folder = fileName(project.name) + ' ' + n;
    taken.add(folder.toLowerCase());
    store.files(project.id).forEach(function(file) { entries.push({ name: folder + '/' + file.path, data: file.data }); });
    return {
      folder: folder, name: project.name, createdAt: project.createdAt, updatedAt: project.updatedAt,
      active: project.active, directories: project.directories, history: store.history(project.id),
    };
  });
  entries.unshift({ name: MANIFEST, data: JSON.stringify({ version: 1, projects: projects }) });
  return createZip(entries);
}

function cleanFiles(files, keepHidden) {
  return files
    .map(function(file) { return { path: TypstVFS.normalizePath(file.name), data: file.data }; })
    .filter(function(file) {
      return file.path && (keepHidden || !file.path.split('/').some(function(part) { return part === '__MACOSX' || part === 'node_modules' || part[0] === '.'; }));
    });
}

// A ZIP of a folder has everything inside that folder.
function withoutOuterFolder(files) {
  var outer = files.length ? files[0].path.split('/')[0] + '/' : '';
  if (!files.every(function(file) { return file.path.startsWith(outer); })) return files;
  return files.map(function(file) { return { path: file.path.slice(outer.length), data: file.data }; });
}

function addProject(store, name, files) {
  if (!files.some(function(file) { return /\.typ$/i.test(file.path); })) throw new Error('“' + name + '” has no .typ file in it.');
  var hasMain = files.some(function(file) { return file.path === 'main.typ'; });
  return store.create(name, files, { active: hasMain ? 'main.typ' : '' });
}

function restoreBackup(store, manifest, files) {
  if (manifest.version !== 1 || !Array.isArray(manifest.projects)) throw new Error('This backup was made by a newer playground.');
  var added = [];
  try {
    manifest.projects.forEach(function(saved) {
      var inside = String(saved.folder) + '/';
      var own = files
        .filter(function(file) { return file.path.startsWith(inside); })
        .map(function(file) { return { path: file.path.slice(inside.length), data: file.data }; });
      var project = store.create(String(saved.name || ''), own, {
        createdAt: Number(saved.createdAt) || Date.now(),
        updatedAt: Number(saved.updatedAt) || Date.now(),
        active: String(saved.active || ''),
        directories: Array.isArray(saved.directories) ? saved.directories.map(String) : [],
      });
      added.push(project);
    });
  } catch (err) {
    added.forEach(function(project) { store.remove(project.id); });
    throw err;
  }
  // Old versions only take the room that is left once every project is in.
  added.forEach(function(project, i) { store.putHistory(project.id, manifest.projects[i].history); });
  return added;
}

// Adds what is in `files` (File objects) as new projects and returns them.
// Nothing that is already here is changed.
export async function importFiles(store, files) {
  var added = [];
  var loose = [];
  for (var file of files) {
    var bytes = new Uint8Array(await file.arrayBuffer());
    if (!/\.zip$/i.test(file.name)) {
      loose.push({ name: file.name, data: bytes });
      continue;
    }
    var entries = await readZip(bytes);
    var manifest = entries.find(function(entry) { return entry.name === MANIFEST; });
    var inside = cleanFiles(entries.filter(function(entry) { return entry !== manifest; }), Boolean(manifest));
    if (manifest) added.push(...restoreBackup(store, JSON.parse(new TextDecoder().decode(manifest.data)), inside));
    else added.push(addProject(store, file.name.replace(/\.zip$/i, ''), withoutOuterFolder(inside)));
  }
  if (loose.length) {
    var main = loose.find(function(entry) { return /\.typ$/i.test(entry.name); }) || loose[0];
    added.push(addProject(store, main.name.replace(/\.[^.]+$/, ''), cleanFiles(loose)));
  }
  return added;
}
