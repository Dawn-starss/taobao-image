import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { buildProductLayer, validateMaskPng } from '../server/productLayer.ts';

test('蒙版校验拒绝全白与全黑，防止把整张原图锁进商品层', async () => {
  const white = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#ffffff' } }).png().toBuffer();
  const black = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#000000' } }).png().toBuffer();
  await assert.rejects(() => validateMaskPng(white), /全白或全黑/);
  await assert.rejects(() => validateMaskPng(black), /全白或全黑/);
});

test('蒙版校验接受具有明确保留与透明区域的正常蒙版', async () => {
  const mask = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#000000' } })
    .composite([{ input: await sharp({ create: { width: 24, height: 24, channels: 3, background: '#ffffff' } }).png().toBuffer(), left: 20, top: 20 }])
    .png()
    .toBuffer();
  const result = await validateMaskPng(mask);
  assert.equal(result.width, 64);
  assert.equal(result.height, 64);
  assert.ok(result.coverage > 0.1 && result.coverage < 0.2, 'coverage=' + result.coverage);
});

test('错误尺寸蒙版不能进入商品层，避免确认时被静默拉伸', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'listing-mask-size-'));
  try {
    const sourcePath = path.join(dir, 'source.png');
    await writeFile(sourcePath, await sharp({ create: { width: 32, height: 32, channels: 3, background: '#ffffff' } }).png().toBuffer());
    const wrongSize = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#000000' } })
      .composite([{ input: await sharp({ create: { width: 8, height: 8, channels: 3, background: '#ffffff' } }).png().toBuffer(), left: 4, top: 4 }])
      .png()
      .toBuffer();
    await assert.rejects(() => buildProductLayer({ sourcePath, maskPng: wrongSize }), /尺寸与商品原图不一致/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
