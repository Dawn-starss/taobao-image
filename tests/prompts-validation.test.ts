import test from 'node:test';
import assert from 'node:assert/strict';
import { ASSET_DEFINITIONS, buildAssetPrompt } from '../server/prompts.ts';
import { briefSchema, listingCopySchema, patchProjectSchema } from '../server/schemas.ts';
import { generateSafeCopy } from '../server/copy.ts';
import type { Brief } from '../server/types.ts';

const brief: Brief = { category: '耳饰', brand: '木棉', style: '极简', audience: '通勤', extraInfo: '手工制作' };

test('15 个标准素材定义尺寸和角色完整，提示词包含图生图约束', () => {
  assert.equal(ASSET_DEFINITIONS.length, 15);
  assert.equal(ASSET_DEFINITIONS.filter((item) => item.kind === 'main').length, 5);
  assert.equal(ASSET_DEFINITIONS.filter((item) => item.kind === 'detail').length, 10);
  const main = buildAssetPrompt('main', '白底主图', brief);
  assert.match(main, /800x800/);
  assert.match(main, /白底主图/);
  assert.match(main, /耳饰/);
  assert.match(main, /真实外形、配色、材质、结构与主要特征/);
  assert.match(main, /商品本身保持不变/);
  assert.match(main, /不出现任何文字、水印/);
  const detail = buildAssetPrompt('detail', '规格说明', brief, '增加留白');
  assert.match(detail, /750x1000/);
  assert.match(detail, /规格说明/);
  assert.match(detail, /增加留白/);
  assert.match(detail, /不将未验证的描述当作事实/);
  assert.match(detail, /不添加无法验证的材质、功效或认证标志/);
});

test('Brief 与 PATCH 项目输入严格校验', () => {
  assert.ok(briefSchema.safeParse(brief).success);
  assert.ok(briefSchema.safeParse({ ...brief, category: '' }).success);
  assert.ok(!briefSchema.safeParse({ ...brief, category: '长'.repeat(41) }).success);
  assert.ok(!patchProjectSchema.safeParse({}).success);
  assert.ok(patchProjectSchema.safeParse({ name: '新项目' }).success);
  assert.ok(!patchProjectSchema.safeParse({ name: '' }).success);
  assert.ok(!patchProjectSchema.safeParse({ unknown: true }).success);
});

test('PATCH 文案拒绝超长标题并接受安全文案', () => {
  const copy = generateSafeCopy(brief);
  assert.ok(patchProjectSchema.safeParse({ copy }).success);
  assert.ok(!listingCopySchema.safeParse({ ...copy, titles: ['长'.repeat(31)] }).success);
  assert.ok(!listingCopySchema.safeParse({ ...copy, selectedTitle: '' }).success);
});
