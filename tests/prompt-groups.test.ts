import test from 'node:test';
import assert from 'node:assert/strict';
import { listPromptGroups, updatePromptGroup } from '../server/promptGroups.ts';
import { BadRequestError } from '../server/errors.ts';
import type { Asset, Project } from '../server/types.ts';

function asset(id: string, kind: Asset['kind'], prompt: string, locked = false): Asset {
  return { id, kind, name: id + '.jpg', role: '测试分镜', width: 800, height: 800, url: '', status: 'pending', prompt, provider: 'pending', skuIds: [], locked };
}

function project(assets: Asset[], consistencyMode: Project['consistencyMode'] = 'strict'): Project {
  return { id: 'p', assets, consistencyMode } as Project;
}

test('提示词组按 main/detail/sku 分组并保留素材顺序', () => {
  const groups = listPromptGroups(project([asset('m', 'main', '主图'), asset('d', 'detail', '详情'), asset('s', 'sku', 'SKU')]));
  assert.deepEqual(groups.map((group) => group.id), ['main', 'detail', 'sku']);
  assert.deepEqual(groups.map((group) => group.assets.map((item) => item.assetId)), [['m'], ['d'], ['s']]);
  assert.ok(groups.every((group) => group.assets[0].promptKind === 'background'));
});

test('保存本组提示词只更新同组素材并标记空背景用途', () => {
  const value = project([asset('m', 'main', '旧主图'), asset('d', 'detail', '旧详情')]);
  assert.equal(updatePromptGroup(value, 'main', { m: '新的空背景提示词' }), 1);
  assert.equal(value.assets[0].prompt, '新的空背景提示词');
  assert.equal(value.assets[0].promptKind, 'background');
  assert.equal(value.assets[1].prompt, '旧详情');
});

test('混合项目按单素材有效策略标记提示词用途', () => {
  const strict = asset('strict', 'main', '空背景');
  strict.strategy = 'strict';
  const creative = asset('creative', 'main', '自主创意');
  creative.strategy = 'ai-creative';
  const value = project([strict, creative], 'ai-creative');
  assert.deepEqual(listPromptGroups(value)[0].assets.map((item) => item.promptKind), ['background', 'creative']);
  updatePromptGroup(value, 'main', { strict: '新的空背景提示词' });
  assert.equal(strict.promptKind, 'background');
});

test('锁定素材、跨组素材与超长提示词会被拒绝', () => {
  const value = project([asset('m', 'main', '主图', true), asset('d', 'detail', '详情')]);
  assert.throws(() => updatePromptGroup(value, 'main', { m: '修改' }), BadRequestError);
  assert.throws(() => updatePromptGroup(value, 'main', { d: '跨组' }), BadRequestError);
  assert.throws(() => updatePromptGroup(value, 'detail', { d: '长'.repeat(301) }), BadRequestError);
});
