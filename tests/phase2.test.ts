import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createApp } from '../server/app.ts';
import type { RuntimeConfig } from '../server/config.ts';
import type { Project, Sku } from '../server/types.ts';

const config: RuntimeConfig = {
  apiKey: 'never-send-this-secret',
  baseUrl: 'http://127.0.0.1:1',
  imageModel: 'unused',
  aiConfigured: false,
  textConfigured: false,
  visionConfigured: false,
  requestTimeoutMs: 100,
};

const brief = {
  category: '发饰', brand: '待确认', style: '简约大气', audience: '日常通勤', extraInfo: '颜色与尺寸待确认，请勿编造。',
};

const toBlob = (buffer: Buffer) => new Blob([new Uint8Array(buffer)], { type: 'image/png' });

async function squareOnWhite(): Promise<Buffer> {
  const product = await sharp({ create: { width: 120, height: 120, channels: 3, background: '#b65b50' } }).png().toBuffer();
  return sharp({ create: { width: 320, height: 320, channels: 3, background: '#ffffff' } })
    .composite([{ input: product, left: 100, top: 100 }]).png().toBuffer();
}

async function startServer(t: test.TestContext) {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'listing-phase2-'));
  const app = createApp({ dataRoot, runtimeConfig: () => config });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.close();
    await rm(dataRoot, { recursive: true, force: true });
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}`;
  return { base, request: (pathname: string, init?: RequestInit) => fetch(`${base}${pathname}`, init) };
}

async function projectWithSkus(request: (p: string, i?: RequestInit) => Promise<Response>, images: Buffer[], plan: { main: number; detail: number; skuPerSku: number }) {
  const form = new FormData();
  for (const [index, image] of images.entries()) form.append('images', toBlob(image), `原图${index + 1}.png`);
  form.append('brief', JSON.stringify(brief));
  form.append('generationMode', 'offline');
  form.append('assetPlan', JSON.stringify(plan));
  const response = await request('/api/projects', { method: 'POST', body: form });
  const text = await response.text();
  assert.equal(response.status, 201, text);
  return JSON.parse(text) as Project;
}

function toInput(sku: Sku) {
  return {
    id: sku.id,
    name: sku.name,
    sourceImageIds: sku.sourceImageIds,
    coverImageId: sku.coverImageId,
    facts: sku.facts,
    unconfirmedFields: sku.unconfirmedFields,
    ...(sku.price !== undefined ? { price: sku.price } : {}),
    ...(sku.stock !== undefined ? { stock: sku.stock } : {}),
    ...(sku.code ? { code: sku.code } : {}),
  };
}

async function waitIdle(request: (p: string, i?: RequestInit) => Promise<Response>, projectId: string): Promise<Project> {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const response = await request(`/api/projects/${projectId}`);
    assert.equal(response.status, 200);
    const project = await response.json() as Project;
    if (project.status !== 'generating') return project;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('生成超时');
}

test('蒙版保存并确认后生成不可变商品层，原图 RGB 逐像素保留', { timeout: 60_000 }, async (t) => {
  const { request } = await startServer(t);
  const project = await projectWithSkus(request, [await squareOnWhite()], { main: 1, detail: 0, skuPerSku: 1 });
  const sku = project.skus[0];

  const auto = await request(`/api/projects/${project.id}/skus/${sku.id}/mask/auto`, { method: 'POST' });
  const autoText = await auto.text();
  assert.equal(auto.status, 200, autoText);
  const autoMask = JSON.parse(autoText) as { dataUrl: string; width: number; height: number; coverage: number; kind: string };
  assert.equal(autoMask.width, 320);
  assert.equal(autoMask.kind, 'white-background');
  assert.ok(autoMask.coverage > 0.08 && autoMask.coverage < 0.4, 'coverage=' + autoMask.coverage);
  assert.match(autoMask.dataUrl, /^data:image\/png;base64,/);
  const png = Buffer.from(autoMask.dataUrl.split(',')[1], 'base64');

  const saved = await request(`/api/projects/${project.id}/skus/${sku.id}/mask`, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: new Uint8Array(png) });
  const savedText = await saved.text();
  assert.equal(saved.status, 200, savedText);
  const draft = JSON.parse(savedText) as Project;
  assert.equal(draft.skus[0].maskStatus, 'needs-review');
  assert.match(draft.skus[0].maskPath ?? '', new RegExp(`/data/projects/${project.id}/masks/`));

  const maskResponse = await request(`/api/projects/${project.id}/skus/${sku.id}/mask.png`);
  assert.equal(maskResponse.status, 200);
  assert.equal(maskResponse.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await maskResponse.arrayBuffer()), png);

  const confirmed = await request(`/api/projects/${project.id}/skus/${sku.id}/mask/confirm`, { method: 'POST' });
  const confirmedText = await confirmed.text();
  assert.equal(confirmed.status, 200, confirmedText);
  const locked = JSON.parse(confirmedText) as Project;
  assert.equal(locked.skus[0].maskStatus, 'confirmed');
  assert.match(locked.skus[0].productLayerPath ?? '', new RegExp(`/data/projects/${project.id}/product-layers/`));
  assert.equal((locked.skus[0].productLayerHash ?? '').length, 64);
  assert.equal((locked.skus[0].sourceHash ?? '').length, 64);

  const layerResponse = await request(`/api/projects/${project.id}/skus/${sku.id}/product-layer.png`);
  assert.equal(layerResponse.status, 200);
  const layerPng = Buffer.from(await layerResponse.arrayBuffer());
  assert.equal(createHash('sha256').update(layerPng).digest('hex'), locked.skus[0].productLayerHash);

  const raw = await sharp(layerPng).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(raw.info.width, 320);
  assert.equal(raw.info.height, 320);
  const center = (160 * 320 + 160) * 4;
  assert.deepEqual([raw.data[center], raw.data[center + 1], raw.data[center + 2], raw.data[center + 3]], [182, 91, 80, 255]);
  const corner = (2 * 320 + 2) * 4;
  assert.ok(raw.data[corner + 3] < 20, '背景应为透明，实际 alpha=' + raw.data[corner + 3]);
});

test('本地重排只重新合成且锁定素材拒绝覆盖，换封面会让蒙版失效', { timeout: 90_000 }, async (t) => {
  const { request } = await startServer(t);
  const blue = await sharp({ create: { width: 320, height: 320, channels: 3, background: '#3c6f8f' } }).png().toBuffer();
  const project = await projectWithSkus(request, [await squareOnWhite(), blue], { main: 1, detail: 0, skuPerSku: 1 });
  const sku = project.skus[0];
  assert.equal(sku.sourceImageIds.length, 2);
  assert.equal(sku.coverImageId, sku.sourceImageIds[0]);

  const generated = await request(`/api/projects/${project.id}/generate`, { method: 'POST' });
  assert.equal(generated.status, 202);
  let current = await waitIdle(request, project.id);
  assert.equal(current.status, 'completed');
  const main = current.assets.find((asset) => asset.kind === 'main')!;
  const skuAsset = current.assets.find((asset) => asset.kind === 'sku')!;
  assert.ok(main.layout?.templateId);
  const before = await (await request(main.url)).arrayBuffer();

  const relayout = await request(`/api/projects/${project.id}/assets/${main.id}/relayout`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ templateId: 'poster', headline: '本地排版测试', subline: '只合成，不请求图像模型', productScale: 1.1, offsetX: 12, offsetY: -8 }),
  });
  const relayoutText = await relayout.text();
  assert.equal(relayout.status, 200, relayoutText);
  current = JSON.parse(relayoutText) as Project;
  const relaid = current.assets.find((asset) => asset.id === main.id)!;
  assert.equal(relaid.provider, 'sharp-local');
  assert.equal(relaid.layout?.templateId, 'poster');
  assert.equal(relaid.layout?.headline, '本地排版测试');
  assert.equal(relaid.layout?.productScale, 1.1);
  assert.equal(relaid.layout?.offsetX, 12);
  const after = await (await request(relaid.url)).arrayBuffer();
  assert.notDeepEqual(Buffer.from(after), Buffer.from(before));

  const lockedResponse = await request(`/api/projects/${project.id}/assets/${main.id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ locked: true }),
  });
  const lockedText = await lockedResponse.text();
  assert.equal(lockedResponse.status, 200, lockedText);
  current = JSON.parse(lockedText) as Project;
  assert.equal(current.assets.find((asset) => asset.id === main.id)!.locked, true);

  const blockedRegenerate = await request(`/api/projects/${project.id}/assets/${main.id}/regenerate`, { method: 'POST' });
  assert.equal(blockedRegenerate.status, 409);
  assert.match((await blockedRegenerate.json() as { error: string }).error, /锁定/);
  const blockedRelayout = await request(`/api/projects/${project.id}/assets/${main.id}/relayout`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ templateId: 'clean' }),
  });
  assert.equal(blockedRelayout.status, 409);

  const regeneratedAll = await request(`/api/projects/${project.id}/generate`, { method: 'POST' });
  assert.equal(regeneratedAll.status, 202);
  current = await waitIdle(request, project.id);
  assert.equal(current.status, 'completed');
  const kept = current.assets.find((asset) => asset.id === main.id)!;
  assert.equal(kept.provider, 'sharp-local');
  assert.equal(kept.status, 'completed');
  assert.ok(current.assets.find((asset) => asset.id === skuAsset.id)!.status === 'completed');

  const unlocked = await request(`/api/projects/${project.id}/assets/${main.id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ locked: false }),
  });
  assert.equal(unlocked.status, 200);

  const maskAuto = await request(`/api/projects/${project.id}/skus/${sku.id}/mask/auto`, { method: 'POST' });
  const mask = JSON.parse(await maskAuto.text()) as { dataUrl: string };
  const maskPng = Buffer.from(mask.dataUrl.split(',')[1], 'base64');
  await request(`/api/projects/${project.id}/skus/${sku.id}/mask`, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: new Uint8Array(maskPng) });
  const confirmed = await request(`/api/projects/${project.id}/skus/${sku.id}/mask/confirm`, { method: 'POST' });
  assert.equal(confirmed.status, 200);
  assert.equal(((await confirmed.json()) as Project).skus[0].maskStatus, 'confirmed');

  const switched = await request(`/api/projects/${project.id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ skus: [{ ...toInput(sku), coverImageId: sku.sourceImageIds[1] }] }),
  });
  const switchedText = await switched.text();
  assert.equal(switched.status, 200, switchedText);
  const invalidated = JSON.parse(switchedText) as Project;
  assert.equal(invalidated.skus[0].maskStatus, 'pending');
  assert.equal(invalidated.skus[0].maskPath, undefined);
  assert.equal(invalidated.skus[0].productLayerPath, undefined);
  const staleLayer = await request(`/api/projects/${project.id}/skus/${sku.id}/product-layer.png`);
  assert.equal(staleLayer.status, 404);
});

