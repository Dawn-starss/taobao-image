import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { setTimeout as delay } from 'node:timers/promises';
import { createApp } from '../server/app.ts';
import type { RuntimeConfig } from '../server/config.ts';
import type { Project, Sku } from '../server/types.ts';
import { prepareAndConfirm, safeMaskPng } from './prepare-helper.ts';

const aiConfig: RuntimeConfig = {
  apiKey: 'phase6-test-key', baseUrl: 'http://127.0.0.1:1', imageModel: 'mock-phase6-image',
  aiConfigured: true, textConfigured: false, visionConfigured: false, imageBudget: 60, requestTimeoutMs: 5000,
};

const offlineConfig: RuntimeConfig = {
  apiKey: 'never-send-this-secret', baseUrl: 'http://127.0.0.1:1', imageModel: 'unused',
  aiConfigured: false, textConfigured: false, visionConfigured: false, imageBudget: 60, requestTimeoutMs: 5000,
};

const brief = { category: '发饰', brand: '', style: '简约大气', audience: '日常通勤', extraInfo: '材质与尺寸待确认，请勿编造。' };

interface Harness {
  request: (pathname: string, init?: RequestInit) => Promise<Response>;
  project: Project;
  dataRoot: string;
  calls: Array<{ body: Record<string, unknown> }>;
}

function png(color: string, width = 320, height = width): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: color } }).png().toBuffer();
}

function mockImages(t: test.TestContext, harness: { calls: Array<{ body: Record<string, unknown> }> }): void {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (!url.includes('/images/generations')) return originalFetch(input, init);
    harness.calls.push({ body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> });
    const image = await png('#efd9b4', 64);
    return new Response(JSON.stringify({
      data: [{ b64_json: image.toString('base64') }],
      usage: { generated_images: 1, input_images: 0, output_tokens: 10, total_tokens: 10 },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
}

async function createHarness(t: test.TestContext, options: {
  images?: string[];
  config?: RuntimeConfig;
  generationMode?: string;
  assetPlan?: { main: number; detail: number; skuPerSku: number };
} = {}): Promise<Harness> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'listing-phase6-'));
  const runtimeConfig = options.config ?? offlineConfig;
  const app = createApp({ dataRoot, runtimeConfig: () => runtimeConfig });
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
  const form = new FormData();
  for (const [index, color] of (options.images ?? ['#b65b50']).entries()) {
    const buffer = await png(color);
    form.append('images', new Blob([new Uint8Array(buffer)], { type: 'image/png' }), '原图' + (index + 1) + '.png');
  }
  form.append('brief', JSON.stringify(brief));
  form.append('generationMode', options.generationMode ?? 'offline');
  form.append('assetPlan', JSON.stringify(options.assetPlan ?? { main: 1, detail: 0, skuPerSku: 0 }));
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
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const current = await (await request('/api/projects/' + projectId)).json() as Project;
    if (current.status === 'completed' || current.status === 'failed') return current;
    await delay(50);
  }
  throw new Error('等待生成超时');
}

async function confirmLayer(request: Harness['request'], projectId: string, skuId: string): Promise<Project> {
  const auto = await request('/api/projects/' + projectId + '/skus/' + skuId + '/mask/auto', { method: 'POST' });
  const autoText = await auto.text();
  assert.equal(auto.status, 200, autoText);
  const payload = JSON.parse(autoText) as { dataUrl: string };
  const autoMask = Buffer.from(payload.dataUrl.split(',')[1], 'base64');
  const meta = await sharp(autoMask).metadata();
  assert.ok(meta.width && meta.height);
  const mask = await safeMaskPng(meta.width, meta.height);
  const saved = await request('/api/projects/' + projectId + '/skus/' + skuId + '/mask', {
    method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: new Uint8Array(mask),
  });
  const savedText = await saved.text();
  assert.equal(saved.status, 200, savedText);
  const confirmed = await request('/api/projects/' + projectId + '/skus/' + skuId + '/mask/confirm', { method: 'POST' });
  const confirmedText = await confirmed.text();
  assert.equal(confirmed.status, 200, confirmedText);
  return JSON.parse(confirmedText) as Project;
}

