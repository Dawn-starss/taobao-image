import test from 'node:test';
import assert from 'node:assert/strict';
import type { RuntimeConfig } from '../server/config.ts';
import {
  buildLocalPlan,
  detectRecentCreativeDuplicate,
  planProject,
  recentCreativePlans,
} from '../server/creative.ts';
import type { Asset, CreativePlan, Project, Sku } from '../server/types.ts';

const config: RuntimeConfig = {
  baseUrl: 'http://127.0.0.1:1', imageModel: 'unused',
  aiConfigured: false, textConfigured: false, visionConfigured: false,
  imageBudget: 60, requestTimeoutMs: 100,
};

function sku(): Sku {
  return {
    id: 'sku-1', name: '雾蓝帆布包', sourceImageIds: ['source-1', 'source-2'], coverImageId: 'source-1',
    facts: { color: '雾蓝', material: '帆布', size: '中号', notes: '' },
    unconfirmedFields: [], order: 0, maskStatus: 'pending',
  };
}

function asset(id: string, role: string, kind: Asset['kind'] = 'main'): Asset {
  return {
    id, kind, name: role, role,
    width: kind === 'main' ? 800 : 750, height: kind === 'main' ? 800 : 1000,
    url: '', status: 'pending', prompt: '', provider: 'pending', skuIds: ['sku-1'],
  };
}

function project(overrides: Partial<Project> = {}): Project {
  return {
    schemaVersion: 1, id: 'project-1', name: '测试商品',
    createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString(), status: 'draft',
    sourceImages: [
      { id: 'source-1', name: '1.png', url: '/data/source/1.png', size: 0, mimeType: 'image/png' },
      { id: 'source-2', name: '2.png', url: '/data/source/2.png', size: 0, mimeType: 'image/png' },
    ],
    skus: [sku()], heroSkuId: 'sku-1', assetPlan: { main: 3, detail: 2, skuPerSku: 1 },
    automationMode: 'guided', consistencyMode: 'strict', lockedFields: [],
    brief: { category: '帆布包', brand: '简物', style: '自然简约', audience: '日常通勤', extraInfo: '', request: '清新自然' },
    copy: null,
    assets: [
      asset('asset-white', '白底主图'),
      asset('asset-scene', '场景主图'),
      asset('asset-selling', '卖点主图'),
      asset('asset-detail-cover', '首屏海报', 'detail'),
      asset('asset-detail-scene', '场景搭配', 'detail'),
      asset('asset-sku', '款式展示', 'sku'),
    ],
    composites: [], generationMode: 'offline', progress: 0,
    ...overrides,
  };
}

function stablePlan(plan: CreativePlan) {
  return {
    seed: plan.seed,
    designDna: plan.designDna,
    storyboard: plan.storyboard,
    copy: plan.copy,
    warnings: plan.warnings,
  };
}

test('无近期方案时保持本地规则规划且结果确定', () => {
  const first = buildLocalPlan(project(), config);
  const second = buildLocalPlan(project(), config);

  assert.equal(first.source, 'local');
  assert.equal(first.seed.length, 16);
  assert.equal(first.storyboard.length, project().assets.length);
  assert.ok(first.warnings.some((warning) => warning.includes('文字 AI 未配置')));
  assert.ok(!first.warnings.some((warning) => warning.includes('近期创意避重')));
  assert.deepEqual(stablePlan(first), stablePlan(second));
});

test('planProject 消费近期方案并切换 seed、DNA、配色、模板且降低重复度', async () => {
  const base = buildLocalPlan(project(), config);
  const before = detectRecentCreativeDuplicate(base, [base]);
  const avoided = await planProject(project(), config, { recentPlans: [base], useTextAi: false });
  const after = detectRecentCreativeDuplicate(avoided, [base]);

  assert.equal(before.duplicate, true);
  assert.equal(before.score, 1);
  assert.notEqual(avoided.seed, base.seed);
  assert.notDeepEqual(avoided.designDna, base.designDna);
  assert.notDeepEqual(avoided.designDna.palette, base.designDna.palette);
  assert.notEqual(avoided.designDna.composition, base.designDna.composition);
  assert.notEqual(avoided.designDna.copyAngle, base.designDna.copyAngle);
  assert.notDeepEqual(
    avoided.storyboard.map((item) => item.templateId),
    base.storyboard.map((item) => item.templateId),
  );
  assert.equal(after.duplicate, false);
  assert.ok(after.score < before.score);
  assert.ok(after.score < after.threshold);
});

test('重复度阈值按分数达到阈值即判定重复', () => {
  const current = {
    designDna: { palette: ['#112233', '#445566', '#778899', '#aabbcc'] },
    storyboard: [{ role: '白底主图', templateId: 'clean', headline: '清新日常' }],
  };
  const recent = {
    designDna: { palette: ['#112233', '#445566', '#778899', '#aabbcc'] },
    storyboard: [{ role: '白底主图', templateId: 'clean', headline: '复古剧场' }],
  };

  const atThreshold = detectRecentCreativeDuplicate(current, [recent], 0.8);
  const aboveThreshold = detectRecentCreativeDuplicate(current, [recent], 0.81);
  assert.equal(atThreshold.score, 0.8);
  assert.equal(atThreshold.duplicate, true);
  assert.equal(aboveThreshold.duplicate, false);
});

test('相同近期方案输入时避重候选选择确定', () => {
  const recent = [buildLocalPlan(project(), config)];
  const first = buildLocalPlan(project(), config, { recentPlans: recent });
  const second = buildLocalPlan(project(), config, { recentPlans: recent });

  assert.deepEqual(stablePlan(first), stablePlan(second));
  assert.equal(detectRecentCreativeDuplicate(first, recent).duplicate, false);
});

test('无法低于阈值时明确警告并保留最近似方案', () => {
  const recent = [buildLocalPlan(project(), config)];
  const result = buildLocalPlan(project(), config, { recentPlans: recent, duplicateThreshold: 0 });

  assert.ok(result.warnings.some((warning) => warning.includes('近期创意避重') && warning.includes('未找到')));
  assert.equal(detectRecentCreativeDuplicate(result, recent, 0).duplicate, true);
});

test('recentCreativePlans 过滤当前项目、按时间倒序并支持限量', () => {
  const older: CreativePlan = {
    ...buildLocalPlan(project(), config),
    createdAt: '2026-11-28T10:00:00.000Z',
    appliedAt: '2026-11-26T10:00:00.000Z',
  };
  const newer: CreativePlan = {
    ...older,
    createdAt: '2026-11-26T10:00:00.000Z',
    appliedAt: '2026-11-27T10:00:00.000Z',
  };
  const projects = [
    { id: 'older', creativePlan: older, updatedAt: '2026-11-26T10:00:00.000Z' },
    { id: 'newer', creativePlan: newer, updatedAt: '2026-11-27T10:00:00.000Z' },
    { id: 'empty', creativePlan: undefined, updatedAt: '2026-11-28T10:00:00.000Z' },
    { id: 'draft', creativePlan: { ...newer, appliedAt: undefined }, updatedAt: '2026-11-28T11:00:00.000Z' },
  ];

  assert.deepEqual(recentCreativePlans(projects, 'older'), [newer]);
  assert.deepEqual(recentCreativePlans(projects, undefined, 1), [newer]);
  assert.deepEqual(recentCreativePlans(projects, 'older', 0), []);
});
