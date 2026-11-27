import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { setTimeout as delay } from 'node:timers/promises';
import { createApp } from '../server/app.ts';
import type { RuntimeConfig } from '../server/config.ts';
import type { Project } from '../server/types.ts';
import { prepareAndConfirm } from './prepare-helper.ts';

const offlineConfig: RuntimeConfig = {
  apiKey: '', baseUrl: 'http://127.0.0.1:1', imageModel: '',
  aiConfigured: false, textConfigured: false, visionConfigured: false, imageBudget: 60, requestTimeoutMs: 200,
};

const aiConfig: RuntimeConfig = {
  apiKey: 'test-key', baseUrl: 'http://127.0.0.1:1', imageModel: 'mock-image-model',
  aiConfigured: true, textConfigured: false, visionConfigured: false, imageBudget: 60, requestTimeoutMs: 5000,
};

const brief = { category: '', brand: '', style: '简约', audience: '', extraInfo: '', request: '' };

interface Harness {
  request: (pathname: string, init?: RequestInit) => Promise<Response>;
  project: Project;
}

async function createHarness(t: test.TestContext, options: {
  config?: RuntimeConfig;
  generationMode?: string;
  consistencyMode?: string;
  assetPlan?: { main: number; detail: number; skuPerSku: number };
}): Promise<Harness> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'listing-audit-'));
  const config = options.config ?? offlineConfig;
  const app = createApp({ dataRoot, runtimeConfig: () => config });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.close();
    await rm(dataRoot, { recursive: true, force: true });
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = 'http://127.0.0.1:' + address.port;
  const request = (pathname: string, init?: RequestInit) => fetch(base + pathname, init);
  const source = await sharp({ create: { width: 320, height: 320, channels: 3, background: '#b65b50' } }).png().toBuffer();
  const form = new FormData();
  form.append('images', new Blob([new Uint8Array(source)], { type: 'image/png' }), '商品.png');
  form.append('brief', JSON.stringify(brief));
  form.append('generationMode', options.generationMode ?? 'offline');
  if (options.consistencyMode) form.append('consistencyMode', options.consistencyMode);
  if (options.assetPlan) form.append('assetPlan', JSON.stringify(options.assetPlan));
  const created = await request('/api/projects', { method: 'POST', body: form });
  const text = await created.text();
  assert.equal(created.status, 201, text);
  return { request, project: JSON.parse(text) as Project };
}

function jsonPatch(body: unknown): RequestInit {
  return { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

function jsonPost(body: unknown): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

async function waitDone(request: Harness['request'], projectId: string): Promise<Project> {
  let current: Project | null = null;
  for (let attempt = 0; attempt < 400; attempt += 1) {
    current = await (await request('/api/projects/' + projectId)).json() as Project;
    if (current.status === 'completed' || current.status === 'failed') return current;
    await delay(75);
  }
  throw new Error('等待生成超时');
}

test('启动时保留环境变量里的模型配置，只有保存过设置才覆盖或清空', { timeout: 30_000 }, async (t) => {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'listing-env-'));
  const names = ['AI_API_KEY', 'AI_BASE_URL', 'AI_IMAGE_MODEL', 'AI_TEXT_MODEL'];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]])) as Record<string, string | undefined>;
  t.after(async () => {
    for (const name of names) {
      const value = previous[name];
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(dataRoot, { recursive: true, force: true });
  });
  process.env.AI_API_KEY = 'env-key';
  process.env.AI_BASE_URL = 'http://127.0.0.1:9/v1';
  process.env.AI_IMAGE_MODEL = 'env-model';
  delete process.env.AI_TEXT_MODEL;

  const app = createApp({ dataRoot });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = 'http://127.0.0.1:' + address.port;

  const before = await (await fetch(base + '/api/health')).json();
  assert.equal(before.aiConfigured, true);
  assert.equal(before.mode, 'ai');

  const saved = await fetch(base + '/api/settings', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageApiKey: '', imageModel: '' }),
  });
  assert.equal(saved.status, 200);
  const after = await (await fetch(base + '/api/health')).json();
  assert.equal(after.aiConfigured, false);
  assert.equal(after.mode, 'offline');
});

test('严格一致优先于生成方式：即使生成方式为 AI，商品像素仍在本地合成', { timeout: 60_000 }, async (t) => {
  const { request, project } = await createHarness(t, {
    generationMode: 'ai', assetPlan: { main: 1, detail: 0, skuPerSku: 1 },
  });
  await prepareAndConfirm(request, project.id);
  const response = await request('/api/projects/' + project.id + '/generate', { method: 'POST' });
  assert.equal(response.status, 202);
  const done = await waitDone(request, project.id);
  assert.equal(done.status, 'completed', done.error);
  assert.ok(done.assets.length === 2);
  assert.ok(done.assets.every((asset) => asset.provider === 'sharp-offline'));
  assert.ok(done.assets.every((asset) => !asset.aiCreative && !asset.model && !asset.usage));
});

