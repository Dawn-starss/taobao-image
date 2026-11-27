import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { autoMask } from '../server/productLayer.ts';

async function fixtureDirectory(t: test.TestContext): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'listing-auto-mask-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

async function maskPixels(mask: Buffer): Promise<{ data: Buffer; width: number; height: number }> {
  const { data, info } = await sharp(mask).greyscale().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

function alphaAt(mask: { data: Buffer; width: number }, x: number, y: number): number {
  return mask.data[y * mask.width + x];
}

test('autoMask 用边界背景估计去除彩色背景并保留前景', async (t) => {
  const directory = await fixtureDirectory(t);
  const sourcePath = path.join(directory, 'color-background.png');
  const product = await sharp({ create: { width: 60, height: 50, channels: 3, background: '#d94f3d' } }).png().toBuffer();
  await sharp({ create: { width: 160, height: 120, channels: 3, background: '#24557a' } })
    .composite([{ input: product, left: 50, top: 35 }])
    .png()
    .toFile(sourcePath);

  const result = await autoMask(sourcePath);
  assert.equal(result.kind, 'auto-edge');
  assert.equal(result.width, 160);
  assert.equal(result.height, 120);
  assert.ok(result.coverage > 0.1 && result.coverage < 0.25, 'coverage=' + result.coverage);

  const mask = await maskPixels(result.png);
  assert.ok(alphaAt(mask, 5, 5) < 10, '背景应为透明');
  assert.ok(alphaAt(mask, 80, 60) > 240, '前景应保留');
  assert.ok(mask.data.some((value) => value > 10 && value < 245), '边缘应存在羽化过渡');
});

test('autoMask 保留最大连通域、去除孤立噪点并填充内部孔洞', async (t) => {
  const directory = await fixtureDirectory(t);
  const sourcePath = path.join(directory, 'components.png');
  const background = '#203040';
  const hole = await sharp({ create: { width: 14, height: 14, channels: 3, background } }).png().toBuffer();
  const product = await sharp({ create: { width: 70, height: 70, channels: 3, background: '#e0b34f' } })
    .composite([{ input: hole, left: 28, top: 28 }])
    .png()
    .toBuffer();
  const noise = await sharp({ create: { width: 5, height: 5, channels: 3, background: '#e0b34f' } }).png().toBuffer();
  await sharp({ create: { width: 140, height: 140, channels: 3, background } })
    .composite([
      { input: product, left: 35, top: 35 },
      { input: noise, left: 5, top: 5 },
    ])
    .png()
    .toFile(sourcePath);

  const result = await autoMask(sourcePath);
  assert.equal(result.kind, 'auto-edge');
  const mask = await maskPixels(result.png);
  assert.ok(alphaAt(mask, 45, 45) > 240, '最大前景域应保留');
  assert.ok(alphaAt(mask, 70, 70) > 240, '内部孔洞应被填充');
  assert.ok(alphaAt(mask, 7, 7) < 10, '孤立噪点应被移除');
  assert.ok(alphaAt(mask, 2, 2) < 10, '背景应为透明');
});

test('autoMask 对透明图优先复用 Alpha 且不模糊原透明度', async (t) => {
  const directory = await fixtureDirectory(t);
  const sourcePath = path.join(directory, 'transparent.png');
  const width = 90;
  const height = 90;
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 30; y < 60; y += 1) {
    for (let x = 30; x < 60; x += 1) {
      const offset = (y * width + x) * 4;
      rgba[offset] = 210;
      rgba[offset + 1] = 80;
      rgba[offset + 2] = 60;
      rgba[offset + 3] = 255;
    }
  }
  const semiTransparentOffset = (10 * width + 10) * 4;
  rgba[semiTransparentOffset] = 20;
  rgba[semiTransparentOffset + 1] = 40;
  rgba[semiTransparentOffset + 2] = 60;
  rgba[semiTransparentOffset + 3] = 128;
  await sharp(rgba, { raw: { width, height, channels: 4 } }).png().toFile(sourcePath);

  const result = await autoMask(sourcePath);
  assert.equal(result.kind, 'alpha');
  const mask = await maskPixels(result.png);
  assert.equal(alphaAt(mask, 2, 2), 0);
  assert.equal(alphaAt(mask, 45, 45), 255);
  assert.equal(alphaAt(mask, 10, 10), 128);
});

test('autoMask 保持白底兼容标记并正确去除白底', async (t) => {
  const directory = await fixtureDirectory(t);
  const sourcePath = path.join(directory, 'white-background.png');
  const product = await sharp({ create: { width: 48, height: 48, channels: 3, background: '#b65b50' } }).png().toBuffer();
  await sharp({ create: { width: 120, height: 120, channels: 3, background: '#ffffff' } })
    .composite([{ input: product, left: 36, top: 36 }])
    .png()
    .toFile(sourcePath);

  const result = await autoMask(sourcePath);
  assert.equal(result.kind, 'white-background');
  const mask = await maskPixels(result.png);
  assert.ok(alphaAt(mask, 2, 2) < 10);
  assert.ok(alphaAt(mask, 60, 60) > 240);
});
