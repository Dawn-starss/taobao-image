import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import sharp from 'sharp';
import { createApp } from '../server/app.ts';
import { PROJECT_SCHEMA_VERSION } from '../server/project.ts';
import type { RuntimeConfig } from '../server/config.ts';
import type { Project } from '../server/types.ts';
import { safeMaskPng } from './prepare-helper.ts';

const config: RuntimeConfig = {
  apiKey: 'never-send-this-secret',
  baseUrl: 'http://127.0.0.1:1',
  imageModel: 'unused',
  aiConfigured: false,
  textConfigured: false,
  visionConfigured: false,
  imageBudget: 60,
  requestTimeoutMs: 100,
};

const brief = {
  category: '发夹', brand: '小山', style: '法式简约', audience: '日常通勤', extraInfo: '未经确认的抗敏材质',
};

async function prepareAndConfirm(request: (pathname: string, init?: RequestInit) => Promise<Response>, projectId: string): Promise<void> {
  const prepared = await request(`/api/projects/${projectId}/prepare`, { method: 'POST' });
  const preparedText = await prepared.text();
  assert.equal(prepared.status, 200, preparedText);
  const result = JSON.parse(preparedText) as { masks: Array<{ skuId: string; status: string }> };
  for (const mask of result.masks) {
    if (mask.status === 'confirmed') continue;
    const auto = await request(`/api/projects/${projectId}/skus/${mask.skuId}/mask/auto`, { method: 'POST' });
    const autoText = await auto.text();
    assert.equal(auto.status, 200, autoText);
    const payload = JSON.parse(autoText) as { width: number; height: number };
    const png = await safeMaskPng(payload.width, payload.height);
    const saved = await request(`/api/projects/${projectId}/skus/${mask.skuId}/mask`, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: new Uint8Array(png) });
    assert.equal(saved.status, 200, await saved.text());
    const confirmed = await request(`/api/projects/${projectId}/skus/${mask.skuId}/mask/confirm`, { method: 'POST' });
    assert.equal(confirmed.status, 200, await confirmed.text());
  }
}