test('离线合成的项目拒绝把素材或项目切到 AI 自主，避免不可执行的组合', { timeout: 60_000 }, async (t) => {
  const { request, project } = await createHarness(t, { assetPlan: { main: 1, detail: 0, skuPerSku: 0 } });
  const asset = project.assets[0];
  const assetResponse = await request('/api/projects/' + project.id + '/assets/' + asset.id, jsonPatch({ strategy: 'ai-creative' }));
  assert.equal(assetResponse.status, 400);
  assert.match((await assetResponse.json()).error, /离线合成/);

  const projectResponse = await request('/api/projects/' + project.id, jsonPatch({ consistencyMode: 'ai-creative' }));
  assert.equal(projectResponse.status, 400);
  assert.match((await projectResponse.json()).error, /离线合成/);

  const current = await (await request('/api/projects/' + project.id)).json() as Project;
  assert.equal(current.consistencyMode, 'strict');
  assert.equal(current.assets[0].strategy, undefined);
});

test('素材级 AI 自主覆盖只影响该素材，并记录模型与用量', { timeout: 60_000 }, async (t) => {
  const { request, project } = await createHarness(t, {
    config: aiConfig, generationMode: 'auto', assetPlan: { main: 1, detail: 0, skuPerSku: 1 },
  });
  const main = project.assets.find((asset) => asset.kind === 'main');
  const sku = project.assets.find((asset) => asset.kind === 'sku');
  assert.ok(main && sku);
  const patched = await request('/api/projects/' + project.id + '/assets/' + main.id, jsonPatch({ strategy: 'ai-creative' }));
  assert.equal(patched.status, 200);
  assert.equal(((await patched.json()) as Project).assets.find((asset) => asset.id === main.id)?.strategy, 'ai-creative');

  const originalFetch = globalThis.fetch;
  const png = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#3366cc' } }).png().toBuffer();
  let imageCalls = 0;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('/images/generations')) {
      imageCalls += 1;
      return new Response(JSON.stringify({
        data: [{ b64_json: png.toString('base64') }],
        usage: { generated_images: 1, input_images: 1, output_tokens: 120, total_tokens: 120 },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return originalFetch(input, init);
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  await prepareAndConfirm(request, project.id);
  const response = await request('/api/projects/' + project.id + '/generate', { method: 'POST' });
  assert.equal(response.status, 202);
  const done = await waitDone(request, project.id);
  assert.equal(done.status, 'completed', done.error);
  assert.equal(imageCalls, 2);
  const aiAsset = done.assets.find((asset) => asset.id === main.id);
  assert.ok(aiAsset);
  assert.equal(aiAsset.aiCreative, true);
  assert.equal(aiAsset.provider, 'ai:mock-image-model');
  assert.equal(aiAsset.model, 'mock-image-model');
  assert.deepEqual(aiAsset.usage, { generatedImages: 1, inputImages: 1, outputTokens: 120, totalTokens: 120 });
  const localAsset = done.assets.find((asset) => asset.id === sku.id);
  assert.ok(localAsset);
  assert.equal(localAsset.provider, 'ai-bg:mock-image-model');
  assert.equal(localAsset.aiCreative, undefined);
  assert.equal(localAsset.request?.mode, 'empty-background');
  assert.equal(localAsset.request?.referenceCount, 0);
  assert.equal(localAsset.background?.model, 'mock-image-model');

  const zipResponse = await request('/api/projects/' + project.id + '/export.zip');
  assert.equal(zipResponse.status, 200);
  const zip = Buffer.from(await zipResponse.arrayBuffer());
  assert.ok(zip.includes(Buffer.from('AI创意图说明.txt')));
});

test('文案与名称字段锁阻止方案覆盖，并拒绝重新生成文案', { timeout: 60_000 }, async (t) => {
  const { request, project } = await createHarness(t, { assetPlan: { main: 1, detail: 0, skuPerSku: 0 } });
  const projectUrl = '/api/projects/' + project.id;
  const locked = await request(projectUrl, jsonPatch({ lockedFields: ['copy', 'name'] }));
  assert.equal(locked.status, 200);

  const planned = await request(projectUrl + '/creative/plan', jsonPost({}));
  const plannedText = await planned.text();
  assert.equal(planned.status, 200, plannedText);
  const applied = await request(projectUrl + '/creative/apply', jsonPost({}));
  const appliedText = await applied.text();
  assert.equal(applied.status, 200, appliedText);
  const final = JSON.parse(appliedText) as Project;
  assert.equal(final.name, '未命名商品');
  assert.equal(final.copy, null);
  assert.ok(final.creativePlan?.warnings.some((warning) => warning.includes('文案字段已锁定')));

  const regenerate = await request(projectUrl + '/copy/regenerate', { method: 'POST' });
  assert.equal(regenerate.status, 409);
  assert.match((await regenerate.json()).error, /文案相关字段已锁定/);
});