test('自定义背景只做本地裁切与合成，不请求图像模型；旋转与图层开关生效', { timeout: 90_000 }, async (t) => {
  const harness = await createHarness(t, { config: aiConfig, generationMode: 'ai' });
  const asset = harness.project.assets[0];
  assert.ok(asset);
  mockImages(t, harness);
  const background = await png('#86b36a', 640, 480);
  const upload = await harness.request('/api/projects/' + harness.project.id + '/assets/' + asset.id + '/background', {
    method: 'POST', headers: { 'Content-Type': 'image/png' }, body: new Uint8Array(background),
  });
  const uploadText = await upload.text();
  assert.equal(upload.status, 200, uploadText);
  const uploaded = JSON.parse(uploadText) as Project;
  assert.ok(uploaded.assets[0].customBackground?.url.includes('/backgrounds/'), '应记录自定义背景地址');
  assert.equal(uploaded.assets[0].customBackground?.width, 800);
  assert.equal(uploaded.assets[0].customBackground?.height, 800);
  assert.equal(harness.calls.length, 0, '上传背景不能请求图像模型');

  await prepareAndConfirm(harness.request, harness.project.id);
  const started = await harness.request('/api/projects/' + harness.project.id + '/generate', { method: 'POST' });
  assert.equal(started.status, 202);
  const done = await waitDone(harness.request, harness.project.id);
  assert.equal(done.status, 'completed', done.error);
  assert.equal(harness.calls.length, 0, '已有自定义背景时生成流程不能调用图像模型');
  const generated = done.assets[0];
  assert.equal(generated.provider, 'sharp-custom-bg');
  assert.equal(generated.request?.mode, 'local');
  assert.equal(generated.background, undefined, '不应额外记录 AI 背景');

  const relayout = await harness.request('/api/projects/' + harness.project.id + '/assets/' + asset.id + '/relayout', jsonPost({
    templateId: 'poster', headline: '自定义背景验证', subline: '只做本地裁切与合成',
    productScale: 1.05, productRotation: 12, offsetX: 10, offsetY: -6,
    showShadow: false, showText: false, showFooter: false,
  }));
  const relayoutText = await relayout.text();
  assert.equal(relayout.status, 200, relayoutText);
  const local = JSON.parse(relayoutText) as Project;
  const edited = local.assets[0];
  assert.equal(edited.provider, 'sharp-custom-bg');
  assert.equal(edited.layout?.productRotation, 12);
  assert.equal(edited.layout?.showShadow, false);
  assert.equal(edited.layout?.showText, false);
  assert.equal(edited.layout?.showFooter, false);
  assert.equal(edited.layout?.headline, '自定义背景验证');
  assert.equal(harness.calls.length, 0, '本地重排不能请求图像模型');
  const backgroundResponse = await harness.request('/api/projects/' + harness.project.id + '/assets/' + asset.id + '/background.jpg');
  assert.equal(backgroundResponse.status, 200);
  assert.match(backgroundResponse.headers.get('content-type') ?? '', /image\/jpeg/);

  const locked = await harness.request('/api/projects/' + harness.project.id + '/assets/' + asset.id, jsonPatch({ locked: true }));
  assert.equal(locked.status, 200);
  const rejected = await harness.request('/api/projects/' + harness.project.id + '/assets/' + asset.id + '/background', {
    method: 'POST', headers: { 'Content-Type': 'image/png' }, body: new Uint8Array(background),
  });
  assert.equal(rejected.status, 409, '锁定素材不能更换背景');
});

