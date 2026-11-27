// Sandbox-only resolver for incomplete pnpm links; production code is unchanged.
const Module = require('node:module');
const fs = require('node:fs');
const path = require('node:path');

const original = Module._resolveFilename;
const root = process.cwd();
const virtualStore = path.join(root, 'node_modules', '.pnpm');
const semver = require(path.join(virtualStore, 'semver@7.8.6', 'node_modules', 'semver'));
const entries = fs.readdirSync(virtualStore);
const manifestCache = new Map();
const pinned = [
  { name: 'readable-stream', directory: 'readable-stream@2.3.8', parent: 'lazystream' },
  { name: 'glob', directory: 'glob@10.5.0', parent: 'readdir-glob' },
  { name: 'path-scurry', directory: 'path-scurry@1.11.1', parent: 'glob' },
];

function packageParts(request) {
  const parts = request.split('/');
  const name = request.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  return { name, suffix: request.slice(name.length) };
}

function parentManifest(filename) {
  let directory = path.dirname(filename);
  while (directory.startsWith(root)) {
    const manifestPath = path.join(directory, 'package.json');
    if (manifestCache.has(manifestPath)) return manifestCache.get(manifestPath);
    if (fs.existsSync(manifestPath)) {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      manifestCache.set(manifestPath, manifest);
      return manifest;
    }
    directory = path.dirname(directory);
  }
  return undefined;
}

function fallback(request, parent) {
  const { name, suffix } = packageParts(request);
  const prefix = name.replace('/', '+') + '@';
  const candidates = entries.filter((entry) => entry.startsWith(prefix));
  if (!candidates.length) return undefined;
  const manifest = parent?.filename ? parentManifest(parent.filename) : undefined;
  const range = manifest?.dependencies?.[name] || manifest?.optionalDependencies?.[name];
  const versions = candidates.map((entry) => ({ entry, version: entry.slice(prefix.length).split('_')[0] }))
    .filter((item) => semver.valid(item.version));
  const selectedVersion = range && semver.validRange(range)
    ? semver.maxSatisfying(versions.map((item) => item.version), range)
    : undefined;
  const selected = selectedVersion
    ? versions.find((item) => item.version === selectedVersion)
    : versions.sort((a, b) => semver.rcompare(a.version, b.version))[0];
  if (!selected) return undefined;
  return path.join(virtualStore, selected.entry, 'node_modules', name) + suffix;
}

Module._resolveFilename = function (request, parent, ...rest) {
  for (const item of pinned) {
    if ((request === item.name || request.startsWith(item.name + '/')) && parent?.filename.includes(item.parent)) {
      const target = path.join(virtualStore, item.directory, 'node_modules', item.name) + request.slice(item.name.length);
      return original.call(this, target, parent, ...rest);
    }
  }
  try {
    const resolved = original.call(this, request, parent, ...rest);
    const hoisted = path.join(virtualStore, 'node_modules') + path.sep;
    if (typeof resolved === 'string' && resolved.startsWith(hoisted) && request && !request.startsWith('.') && !request.startsWith('node:') && !path.isAbsolute(request)) {
      const target = fallback(request, parent);
      if (target) return original.call(this, target, parent, ...rest);
    }
    return resolved;
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND' || !request || request.startsWith('.') || request.startsWith('node:') || path.isAbsolute(request)) throw error;
    const target = fallback(request, parent);
    if (!target) throw error;
    return original.call(this, target, parent, ...rest);
  }
};
