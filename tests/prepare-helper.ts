import assert from 'node:assert/strict';
import sharp from 'sharp';
import type { Project } from '../server/types.ts';

type Request = (pathname: string, init?: RequestInit) => Promise<Response>;

export async function safeMaskPng(width: number, height: number): Promise<Buffer> {
  const keepWidth = Math.max(1, Math.floor(width / 2));
  const keepHeight = Math.max(1, Math.floor(height / 2));
  return sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } } })
    .composite([{ input: await sharp({ create: { width: keepWidth, height: keepHeight, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } }).png().toBuffer(), left: Math.floor((width - keepWidth) / 2), top: Math.floor((height - keepHeight) / 2) }])
    .png()
    .toBuffer();
}

export async function prepareAndConfirm(request: Request, projectId: string): Promise<void> {
  const prepared = await request(`/api/projects/${projectId}/prepare`, { method: 'POST' });
  const preparedText = await prepared.text();
  assert.equal(prepared.status, 200, preparedText);
  const result = JSON.parse(preparedText) as { project: Project; masks: Array<{ skuId: string; status: string }> };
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
