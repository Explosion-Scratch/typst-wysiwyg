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

// Files that belong to the system or to other tools, not to the document.
export function isClutter(path) {
  return path.split('/').some(function(part) { return part === '__MACOSX' || part === 'node_modules' || part[0] === '.'; });
}

function cleanFiles(files, keepHidden) {
  return files
    .map(function(file) { return { path: TypstVFS.normalizePath(file.name), data: file.data }; })
    .filter(function(file) { return file.path && (keepHidden || !isClutter(file.path)); });
}

// A ZIP of a folder has everything inside that folder.
function withoutOuterFolder(files) {
  var outer = files.length ? files[0].path.split('/')[0] + '/' : '';
  if (!files.every(function(file) { return file.path.startsWith(outer); })) return files;
  return files.map(function(file) { return { path: file.path.slice(outer.length), data: file.data }; });
}

function addProject(store, name, files) {
  if (!files.some(function(file) { return /\.typ$/i.test(file.path); })) throw new Error('“' + name + '” has no .typ file in it.');
  // The document itself: main.typ, or the first one that is not in a folder.
  var depth = function(path) { return path.split('/').length; };
  var main = files.map(function(file) { return file.path; }).filter(function(path) { return /\.typ$/i.test(path); })
    .sort(function(a, b) { return (b === 'main.typ') - (a === 'main.typ') || depth(a) - depth(b) || a.localeCompare(b); })[0];
  return store.create(name, files, { active: main });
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

// Adds what is in `files` as new projects and returns them: one for each
// folder and ZIP, and one for all loose files. They are File objects, or
// { file, path } for files from a dropped folder. Nothing that is already here
// is changed.
export async function importFiles(store, files) {
  var added = [];
  var loose = [];
  var folders = new Map();
  for (var item of files) {
    var file = item.file || item;
    var path = item.path || file.webkitRelativePath || file.name;
    var slash = path.indexOf('/');
    // Before it is read, as such folders can be huge.
    if (slash !== -1 && isClutter(path.slice(slash + 1))) continue;
    var bytes = new Uint8Array(await file.arrayBuffer());
    if (slash !== -1) {
      var folder = path.slice(0, slash);
      if (!folders.has(folder)) folders.set(folder, []);
      folders.get(folder).push({ name: path.slice(slash + 1), data: bytes });
      continue;
    }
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
  folders.forEach(function(inside, name) { added.push(addProject(store, name, cleanFiles(inside))); });
  if (loose.length) {
    var main = loose.find(function(entry) { return /\.typ$/i.test(entry.name); }) || loose[0];
    added.push(addProject(store, main.name.replace(/\.[^.]+$/, ''), cleanFiles(loose)));
  }
  return added;
}
