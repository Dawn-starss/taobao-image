import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { renderOfflineAsset } from '../server/image.ts';
import type { Asset, Brief } from '../server/types.ts';

const brief: Brief = { category: '帆布包', brand: '简物', style: '自然简约', audience: '日常通勤', extraInfo: '' };

function asset(role: string, kind: 'main' | 'detail'): Asset {
  return {
    id: 'asset', kind, name: role, role,
    width: kind === 'main' ? 800 : 750,
    height: kind === 'main' ? 800 : 1000,
    url: '', status: 'pending', prompt: '', provider: 'pending', skuIds: ['sku-test'],
  };
}

test('离线合成使用源图并输出指定尺寸的真实 JPG', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'listing-image-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const source = path.join(directory, 'source.png');
  await sharp({ create: { width: 300, height: 240, channels: 3, background: '#b65343' } }).png().toFile(source);

  for (const current of [asset('白底主图', 'main'), asset('首屏海报', 'detail')]) {
    const output = path.join(directory, `${current.role}.jpg`);
    const result = await renderOfflineAsset({ productPath: source, outputPath: output, asset: current, brief, headline: current.role, subline: '示例副标题' });
    assert.ok(['clean', 'editorial', 'poster'].includes(result.layout.templateId));
    const bytes = await readFile(output);
    assert.equal(bytes[0], 0xff);
    assert.equal(bytes[1], 0xd8);
    const metadata = await sharp(bytes).metadata();
    assert.equal(metadata.format, 'jpeg');
    assert.equal(metadata.width, current.width);
    assert.equal(metadata.height, current.height);
    assert.ok(bytes.length > 10_000);
  }
});
