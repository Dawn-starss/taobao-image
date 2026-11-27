import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { analyzeProductPixels, analyzeProjectPixels } from '../server/analysis.ts';
import type { Project, UploadedImage } from '../server/types.ts';

function source(name = 'product.png'): UploadedImage {
  return { id: 'source-' + name, name, url: '/data/projects/project/source/' + name, size: 0, mimeType: 'image/png' };
}

interface Rectangle {
  left: number;
  top: number;
  width: number;
  height: number;
  color: string;
}

async function drawPng(directory: string, name: string, width: number, height: number, background: sharp.Color,
  rectangles: Rectangle[]): Promise<string> {
  const layers = await Promise.all(rectangles.map(async (rectangle) => ({
    input: await sharp({
      create: { width: rectangle.width, height: rectangle.height, channels: 4, background: rectangle.color },
    }).png().toBuffer(),
    left: rectangle.left,
    top: rectangle.top,
  })));
  const filename = path.join(directory, name);
  await sharp({ create: { width, height, channels: 4, background } }).composite(layers).png().toFile(filename);
  return filename;
}

function withoutTime(analysis: Awaited<ReturnType<typeof analyzeProductPixels>>) {
  const { analyzedAt: _analyzedAt, ...stable } = analysis;
  return stable;
}

test('白底红蓝商品：排除背景得到主色、背景与准确占比', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'pixel-analysis-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = await drawPng(directory, 'white.png', 200, 160, '#ffffff', [
    { left: 40, top: 40, width: 60, height: 80, color: '#e01020' },
    { left: 110, top: 50, width: 50, height: 60, color: '#1030e0' },
  ]);

  const result = await analyzeProductPixels(source(), filename);
  assert.equal(result.sourceImageId, 'source-product.png');
  assert.equal(result.sourceHash.length, 64);
  assert.equal(result.width, 200);
  assert.equal(result.height, 160);
  assert.equal(result.background.type, 'white');
  assert.equal(result.background.hex, '#ffffff');
  assert.ok(result.background.ratio > 0.74 && result.background.ratio < 0.77);
  assert.ok(Math.abs(result.occupancy - 7800 / 32000) < 0.0002);
  assert.deepEqual(result.dominantColors, ['#e01020', '#1030e0']);
  assert.ok(result.saturation > 0.7);
  assert.ok(result.brightness > 0 && result.brightness < 1);
  assert.ok(result.contrast > 0.005);
  assert.ok(result.note.includes('无网络'));
});

test('透明背景：按 Alpha 得到透明比例和商品占比', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'pixel-analysis-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = await drawPng(directory, 'transparent.png', 160, 120, { r: 0, g: 0, b: 0, alpha: 0 }, [
    { left: 50, top: 30, width: 60, height: 60, color: '#00a040' },
  ]);

  const result = await analyzeProductPixels(source('transparent.png'), filename);
  assert.equal(result.background.type, 'transparent');
  assert.equal(result.background.hex, '#000000');
  assert.ok(Math.abs(result.occupancy - 3600 / 19200) < 0.0002);
  assert.ok(Math.abs(result.background.ratio - (1 - 3600 / 19200)) < 0.0002);
  assert.deepEqual(result.dominantColors, ['#00a040']);
});

test('暗背景：识别暗色背景并保留商品主色', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'pixel-analysis-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = await drawPng(directory, 'dark.png', 180, 140, '#101820', [
    { left: 55, top: 45, width: 70, height: 50, color: '#f0b010' },
  ]);

  const result = await analyzeProductPixels(source('dark.png'), filename);
  assert.equal(result.background.type, 'dark');
  assert.equal(result.background.hex, '#101820');
  assert.ok(result.background.ratio > 0.85);
  assert.ok(Math.abs(result.occupancy - 3500 / 25200) < 0.0002);
  assert.deepEqual(result.dominantColors, ['#f0b010']);
});

test('重复分析稳定，禁用 fetch 仍完全离线，项目辅助函数不修改项目', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'pixel-analysis-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = await drawPng(directory, 'stable.png', 100, 80, '#ffffff', [
    { left: 25, top: 20, width: 50, height: 40, color: '#e01020' },
  ]);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (() => { throw new Error('network must not be used'); }) as typeof fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  const first = await analyzeProductPixels(source('stable.png'), filename);
  const second = await analyzeProductPixels(source('stable.png'), filename);
  assert.deepEqual(withoutTime(first), withoutTime(second));

  const dataRoot = path.join(directory, 'data');
  const projectSource = { ...source('stable.png'), url: '/data/projects/project/source/stable.png' };
  const project = { id: 'project', sourceImages: [projectSource] } as Project;
  const projectSourceDirectory = path.join(dataRoot, 'projects', project.id, 'source');
  await mkdir(projectSourceDirectory, { recursive: true });
  await copyFile(filename, path.join(projectSourceDirectory, 'stable.png'));
  const before = JSON.stringify(project);
  const result = await analyzeProjectPixels(project, dataRoot);
  assert.equal(JSON.stringify(project), before);
  assert.deepEqual(withoutTime(result[projectSource.id]), withoutTime(first));
});