test('合体图只使用已确认商品层，商品层变化后标记过期，导出包含合体图与风险记录', { timeout: 90_000 }, async (t) => {
  const harness = await createHarness(t, {
    config: offlineConfig,
    images: ['#b65b50', '#3c6f8f', '#4f7d3a'],
    assetPlan: { main: 1, detail: 0, skuPerSku: 1 },
  });
  const [first, second, third] = harness.project.sourceImages;
  assert.ok(first && second && third);
  const origin = harness.project.skus[0];
  const skuA = { ...toInput(origin), id: 'sku-a', name: '款一', sourceImageIds: [first.id], coverImageId: first.id };
  const skuB = { ...toInput(origin), id: 'sku-b', name: '款二', sourceImageIds: [second.id, third.id], coverImageId: second.id };
  const patched = await harness.request('/api/projects/' + harness.project.id, jsonPatch({ skus: [skuA, skuB], heroSkuId: 'sku-a' }));
  const patchedText = await patched.text();
  assert.equal(patched.status, 200, patchedText);
  const withSkus = JSON.parse(patchedText) as Project;
  assert.equal(withSkus.assets.length, 3, "主图 1 张 + 每款 SKU 图 1 张");

  await confirmLayer(harness.request, withSkus.id, 'sku-a');
  const confirmed = await confirmLayer(harness.request, withSkus.id, 'sku-b');
  for (const sku of confirmed.skus) {
    assert.equal(sku.maskStatus, 'confirmed', sku.name + ' 应已确认商品层');
    assert.ok(sku.productLayerHash);
  }

  const created = await harness.request('/api/projects/' + withSkus.id + '/composites', jsonPost({
    skuIds: ['sku-a', 'sku-b'], layout: 'row', width: 1000, height: 1000,
    templateId: 'clean', headline: '两款组合', subline: '仅拼接已确认商品层',
  }));
  const createdText = await created.text();
  assert.equal(created.status, 200, createdText);
  const library = JSON.parse(createdText) as Project;
  assert.equal(library.composites.length, 1, '合体图应进入公共素材库');
  assert.equal(library.assets.length, 3, '合体图不能替换或新增主图、详情、SKU 图');
  const composite = library.composites[0];
  assert.deepEqual(composite.skuIds, ['sku-a', 'sku-b']);
  assert.equal(composite.items.length, 2);
  assert.equal(composite.layout, 'row');
  const compositePath = path.join(harness.dataRoot, 'projects', withSkus.id, 'composites', composite.id + '.jpg');
  const file = await readFile(compositePath);
  const meta = await sharp(file).metadata();
  assert.equal(meta.format, 'jpeg');
  assert.equal(meta.width, 1000);
  assert.equal(meta.height, 1000);

  const updated = await harness.request('/api/projects/' + withSkus.id + '/composites/' + composite.id, jsonPatch({ layout: 'stack', headline: '更新组合' }));
  const updatedText = await updated.text();
  assert.equal(updated.status, 200, updatedText);
  const updatedProject = JSON.parse(updatedText) as Project;
  assert.equal(updatedProject.composites[0].layout, 'stack');
  assert.equal(updatedProject.composites[0].items[0].scale, 1, '更新排版应保留逐款缩放');

  const moved = await harness.request('/api/projects/' + withSkus.id, jsonPatch({
    skus: [
      { ...skuA },
      { ...skuB, sourceImageIds: [third.id, second.id], coverImageId: third.id },
    ],
    heroSkuId: 'sku-a',
  }));
  const movedText = await moved.text();
  assert.equal(moved.status, 200, movedText);
  const changed = JSON.parse(movedText) as Project;
  const movedSku = changed.skus.find((sku) => sku.id === 'sku-b');
  assert.equal(movedSku?.maskStatus, 'pending', '换封面后蒙版应失效');
  assert.equal(movedSku?.productLayerPath, undefined);
  assert.equal(changed.composites[0].stale, true, '商品层变化后合体图应标记需重新合成');
  const staleFile = await readFile(compositePath);
  assert.ok(staleFile.length > 0, '标记过期不应删除合体图文件');
  const rejected = await harness.request('/api/projects/' + withSkus.id + '/composites/' + composite.id, jsonPatch({ skuIds: ['sku-a', 'sku-b'] }));
  const rejectedText = await rejected.text();
  assert.equal(rejected.status, 400, rejectedText);
  assert.match(rejectedText, /尚未确认商品层|未确认商品层/);

  const zipResponse = await harness.request('/api/projects/' + withSkus.id + '/export.zip');
  assert.equal(zipResponse.status, 200);
  const zip = Buffer.from(await zipResponse.arrayBuffer());
  assert.ok(zip.includes(Buffer.from('composites/' + composite.id + '.jpg')), 'ZIP 应包含合体图');
  assert.ok(zip.includes(Buffer.from('风险说明.txt')), 'ZIP 应包含风险说明');
  assert.ok(zip.includes(Buffer.from('用量记录.json')), 'ZIP 应包含用量记录');

  const removed = await harness.request('/api/projects/' + withSkus.id + '/composites/' + composite.id, { method: 'DELETE' });
  assert.equal(removed.status, 204);
  const afterDelete = await (await harness.request('/api/projects/' + withSkus.id)).json() as Project;
  assert.equal(afterDelete.composites.length, 0);
  await assert.rejects(readFile(compositePath));
});

