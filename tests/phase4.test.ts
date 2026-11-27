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
import type { Project, Sku, UploadedImage } from '../server/types.ts';
import { prepareAndConfirm } from './prepare-helper.ts';

const aiConfig: RuntimeConfig = {
  apiKey: 'test-key', baseUrl: 'http://127.0.0.1:1', imageModel: 'mock-image-model',
  aiConfigured: true, textConfigured: false, visionConfigured: false, imageBudget: 60, requestTimeoutMs: 5000,
};

const brief = { category: '发饰', brand: '', style: '简约', audience: '', extraInfo: '', request: '' };

interface CapturedCall { body: Record<string, unknown>; }
interface Harness {
  request: (pathname: string, init?: RequestInit) => Promise<Response>;
  project: Project;
  dataRoot: string;
  calls: CapturedCall[];
}

function png(color: string, width = 320): Promise<Buffer> {
  return sharp({ create: { width, height: width, channels: 3, background: color } }).png().toBuffer();
}

function mockImages(t: test.TestContext, harness: { calls: CapturedCall[] }, pixel = '#3366cc'): void {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (!url.includes('/images/generations')) return originalFetch(input, init);
    harness.calls.push({ body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> });
    const image = await png(pixel, 64);
    return new Response(JSON.stringify({
      data: [{ b64_json: image.toString('base64') }],
      usage: { generated_images: 1, input_images: 0, output_tokens: 90, total_tokens: 90 },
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
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'listing-phase4-'));
  const config = options.config ?? aiConfig;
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
  form.append('generationMode', options.generationMode ?? 'auto');
  if (options.consistencyMode) form.append('consistencyMode', options.consistencyMode);
  if (options.assetPlan) form.append('assetPlan', JSON.stringify(options.assetPlan));
  const created = await request('/api/projects', { method: 'POST', body: form });
  const text = await created.text();
  assert.equal(created.status, 201, text);
  return { request, project: JSON.parse(text) as Project, dataRoot, calls: [] };
}

function jsonPatch(body: unknown): RequestInit {
  return { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

function jsonPost(body: unknown): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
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

async function dataUrlColor(entry: unknown): Promise<{ r: number; g: number; b: number }> {
  const url = String(entry);
  const [head, body] = url.split(',');
  assert.match(head, /^data:image\/png;base64$/);
  const { data, info } = await sharp(Buffer.from(body, 'base64')).raw().toBuffer({ resolveWithObject: true });
  const offset = Math.floor((info.width * info.height / 2)) * info.channels;
  return { r: data[offset], g: data[offset + 1], b: data[offset + 2] };
}

function isWarm(color: { r: number; g: number; b: number }): boolean { return color.r > 140 && color.r > color.b + 30; }

test('严格一致只请求空背景：不发送商品像素，商品与文字本地合成，重排复用背景', { timeout: 90_000 }, async (t) => {
  const harness = await createHarness(t, { generationMode: 'ai', assetPlan: { main: 1, detail: 0, skuPerSku: 0 } });
  mockImages(t, harness);
  await prepareAndConfirm(harness.request, harness.project.id);
  const response = await harness.request('/api/projects/' + harness.project.id + '/generate', { method: 'POST' });
  assert.equal(response.status, 202);
  const done = await waitDone(harness.request, harness.project.id);
  assert.equal(done.status, 'completed', done.error);
  assert.equal(harness.calls.length, 1);
  const body = harness.calls[0].body;
  assert.equal(body.model, 'mock-image-model');
  assert.equal(body.response_format, 'b64_json');
  assert.equal('image' in body, false, '严格一致不能把商品像素发给模型');
  assert.equal(Array.isArray(body.image), false);
  assert.ok(String(body.prompt).length <= 300);
  const asset = done.assets[0];
  assert.equal(asset.provider, 'ai-bg:mock-image-model');
  assert.equal(asset.aiCreative, undefined);
  assert.equal(asset.background?.model, 'mock-image-model');
  assert.equal(asset.request?.mode, 'empty-background');
  assert.equal(asset.request?.referenceCount, 0);
  assert.equal(asset.request?.batch, 'main');
  assert.deepEqual(asset.usage, { generatedImages: 1, inputImages: 0, outputTokens: 90, totalTokens: 90 });
  const output = path.join(harness.dataRoot, 'projects', done.id, 'assets', asset.id + '.jpg');
  const { data, info } = await sharp(output).raw().toBuffer({ resolveWithObject: true });
  const offset = Math.floor(info.width * info.height / 2 + info.width / 2) * info.channels;
  const center = { r: data[offset], g: data[offset + 1], b: data[offset + 2] };
  assert.ok(isWarm(center), '中心应保留原商品红色，实际 ' + JSON.stringify(center));
  const relayout = await harness.request('/api/projects/' + done.id + '/assets/' + asset.id + '/relayout',
    jsonPost({ templateId: 'poster', headline: '空背景复用', productScale: 1.1 }));
  const relayoutText = await relayout.text();
  assert.equal(relayout.status, 200, relayoutText);
  const local = JSON.parse(relayoutText) as Project;
  assert.equal(harness.calls.length, 1, '本地重排不能再次调用图像模型');
  assert.equal(local.assets[0].provider, 'sharp-local');
  assert.equal(local.assets[0].background?.model, 'mock-image-model');
  const zipResponse = await harness.request('/api/projects/' + done.id + '/export.zip');
  const zip = Buffer.from(await zipResponse.arrayBuffer());
  assert.ok(zip.includes(Buffer.from('AI空背景说明.txt')));
});

test('多 SKU AI 自主：参考图按款隔离，共享素材用主推款，批次按主图详情 SKU 顺序', { timeout: 90_000 }, async (t) => {
  const harness = await createHarness(t, {
    consistencyMode: 'ai-creative',
    images: [{ color: '#b65b50', name: '款一.png' }, { color: '#3c6f8f', name: '款二.png' }],
    assetPlan: { main: 1, detail: 1, skuPerSku: 1 },
  });
  const origin = harness.project.skus[0];
  const [first, second] = harness.project.sourceImages;
  assert.ok(first && second);
  const skuA = { ...toInput(origin), id: 'sku-a', name: '款一', sourceImageIds: [first.id], coverImageId: first.id };
  const skuB = { ...toInput(origin), id: 'sku-b', name: '款二', sourceImageIds: [second.id], coverImageId: second.id };
  const patched = await harness.request('/api/projects/' + harness.project.id,
    jsonPatch({ skus: [skuA, skuB], heroSkuId: 'sku-a' }));
  const patchedText = await patched.text();
  assert.equal(patched.status, 200, patchedText);
  mockImages(t, harness);
  const response = await harness.request('/api/projects/' + harness.project.id + '/generate', { method: 'POST' });
  assert.equal(response.status, 202);
  const done = await waitDone(harness.request, harness.project.id);
  assert.equal(done.status, 'completed', done.error);
  assert.equal(done.assets.length, 4);
  assert.equal(harness.calls.length, 4);
  const colors = [];
  for (const call of harness.calls) {
    const raw = call.body.image;
    const images = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
    assert.equal(images.length, 1, '每张素材只能引用自己 SKU 的图');
    colors.push(await dataUrlColor(images[0]));
  }
  assert.equal(colors.filter(isWarm).length, 3);
  assert.equal(colors.filter((color) => color.b > color.r + 20).length, 1);
  for (const asset of done.assets) {
    assert.equal(asset.aiCreative, true);
    assert.equal(asset.request?.mode, 'creative');
    assert.equal(asset.request?.referenceCount, 1);
    assert.equal(asset.request?.referenceSkuIds.length, 1);
    if (asset.kind === 'sku') {
      assert.equal(asset.request?.referenceSkuIds[0], asset.skuIds[0]);
    } else {
      assert.equal(asset.request?.referenceSkuIds[0], 'sku-a');
    }
  }
  const generationOrder = [...done.assets].sort((a, b) => String(a.request?.at).localeCompare(String(b.request?.at)));
  assert.deepEqual(generationOrder.map((asset) => asset.kind), ['sku', 'main', 'detail', 'sku'], 'AI 自主应先出主推 SKU，再出共享素材，最后其他 SKU');
  assert.equal(generationOrder[0].skuIds[0], 'sku-a');
  assert.equal(generationOrder[3].skuIds[0], 'sku-b');
});

test('未知模型不发送未验证能力，参考图上限为 1', { timeout: 90_000 }, async (t) => {
  const harness = await createHarness(t, {
    config: { ...aiConfig, imageModel: 'mystery-model-9000' },
    consistencyMode: 'ai-creative',
    images: [{ color: '#b65b50', name: '图一.png' }, { color: '#3c6f8f', name: '图二.png' }],
    assetPlan: { main: 1, detail: 0, skuPerSku: 0 },
  });
  mockImages(t, harness);
  const response = await harness.request('/api/projects/' + harness.project.id + '/generate', { method: 'POST' });
  assert.equal(response.status, 202);
  const done = await waitDone(harness.request, harness.project.id);
  assert.equal(done.status, 'completed', done.error);
  const body = harness.calls[0].body;
  assert.equal('watermark' in body, false);
  assert.equal('sequential_image_generation' in body, false);
  const refs = Array.isArray(body.image) ? body.image : typeof body.image === 'string' ? [body.image] : [];
  assert.equal(refs.length, 1);
  assert.equal(done.assets[0].request?.extras.length, 0);
  assert.equal(done.assets[0].request?.referenceCount, 1);
});