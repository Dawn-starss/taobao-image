import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const port = Number(process.env.PORT) || 8787;
const url = `http://127.0.0.1:${port}`;
const healthUrl = `${url}/api/health`;
const serverEntry = path.join(root, 'server', 'index.ts');
const noBrowser = process.env.LISTING_STUDIO_NO_BROWSER === '1';

if (!existsSync(serverEntry)) {
  console.error('[ERROR] server/index.ts is missing. Restore the application files and try again.');
  process.exit(1);
}

async function isReady() {
  try {
    const response = await fetch(healthUrl, { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch {
    return false;
  }
}

function openBrowser() {
  console.log(`Application ready: ${url}`);
  if (noBrowser) return;
  const browser = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  browser.on('error', (error) => {
    console.error(`[WARN] Could not open the browser automatically: ${error.message}`);
    console.log(`Open this address manually: ${url}`);
  });
  browser.unref();
}

if (await isReady()) {
  console.log('Listing Studio is already running.');
  openBrowser();
  process.exit(0);
}

console.log('Starting Listing Studio...');
const server = spawn(process.execPath, [serverEntry], {
  cwd: root,
  env: process.env,
  stdio: 'inherit',
});

let exited = false;
let spawnError = false;
server.once('error', (error) => {
  spawnError = true;
  exited = true;
  console.error(`[ERROR] Could not start the server: ${error.message}`);
  process.exitCode = 1;
});
server.once('exit', (code, signal) => {
  exited = true;
  if (code !== 0 && !signal) {
    console.error(`[ERROR] Server stopped with exit code ${code ?? 1}.`);
    process.exitCode = code ?? 1;
  }
});

const deadline = Date.now() + 30_000;
while (!exited && Date.now() < deadline) {
  if (await isReady()) {
    openBrowser();
    break;
  }
  await new Promise((resolve) => setTimeout(resolve, 250));
}

if (!exited && !await isReady()) {
  console.error('[ERROR] The server did not become ready within 30 seconds. Check the error messages above.');
  console.log(`If the server is still starting, open ${url} manually.`);
} else if (spawnError) {
  process.exitCode = 1;
}