test('项目 API 可离线生成 16 张 JPG、导出 ZIP 并安全删除', { timeout: 60_000 }, async (t) => {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'listing-api-'));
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
  const request = (pathname: string, init?: RequestInit) => fetch(`${base}${pathname}`, init);

  const healthResponse = await request('/api/health');
  assert.equal(healthResponse.status, 200);
  const healthText = await healthResponse.text();
  assert.doesNotMatch(healthText, /never-send-this-secret|apiKey/);
  assert.deepEqual(JSON.parse(healthText), { ok: true, aiConfigured: false, textConfigured: false, visionConfigured: false, imageBudget: 60, mode: 'offline' });

  const source = await sharp({ create: { width: 360, height: 280, channels: 3, background: '#b65b50' } }).png().toBuffer();
  const form = new FormData();
  form.append('images', new Blob([new Uint8Array(source).buffer], { type: 'image/png' }), '商品.png');
  form.append('brief', JSON.stringify(brief));
  form.append('generationMode', 'offline');
  const createdResponse = await request('/api/projects', { method: 'POST', body: form });
  const createdText = await createdResponse.text();
  assert.equal(createdResponse.status, 201, createdText);
  let project = JSON.parse(createdText) as Project;
  assert.equal(project.status, 'draft');
  assert.equal(project.schemaVersion, PROJECT_SCHEMA_VERSION);
  assert.equal(project.skus.length, 1);
  assert.equal(project.assets.length, 16);
  assert.equal(project.assets.filter((item) => item.kind === 'main').length, 5);
  assert.equal(project.assets.filter((item) => item.kind === 'detail').length, 10);
  assert.equal(project.assets.filter((item) => item.kind === 'sku').length, 1);
  assert.ok(project.assets.every((item) => item.skuIds[0] === project.skus[0].id));
  assert.ok(project.assets.every((item) => item.status === 'pending'));
  assert.match(project.sourceImages[0].url, /^\/data\/projects\//);

  const invalidPatch = await request(`/api/projects/${project.id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '' }),
  });
  assert.equal(invalidPatch.status, 400);
  assert.equal(typeof (await invalidPatch.json()).error, 'string');

  await prepareAndConfirm(request, project.id);
  const generatedResponse = await request(`/api/projects/${project.id}/generate`, { method: 'POST' });
  assert.equal(generatedResponse.status, 202);
  assert.equal((await generatedResponse.json()).status, 'generating');
  const duplicate = await request(`/api/projects/${project.id}/generate`, { method: 'POST' });
  assert.equal(duplicate.status, 409);

  for (let attempt = 0; attempt < 400; attempt += 1) {
    const response = await request(`/api/projects/${project.id}`);
    project = await response.json() as Project;
    if (project.status === 'completed' || project.status === 'failed') break;
    await delay(75);
  }
  assert.equal(project.status, 'completed', project.error);
  assert.equal(project.progress, 100);
  assert.ok(project.copy);
  assert.doesNotMatch(JSON.stringify(project.copy), /未经确认的抗敏材质/);
  assert.ok(project.assets.every((item) => item.status === 'completed' && item.provider === 'sharp-offline'));

  for (const asset of project.assets) {
    const imageResponse = await request(asset.url);
    assert.equal(imageResponse.status, 200);
    assert.match(imageResponse.headers.get('content-type') ?? '', /image\/jpeg/);
    const bytes = Buffer.from(await imageResponse.arrayBuffer());
    assert.equal(bytes[0], 0xff);
    assert.equal(bytes[1], 0xd8);
    const metadata = await sharp(bytes).metadata();
    assert.equal(metadata.format, 'jpeg');
    assert.equal(metadata.width, asset.width);
    assert.equal(metadata.height, asset.height);
  }

  const targetId = project.assets[0].id;
  const regenerate = await request(`/api/projects/${project.id}/assets/${targetId}/regenerate`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: '保留更多边缘留白' }),
  });
  assert.equal(regenerate.status, 202);
  assert.match((await regenerate.json()).assets[0].prompt, /保留更多边缘留白/);
  for (let attempt = 0; attempt < 100; attempt += 1) {
    project = await (await request(`/api/projects/${project.id}`)).json() as Project;
    if (project.assets[0].status === 'completed') break;
    await delay(50);
  }
  assert.equal(project.assets[0].status, 'completed');

  const copyResponse = await request(`/api/projects/${project.id}/copy/regenerate`, { method: 'POST' });
  assert.equal(copyResponse.status, 200);
  assert.equal((await copyResponse.json()).copy.titles.length, 5);

  const zipResponse = await request(`/api/projects/${project.id}/export.zip`);
  assert.equal(zipResponse.status, 200);
  assert.match(zipResponse.headers.get('content-type') ?? '', /application\/zip/);
  const zip = Buffer.from(await zipResponse.arrayBuffer());
  assert.equal(zip.subarray(0, 2).toString(), 'PK');
  assert.ok(zip.includes(Buffer.from('listing.json')));
  assert.ok(zip.includes(Buffer.from('README.txt')));
  assert.ok(zip.includes(Buffer.from('上架文案.txt')));

  const removed = await request(`/api/projects/${project.id}`, { method: 'DELETE' });
  assert.equal(removed.status, 204);
  assert.equal((await request(`/api/projects/${project.id}`)).status, 404);

  const aiForm = new FormData();
  aiForm.append('images', new Blob([new Uint8Array(source).buffer], { type: 'image/png' }), 'source.png');
  aiForm.append('brief', JSON.stringify(brief));
  aiForm.append('generationMode', 'ai');
  aiForm.append('assetPlan', JSON.stringify({ main: 1, detail: 0, skuPerSku: 0 }));
  const aiProject = await (await request('/api/projects', { method: 'POST', body: aiForm })).json() as Project;
  await prepareAndConfirm(request, aiProject.id);
  const aiGenerate = await request(`/api/projects/${aiProject.id}/generate`, { method: 'POST' });
  // 严格一致（默认）优先：即使生成方式选了 AI，没有图像模型也不会静默调用，而是本地合成。
  assert.equal(aiGenerate.status, 202);
  let aiFinal = aiProject;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    aiFinal = await (await request(`/api/projects/${aiProject.id}`)).json() as Project;
    if (aiFinal.status === 'completed' || aiFinal.status === 'failed') break;
    await delay(75);
  }
  assert.equal(aiFinal.status, 'completed', aiFinal.error);
  assert.ok(aiFinal.assets.every((asset) => asset.provider === 'sharp-offline' && !asset.aiCreative));
});

test('双 SKU 项目离线生成时主推图与各 SKU 图使用正确的独立来源图', { timeout: 60_000 }, async (t) => {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'listing-sku-api-'));
  const app = createApp({ dataRoot, runtimeConfig: () => config });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { server.close(); await rm(dataRoot, { recursive: true, force: true }); });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}`;
  const request = (pathname: string, init?: RequestInit) => fetch(`${base}${pathname}`, init);
  const red = await sharp({ create: { width: 360, height: 280, channels: 3, background: '#d02020' } }).png().toBuffer();
  const blue = await sharp({ create: { width: 360, height: 280, channels: 3, background: '#2040d0' } }).png().toBuffer();
  const form = new FormData();
  form.append('images', new Blob([new Uint8Array(red).buffer], { type: 'image/png' }), 'red.png');
  form.append('images', new Blob([new Uint8Array(blue).buffer], { type: 'image/png' }), 'blue.png');
  form.append('brief', JSON.stringify(brief));
  form.append('generationMode', 'offline');
  form.append('assetPlan', JSON.stringify({ main: 1, detail: 0, skuPerSku: 1 }));
  const createdResponse = await request('/api/projects', { method: 'POST', body: form });
  const createdText = await createdResponse.text();
  assert.equal(createdResponse.status, 201, createdText);
  let project = JSON.parse(createdText) as Project;
  assert.equal(project.assets.length, 2);
  const skuA = project.skus[0];
  const patch = await request(`/api/projects/${project.id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      heroSkuId: 'sku-b',
      skus: [
        { id: skuA.id, name: '红色款', sourceImageIds: [project.sourceImages[0].id], coverImageId: project.sourceImages[0].id,
          facts: skuA.facts, unconfirmedFields: skuA.unconfirmedFields },
        { id: 'sku-b', name: '蓝色款', sourceImageIds: [project.sourceImages[1].id], coverImageId: project.sourceImages[1].id,
          facts: { color: '蓝色', material: '', size: '', notes: '' }, unconfirmedFields: ['材质', '尺寸'] },
      ],
    }),
  });
  const patchText = await patch.text();
  assert.equal(patch.status, 200, patchText);
  project = JSON.parse(patchText) as Project;
  assert.equal(project.assets.length, 3);
  assert.equal(project.heroSkuId, 'sku-b');
  assert.equal(project.assets.find((asset) => asset.kind === 'main')?.skuIds[0], 'sku-b');
  assert.ok(project.assets.every((asset) => asset.skuIds.length === 1));
  await prepareAndConfirm(request, project.id);
  assert.equal((await request(`/api/projects/${project.id}/generate`, { method: 'POST' })).status, 202);
  for (let attempt = 0; attempt < 200; attempt += 1) {
    project = await (await request(`/api/projects/${project.id}`)).json() as Project;
    if (project.status === 'completed' || project.status === 'failed') break;
    await delay(50);
  }
  assert.equal(project.status, 'completed', project.error);
  const center = async (asset: Project['assets'][number]) => {
    const response = await request(asset.url);
    assert.equal(response.status, 200);
    const { data, info } = await sharp(Buffer.from(await response.arrayBuffer())).raw().toBuffer({ resolveWithObject: true });
    const offset = (300 * info.width + 400) * info.channels;
    return { r: data[offset], g: data[offset + 1], b: data[offset + 2] };
  };
  const mainColor = await center(project.assets.find((asset) => asset.kind === 'main')!);
  const redColor = await center(project.assets.find((asset) => asset.kind === 'sku' && asset.skuIds[0] === skuA.id)!);
  const blueColor = await center(project.assets.find((asset) => asset.kind === 'sku' && asset.skuIds[0] === 'sku-b')!);
  assert.ok(mainColor.b > mainColor.r + 60, JSON.stringify(mainColor));
  assert.ok(redColor.r > redColor.b + 60, JSON.stringify(redColor));
  assert.ok(blueColor.b > blueColor.r + 60, JSON.stringify(blueColor));
});
