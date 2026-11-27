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
import type { Project, Sku } from '../server/types.ts';
import { prepareAndConfirm } from './prepare-helper.ts';

const baseConfig: RuntimeConfig = {
  apiKey: 'test-key', baseUrl: 'http://127.0.0.1:1', imageModel: 'mock-image-model',
  aiConfigured: false, textConfigured: false, visionConfigured: false, imageBudget: 60, requestTimeoutMs: 5000,
};

const brief = { category: '发饰', brand: '', style: '简约', audience: '', extraInfo: '', request: '' };

interface Harness {
  request: (pathname: string, init?: RequestInit) => Promise<Response>;
  project: Project;
  calls: Array<{ url: string; body: Record<string, unknown> }>;
}

function png(color: string, width = 320): Promise<Buffer> {
  return sharp({ create: { width, height: width, channels: 3, background: color } }).png().toBuffer();
}

function mockModel(t: test.TestContext, harness: Harness, options: { visionFails?: boolean } = {}): void {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (!url.includes('/images/generations') && !url.includes('/chat/completions')) return originalFetch(input, init);
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    harness.calls.push({ url, body });
    if (url.includes('/images/generations')) {
      const image = await png('#c9a06a', 64);
      return new Response(JSON.stringify({
        data: [{ b64_json: image.toString('base64') }],
        usage: { generated_images: 1, input_images: 0, output_tokens: 40, total_tokens: 40 },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (options.visionFails) {
      return new Response(JSON.stringify({ error: { message: '视觉服务暂时不可用' } }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({
        verdict: 'needs-human', score: 74,
        summary: '商品主体完整，但文字接近底部安全区',
        issues: [{ code: 'TEXT_SAFE_ZONE', severity: 'warning', message: '底部文字接近安全区，发布前请人工确认' }],
      }) } }],
      usage: { prompt_tokens: 120, completion_tokens: 46, total_tokens: 166 },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
}

async function createHarness(t: test.TestContext, options: {
  config?: RuntimeConfig;
  images?: Array<{ color: string; name: string }>;
  generationMode?: string;
  consistencyMode?: string;
  assetPlan?: { main: number; detail: number; skuPerSku: number };
} = {}): Promise<Harness> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'listing-phase5-'));
  const config = options.config ?? baseConfig;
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
  const images = options.images ?? [{ color: '#b65b50', name: '商品.png' }];
  const form = new FormData();
  for (const image of images) {
    const buffer = await png(image.color);
    form.append('images', new Blob([new Uint8Array(buffer)], { type: 'image/png' }), image.name);
  }
  form.append('brief', JSON.stringify(brief));
  form.append('generationMode', options.generationMode ?? 'offline');
  if (options.consistencyMode) form.append('consistencyMode', options.consistencyMode);
  if (options.assetPlan) form.append('assetPlan', JSON.stringify(options.assetPlan));
  const created = await request('/api/projects', { method: 'POST', body: form });
  const text = await created.text();
  assert.equal(created.status, 201, text);
  return { request, project: JSON.parse(text) as Project, calls: [] };
}

function jsonPost(body: unknown): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

function jsonPatch(body: unknown): RequestInit {
  return { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

function toInput(sku: Sku) {
  return {
    id: sku.id, name: sku.name, sourceImageIds: sku.sourceImageIds, coverImageId: sku.coverImageId,
    facts: sku.facts, unconfirmedFields: sku.unconfirmedFields, price: sku.price, stock: sku.stock, code: sku.code,
  };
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

async function waitReviewed(request: Harness['request'], projectId: string): Promise<Project> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const current = await (await request('/api/projects/' + projectId)).json() as Project;
    if (current.review) return current;
    await delay(50);
  }
  throw new Error('等待自动审稿超时');
}

test('视觉审稿记录模型、用量与问题；本地重排会作废旧审稿', { timeout: 90_000 }, async (t) => {
  const config: RuntimeConfig = { ...baseConfig, visionConfigured: true, visionModel: 'mock-vision' };
  const harness = await createHarness(t, { config, assetPlan: { main: 1, detail: 0, skuPerSku: 0 } });
  mockModel(t, harness);
  await prepareAndConfirm(harness.request, harness.project.id);
  const started = await harness.request('/api/projects/' + harness.project.id + '/generate', { method: 'POST' });
  assert.equal(started.status, 202);
  const generated = await waitDone(harness.request, harness.project.id);
  assert.equal(generated.status, 'completed', generated.error);
  const done = await waitReviewed(harness.request, harness.project.id);
  assert.equal(done.assets.length, 1);
  assert.equal(done.usage?.imageCalls, 0, '离线生成不应请求图像模型');
  assert.equal(done.usage?.visionCalls, 1);
  assert.equal(done.usage?.totalTokens, 166);
  assert.equal(done.review?.checked, 1);
  assert.equal(done.review?.needsHuman, 1);
  assert.equal(done.assets[0].review?.source, 'vision-ai');
  assert.equal(done.assets[0].review?.model, 'mock-vision');
  assert.equal(done.assets[0].review?.status, 'needs-human');
  assert.equal(done.assets[0].review?.issues[0].code, 'TEXT_SAFE_ZONE');
  const manual = await harness.request('/api/projects/' + done.id + '/review', jsonPost({}));
  const manualText = await manual.text();
  assert.equal(manual.status, 200, manualText);
  const reviewed = JSON.parse(manualText) as Project;
  assert.equal(reviewed.usage?.visionCalls, 2);
  assert.equal(harness.calls.filter((call) => call.url.includes('/chat/completions')).length, 2);
  assert.equal(harness.calls.filter((call) => call.url.includes('/images/generations')).length, 0, '离线生成不应请求图像模型');
  const relayout = await harness.request('/api/projects/' + done.id + '/assets/' + done.assets[0].id + '/relayout',
    jsonPost({ templateId: 'poster', headline: '重排后作废审稿' }));
  const relayoutText = await relayout.text();
  assert.equal(relayout.status, 200, relayoutText);
  const local = JSON.parse(relayoutText) as Project;
  assert.equal(local.assets[0].review, undefined, '本地重排后旧审稿必须作废');
  assert.equal(local.review, undefined, '本地重排后项目审稿汇总必须作废');
});

test('视觉审稿失败回退本地检查并留下提示，不伪造通过', { timeout: 90_000 }, async (t) => {
  const config: RuntimeConfig = { ...baseConfig, visionConfigured: true, visionModel: 'mock-vision' };
  const harness = await createHarness(t, { config, assetPlan: { main: 1, detail: 0, skuPerSku: 0 } });
  mockModel(t, harness, { visionFails: true });
  await prepareAndConfirm(harness.request, harness.project.id);
  await harness.request('/api/projects/' + harness.project.id + '/generate', { method: 'POST' });
  const generated = await waitDone(harness.request, harness.project.id);
  assert.equal(generated.status, 'completed', generated.error);
  const done = await waitReviewed(harness.request, harness.project.id);
  assert.equal(done.assets[0].review?.source, 'local-check');
  assert.equal(done.assets[0].review?.status, 'passed');
  assert.ok(done.review?.warnings.some((warning) => warning.includes('视觉审稿失败')), JSON.stringify(done.review?.warnings));
  assert.equal(done.usage?.visionCalls, 0);
});

test('AI 自主同 SKU 后续素材会消费主推锚点作为额外参考图', { timeout: 90_000 }, async (t) => {
  const config: RuntimeConfig = { ...baseConfig, aiConfigured: true, imageModel: 'seedream-5.5', imageBudget: 2 };
  const harness = await createHarness(t, { config, consistencyMode: 'ai-creative', generationMode: 'ai', assetPlan: { main: 1, detail: 0, skuPerSku: 2 } });
  mockModel(t, harness);
  const generated = await harness.request('/api/projects/' + harness.project.id + '/generate', { method: 'POST' });
  assert.equal(generated.status, 202);
  const done = await waitDone(harness.request, harness.project.id);
  const calls = harness.calls.filter((call) => call.url.includes('/images/generations'));
  assert.equal(calls.length, 2);
  assert.equal(typeof calls[0].body.image, 'string');
  assert.ok(Array.isArray(calls[1].body.image));
  assert.equal((calls[1].body.image as unknown[]).length, 2, '同 SKU 第二张应带原图与主推锚点');
  const anchor = done.assets.find((asset) => asset.id === done.heroAnchor?.assetId);
  assert.ok(anchor);
  assert.ok(anchor.skuIds.includes(harness.project.heroSkuId!));
  assert.equal(done.heroAnchor?.skuId, harness.project.heroSkuId);
});

test('单张 strict 重生成不受无关 AI 素材预算阻断', { timeout: 90_000 }, async (t) => {
  const config: RuntimeConfig = { ...baseConfig, aiConfigured: true, imageBudget: 0 };
  const harness = await createHarness(t, { config, consistencyMode: 'ai-creative', generationMode: 'offline', assetPlan: { main: 2, detail: 0, skuPerSku: 0 } });
  await prepareAndConfirm(harness.request, harness.project.id);
  const target = harness.project.assets[0];
  assert.ok(target);
  const patched = await harness.request('/api/projects/' + harness.project.id + '/assets/' + target.id, jsonPatch({ strategy: 'strict' }));
  assert.equal(patched.status, 200, await patched.text());
  const regenerated = await harness.request('/api/projects/' + harness.project.id + '/assets/' + target.id + '/regenerate', jsonPost({}));
  assert.equal(regenerated.status, 202, await regenerated.text());
  let done: Project | null = null;
  for (let attempt = 0; attempt < 200; attempt += 1) {
    done = await (await harness.request('/api/projects/' + harness.project.id)).json() as Project;
    if (done.assets.find((asset) => asset.id === target.id)?.status === 'completed') break;
    if (done.status === 'failed') break;
    await delay(50);
  }
  assert.equal(done?.status, 'draft', done?.error ?? '');
  assert.equal(done?.assets.find((asset) => asset.id === target.id)?.status, 'completed');
  assert.equal(harness.calls.filter((call) => call.url.includes('/images/generations')).length, 0);
});

test('AI 自主先出主推 SKU 并记录锚点；超出图像预算立即停止且不无限重试', { timeout: 90_000 }, async (t) => {
  const config: RuntimeConfig = { ...baseConfig, aiConfigured: true, imageBudget: 2 };
  const harness = await createHarness(t, {
    config,
    consistencyMode: 'ai-creative',
    generationMode: 'ai',
    images: [{ color: '#b65b50', name: '款一.png' }, { color: '#3c6f8f', name: '款二.png' }],
    assetPlan: { main: 1, detail: 0, skuPerSku: 1 },
  });
  const origin = harness.project.skus[0];
  const [first, second] = harness.project.sourceImages;
  assert.ok(first && second);
  const skuA = { ...toInput(origin), id: 'sku-a', name: '款一', sourceImageIds: [first.id], coverImageId: first.id };
  const skuB = { ...toInput(origin), id: 'sku-b', name: '款二', sourceImageIds: [second.id], coverImageId: second.id };
  const patched = await harness.request('/api/projects/' + harness.project.id, jsonPatch({ skus: [skuA, skuB], heroSkuId: 'sku-a' }));
  const patchedText = await patched.text();
  assert.equal(patched.status, 200, patchedText);
  mockModel(t, harness);
  const generated = await harness.request('/api/projects/' + harness.project.id + '/generate', { method: 'POST' });
  assert.equal(generated.status, 202);
  const generatedState = await waitDone(harness.request, harness.project.id);
  assert.equal(generatedState.status, 'failed');
  const done = await waitReviewed(harness.request, harness.project.id);
  assert.equal(harness.calls.filter((call) => call.url.includes('/images/generations')).length, 2, '预算为 2 时不能发起第三次图像请求');
  assert.equal(done.usage?.imageCalls, 2);
  const completed = done.assets.filter((asset) => asset.status === 'completed');
  const failed = done.assets.filter((asset) => asset.status === 'failed');
  assert.equal(completed.length, 2);
  assert.equal(failed.length, 1);
  assert.match(failed[0].error ?? '', /上限/);
  const heroAsset = done.assets.find((asset) => asset.kind === 'sku' && asset.skuIds[0] === 'sku-a');
  assert.ok(heroAsset);
  assert.ok(heroAsset.aiCreative);
  assert.equal(done.heroAnchor?.assetId, heroAsset.id);
  assert.equal(done.heroAnchor?.skuId, 'sku-a');
  assert.equal(done.review?.checked, 2);
  assert.equal(done.review?.needsHuman, 2, '没有视觉模型时 AI 创意图只能待人工');
  const single = await harness.request('/api/projects/' + harness.project.id + '/review', jsonPost({ assetIds: [heroAsset.id] }));
  const singleText = await single.text();
  assert.equal(single.status, 200, singleText);
  const singleDone = JSON.parse(singleText) as Project;
  assert.equal(singleDone.review?.checked, 2, '单张复审不应丢掉其他已审素材的汇总');
  assert.equal(singleDone.review?.needsHuman, 2);
});
