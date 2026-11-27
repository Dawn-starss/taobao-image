import test from 'node:test';
import assert from 'node:assert/strict';
import { generateSafeCopy } from '../server/copy.ts';
import { listingCopySchema, MAX_TITLE_LENGTH } from '../server/schemas.ts';
import type { Brief } from '../server/types.ts';

const brief: Brief = {
  category: '发夹',
  brand: '小山',
  style: '法式简约',
  audience: '日常通勤人群',
  extraInfo: '纯棉、抗敏、治疗颈椎、国家级认证、销量第一',
};

test('安全离线文案不重复未经验证的材质、功效与认证声明', () => {
  const copy = generateSafeCopy(brief);
  const serialized = JSON.stringify(copy);
  assert.doesNotMatch(serialized, /纯棉|抗敏|治疗|国家级|销量第一/);
  assert.match(serialized, /以实物为准|实际商品|平台规则/);
  assert.equal(copy.titles.length, 5);
  assert.equal(copy.selectedTitle, copy.titles[0]);
  assert.equal(copy.sellingPoints.length, 4);
  assert.equal(copy.detailSections.length, 4);
  assert.ok(listingCopySchema.safeParse(copy).success);
});

test('所有标题按 Unicode 字符截断且不超过 30 字', () => {
  const longBrief: Brief = {
    category: '超长类目名称'.repeat(12) + '😀',
    brand: '品牌'.repeat(30),
    style: '复古风格'.repeat(20),
    audience: '通勤人群'.repeat(20),
    extraInfo: '',
  };
  const copy = generateSafeCopy(longBrief);
  for (const title of [...copy.titles, copy.selectedTitle]) {
    assert.ok(Array.from(title).length <= MAX_TITLE_LENGTH, title);
    assert.ok(title.length > 0);
  }
  assert.ok(listingCopySchema.safeParse(copy).success);
});
