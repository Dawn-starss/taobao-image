// Test-runner fallback for this workspace's partially linked pnpm installation.
// Normal application code and the package.json test script remain unchanged.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const virtualStore = path.join(root, 'node_modules', '.pnpm');

function exportedEntry(exportsValue) {
  if (typeof exportsValue === 'string') return exportsValue;
  if (!exportsValue || typeof exportsValue !== 'object') return undefined;
  return exportedEntry(exportsValue.import ?? exportsValue.node ?? exportsValue.default ?? exportsValue.require);
}

export async function resolve(specifier, context, nextResolve) {
  if (!specifier || specifier.startsWith('.') || specifier.startsWith('node:') || path.isAbsolute(specifier)) {
    return nextResolve(specifier, context);
  }
  const parts = specifier.split('/');
  const packageName = specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  const subpath = specifier.startsWith('@') ? parts.slice(2).join('/') : parts.slice(1).join('/');
  const prefix = packageName.replace('/', '+') + '@';
  const directory = readdirSync(virtualStore).find((entry) => entry.startsWith(prefix));
  if (!directory) return nextResolve(specifier, context);
  const packageRoot = path.join(virtualStore, directory, 'node_modules', packageName);
  const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
  const entry = subpath || exportedEntry(manifest.exports?.['.']) || manifest.module || manifest.main || 'index.js';
  return { url: pathToFileURL(path.join(packageRoot, entry)).href, shortCircuit: true };
}