test('三个 SKU 可离线生成主图、详情与各自 SKU 图', { timeout: 90_000 }, async (t) => {
  const { request } = await startServer(t);
  const colors = ['#b65b50', '#3c6f8f', '#4f7d3a'];
  const sources = await Promise.all(colors.map((background) => sharp({ create: { width: 320, height: 320, channels: 3, background } }).png().toBuffer()));
  const project = await projectWithSkus(request, sources, { main: 1, detail: 1, skuPerSku: 1 });
  const template = toInput(project.skus[0]);
  const skus = project.sourceImages.map((image, index) => ({
    ...template,
    id: 'sku-' + (index + 1),
    name: '款' + (index + 1),
    sourceImageIds: [image.id],
    coverImageId: image.id,
  }));
  const patched = await request(`/api/projects/${project.id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ skus, heroSkuId: 'sku-1' }),
  });
  const patchedText = await patched.text();
  assert.equal(patched.status, 200, patchedText);
  const structured = JSON.parse(patchedText) as Project;
  assert.equal(structured.skus.length, 3);

  const generated = await request(`/api/projects/${project.id}/generate`, { method: 'POST' });
  assert.equal(generated.status, 202);
  const current = await waitIdle(request, project.id);
  assert.equal(current.status, 'completed');
  assert.equal(current.assets.length, 5);
  const skuAssets = current.assets.filter((asset) => asset.kind === 'sku');
  assert.equal(skuAssets.length, 3);
  assert.deepEqual(skuAssets.map((asset) => asset.skuIds.length), [1, 1, 1]);
  assert.equal(new Set(skuAssets.map((asset) => asset.skuIds[0])).size, 3);

  for (const [index, asset] of skuAssets.entries()) {
    const buffer = Buffer.from(await (await request(asset.url)).arrayBuffer());
    const raw = await sharp(buffer).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const center = ((Math.floor(raw.info.height / 2) * raw.info.width) + Math.floor(raw.info.width / 2)) * 3;
    const [red, green, blue] = [raw.data[center], raw.data[center + 1], raw.data[center + 2]];
    if (index === 0) assert.ok(red > green && red > blue, '款1 应为红色主色，实际 ' + [red, green, blue]);
    if (index === 1) assert.ok(blue > red && blue > green, '款2 应为蓝色主色，实际 ' + [red, green, blue]);
    if (index === 2) assert.ok(green > red && green > blue, '款3 应为绿色主色，实际 ' + [red, green, blue]);
  }
});
