import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.ts';

const tokenKey = 'LISTING_STUDIO_SHUTDOWN_TOKEN';

test('启动器关闭接口要求本机令牌并只发出一次关闭事件', async (t) => {
  const previousToken = process.env[tokenKey];
  process.env[tokenKey] = 'launcher-test-token';
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'listing-launcher-'));
  const app = createApp({ dataRoot });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    if (previousToken === undefined) delete process.env[tokenKey];
    else process.env[tokenKey] = previousToken;
    await rm(dataRoot, { recursive: true, force: true });
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const endpoint = 'http://127.0.0.1:' + address.port + '/api/shutdown';

  const missing = await fetch(endpoint, { method: 'POST' });
  assert.equal(missing.status, 403);
  const wrong = await fetch(endpoint, {
    method: 'POST', headers: { 'X-Listing-Studio-Shutdown': 'wrong-token' },
  });
  assert.equal(wrong.status, 403);

  const shutdownEvent = once(app, 'shutdown');
  const accepted = await fetch(endpoint, {
    method: 'POST', headers: { 'X-Listing-Studio-Shutdown': 'launcher-test-token' },
  });
  assert.equal(accepted.status, 200);
  assert.deepEqual(await accepted.json(), { ok: true, stopping: true });
  await shutdownEvent;
  const repeated = await fetch(endpoint, {
    method: 'POST', headers: { 'X-Listing-Studio-Shutdown': 'launcher-test-token' },
  });
  assert.equal(repeated.status, 202);
});