test('重新确认商品层会把合体图标记为需重新合成，重新合成后恢复', { timeout: 90_000 }, async (t) => {
  const harness = await createHarness(t, {
    config: offlineConfig,
    images: ['#b65b50', '#3c6f8f'],
    assetPlan: { main: 1, detail: 0, skuPerSku: 1 },
  });
  const [first, second] = harness.project.sourceImages;
  assert.ok(first && second);
  const origin = harness.project.skus[0];
  const skuA = { ...toInput(origin), id: 'sku-a', name: '款一', sourceImageIds: [first.id], coverImageId: first.id };
  const skuB = { ...toInput(origin), id: 'sku-b', name: '款二', sourceImageIds: [second.id], coverImageId: second.id };
  const patched = await harness.request('/api/projects/' + harness.project.id, jsonPatch({ skus: [skuA, skuB], heroSkuId: 'sku-a' }));
  const patchedText = await patched.text();
  assert.equal(patched.status, 200, patchedText);
  const withSkus = JSON.parse(patchedText) as Project;
  await confirmLayer(harness.request, withSkus.id, 'sku-a');
  const confirmed = await confirmLayer(harness.request, withSkus.id, 'sku-b');

  const created = await harness.request('/api/projects/' + withSkus.id + '/composites', jsonPost({
    skuIds: ['sku-a', 'sku-b'], layout: 'row', width: 1000, height: 1000, templateId: 'clean',
  }));
  const createdText = await created.text();
  assert.equal(created.status, 200, createdText);
  const library = JSON.parse(createdText) as Project;
  const composite = library.composites[0];
  assert.equal(composite.stale, undefined, '刚生成的合体图不应是过期状态');
  const beforeHash = confirmed.skus.find((sku) => sku.id === 'sku-a')?.productLayerHash;

  // 手工蒙版：左半保留、右半擦除，重新确认会改变不可变商品层哈希。
  const cleared = await sharp({ create: { width: 320, height: 320, channels: 3, background: '#000000' } }).png().toBuffer();
  const kept = await sharp({ create: { width: 160, height: 320, channels: 3, background: '#ffffff' } }).png().toBuffer();
  const mask = await sharp(cleared).composite([{ input: kept, left: 0, top: 0 }]).greyscale().png().toBuffer();
  const saved = await harness.request('/api/projects/' + withSkus.id + '/skus/sku-a/mask', {
    method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: new Uint8Array(mask),
  });
  const savedText = await saved.text();
  assert.equal(saved.status, 200, savedText);
  const reconfirmed = await harness.request('/api/projects/' + withSkus.id + '/skus/sku-a/mask/confirm', { method: 'POST' });
  const reconfirmedText = await reconfirmed.text();
  assert.equal(reconfirmed.status, 200, reconfirmedText);
  const afterMask = JSON.parse(reconfirmedText) as Project;
  const newHash = afterMask.skus.find((sku) => sku.id === 'sku-a')?.productLayerHash;
  assert.ok(newHash && newHash !== beforeHash, '重新确认后商品层哈希应变化');
  assert.equal(afterMask.composites[0].stale, true, '重新确认商品层后合体图应标记需重新合成');

  const rebuilt = await harness.request('/api/projects/' + withSkus.id + '/composites/' + composite.id, jsonPatch({ skuIds: ['sku-a', 'sku-b'] }));
  const rebuiltText = await rebuilt.text();
  assert.equal(rebuilt.status, 200, rebuiltText);
  const refreshed = JSON.parse(rebuiltText) as Project;
  assert.equal(refreshed.composites[0].stale, undefined, '重新合成后应清除过期标记');
  assert.equal(refreshed.composites[0].items.find((item) => item.skuId === 'sku-a')?.productLayerHash, newHash);
  assert.equal(refreshed.assets.length, 3, '合体图不新增或替换上架素材：主图 1 张 + 每款 SKU 图 1 张');
});
