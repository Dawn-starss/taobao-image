import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createApp } from '../server/app.ts';
import type { RuntimeConfig } from '../server/config.ts';
import { PROJECT_SCHEMA_VERSION } from '../server/project.ts';
import type { CreativePlan, Project } from '../server/types.ts';

const baseConfig: RuntimeConfig = {
  apiKey: 'never-send-this-secret',
  baseUrl: 'http://127.0.0.1:1',
  imageModel: 'unused',
  aiConfigured: false,
  textConfigured: false,
  visionConfigured: false,
  imageBudget: 60,
  requestTimeoutMs: 100,
};

const emptyBrief = { category: '', brand: '', style: '', audience: '', extraInfo: '', request: '' };

interface Harness {
  request: (pathname: string, init?: RequestInit) => Promise<Response>;
  project: Project;
}

async function createHarness(t: test.TestContext, options: {
  config?: RuntimeConfig;
  brief: Record<string, string>;
  color?: string;
  generationMode?: string;
  consistencyMode?: string;
}): Promise<Harness> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'listing-phase3-'));
  const app = createApp({ dataRoot, runtimeConfig: () => options.config ?? baseConfig });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.close();
    await rm(dataRoot, { recursive: true, force: true });
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = 'http://127.0.0.1:' + address.port;
  const request = (pathname: string, init?: RequestInit) => fetch(base + pathname, init);
  const source = await sharp({ create: { width: 320, height: 320, channels: 3, background: options.color ?? '#b65b50' } }).png().toBuffer();
  const form = new FormData();
  form.append('images', new Blob([new Uint8Array(source)], { type: 'image/png' }), '商品.png');
  form.append('brief', JSON.stringify(options.brief));
  form.append('generationMode', options.generationMode ?? 'offline');
  if (options.consistencyMode) form.append('consistencyMode', options.consistencyMode);
  const created = await request('/api/projects', { method: 'POST', body: form });
  const text = await created.text();
  assert.equal(created.status, 201, text);
  return { request, project: JSON.parse(text) as Project };
}

function jsonInit(body: unknown): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

test('零输入也能形成完整创意方案，未确认事实不会进入文案，锁定素材不被方案覆盖', { timeout: 60_000 }, async (t) => {
  const { request, project } = await createHarness(t, { brief: emptyBrief });
  const projectUrl = '/api/projects/' + project.id;
  assert.equal(project.schemaVersion, PROJECT_SCHEMA_VERSION);
  assert.equal(project.name, '未命名商品');
  assert.equal(project.automationMode, 'one-click');
  assert.equal(project.consistencyMode, 'strict');

  const capabilityResponse = await request(projectUrl + '/creative/capabilities');
  assert.equal(capabilityResponse.status, 200);
  assert.deepEqual(await capabilityResponse.json(), { textAi: false, visionAi: false, imageAi: false });

  const planResponse = await request(projectUrl + '/creative/plan', jsonInit({}));
  const planText = await planResponse.text();
  assert.equal(planResponse.status, 200, planText);
  const planned = JSON.parse(planText) as Project;
  assert.ok(planned.creativePlan);
  const plan = planned.creativePlan;
  assert.equal(plan.source, 'local');
  assert.equal(plan.storyboard.length, project.assets.length);
  assert.equal(plan.assetPlan.main, 5);
  assert.equal(plan.assetPlan.detail, 10);
  assert.ok(plan.copy.titles.length >= 1);
  assert.ok(plan.copy.titles.every((title) => title.length > 0 && title.length <= 30));
  assert.equal(plan.copy.selectedTitle, plan.copy.titles[0]);
  assert.ok(plan.copy.sellingPoints.length >= 3);
  assert.ok(plan.omissions.some((item) => item.field === '材质'));
  assert.ok(plan.omissions.some((item) => item.field === '尺寸'));
  assert.ok(plan.warnings.length >= 1);
  assert.equal(plan.heroSkuId, project.skus[0].id);
  assert.ok(plan.storyboard.every((item) => project.assets.some((asset) => asset.id === item.assetId)));
  assert.ok(plan.storyboard.every((item) => ['clean', 'editorial', 'poster'].includes(item.templateId)));
  assert.ok(plan.storyboard.every((item) => typeof item.headline === 'string' && typeof item.subline === 'string'));
  assert.ok(plan.storyboard.filter((item) => item.role.includes('白底')).every((item) => item.headline === '' && item.subline === ''));
  assert.ok(plan.storyboard.every((item) => !['白底主图', '场景主图', '卖点主图', '细节主图', '信任主图', '首屏海报', 'SKU 展示'].includes(item.headline)));
  assert.ok(plan.storyboard.every((item) => !/^商品\s*·/.test(item.headline)));
  assert.ok(plan.storyboard.every((item) => !/主图|海报/.test(item.subline)));
  const copyText = JSON.stringify(plan.copy);
  assert.doesNotMatch(copyText, /纯棉|真丝|925银|天然珍珠|百分百/);

  const applyResponse = await request(projectUrl + '/creative/apply', jsonInit({}));
  const appliedText = await applyResponse.text();
  assert.equal(applyResponse.status, 200, appliedText);
  const applied = JSON.parse(appliedText) as Project;
  assert.ok(applied.creativePlan?.appliedAt);
  assert.equal(applied.copy?.titles[0], plan.copy.titles[0]);
  assert.equal(applied.heroSkuId, plan.heroSkuId);
  assert.equal(applied.name, '商品 · ' + plan.designDna.name);
  const firstAsset = applied.assets[0];
  assert.ok(firstAsset.layout);
  assert.equal(firstAsset.layout?.templateId, plan.storyboard[0].templateId);
  assert.equal(firstAsset.layout?.headline, applied.creativePlan?.storyboard[0].headline);
  if (firstAsset.role.includes('白底')) {
    assert.equal(firstAsset.layout?.headline, '');
    assert.equal(firstAsset.layout?.subline, '');
    assert.equal(firstAsset.layout?.showText, false);
    assert.equal(firstAsset.layout?.showFooter, false);
  } else {
    assert.ok(firstAsset.layout?.headline);
    assert.notEqual(firstAsset.layout?.headline, '未命名商品');
  }

  const lockResponse = await request(projectUrl + '/assets/' + firstAsset.id, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ locked: true }),
  });
  assert.equal(lockResponse.status, 200);

  const changedResponse = await request(projectUrl + '/creative/plan', jsonInit({ request: '突出礼盒感' }));
  const changedText = await changedResponse.text();
  assert.equal(changedResponse.status, 200, changedText);
  const changedProject = JSON.parse(changedText) as Project;
  assert.ok(changedProject.creativePlan);
  const changed = changedProject.creativePlan;
  assert.notEqual(changed.seed, plan.seed);
  assert.match(changed.designDna.concept, /突出礼盒感/);
  assert.equal(changed.copy.titles[0] === plan.copy.titles[0] && changed.designDna.name === plan.designDna.name, false);

  const reappliedResponse = await request(projectUrl + '/creative/apply', jsonInit({}));
  const reappliedText = await reappliedResponse.text();
  assert.equal(reappliedResponse.status, 200, reappliedText);
  const reapplied = JSON.parse(reappliedText) as Project;
  const stillLocked = reapplied.assets.find((asset) => asset.id === firstAsset.id);
  assert.deepEqual(stillLocked?.layout, firstAsset.layout);
  const other = reapplied.assets.find((asset) => asset.id !== firstAsset.id);
  assert.ok(other?.layout?.headline);
  assert.equal(reapplied.brief.request, '突出礼盒感');
  assert.equal(reapplied.creativePlan?.warnings.length, changed.warnings.length);
});

test('一句话需求与类目会改变方案，不机械套用同一创意', { timeout: 60_000 }, async (t) => {
  const first = await createHarness(t, { brief: { ...emptyBrief, category: '发饰' }, color: '#b65b50' });
  const firstPlanProject = await (await first.request('/api/projects/' + first.project.id + '/creative/plan', jsonInit({}))).json() as Project;
  assert.ok(firstPlanProject.creativePlan);
  const firstPlan = firstPlanProject.creativePlan;
  const second = await createHarness(t, { brief: { ...emptyBrief, category: '保温杯', style: '商务', audience: '办公室' }, color: '#3c6f8f' });
  const secondPlanProject = await (await second.request('/api/projects/' + second.project.id + '/creative/plan', jsonInit({}))).json() as Project;
  assert.ok(secondPlanProject.creativePlan);
  const secondPlan = secondPlanProject.creativePlan;
  assert.notEqual(firstPlan.seed, secondPlan.seed);
  assert.notDeepEqual(firstPlan.designDna.palette, secondPlan.designDna.palette);
  assert.notEqual(firstPlan.designDna.scene, secondPlan.designDna.scene);
  assert.notEqual(firstPlan.copy.titles[0], secondPlan.copy.titles[0]);

  const directedProject = await (await second.request('/api/projects/' + second.project.id + '/creative/plan', jsonInit({ request: '突出通勤携带' }))).json() as Project;
  assert.ok(directedProject.creativePlan);
  const directed = directedProject.creativePlan;
  assert.notEqual(directed.seed, secondPlan.seed);
  assert.match(directed.designDna.concept, /突出通勤携带/);
  assert.notDeepEqual(directed.storyboard, secondPlan.storyboard);
});

test('AI 自主预设缺少图像模型时明确提示配置，不静默降级', { timeout: 30_000 }, async (t) => {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'listing-phase3-ai-'));
  const app = createApp({ dataRoot, runtimeConfig: () => baseConfig });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.close();
    await rm(dataRoot, { recursive: true, force: true });
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = 'http://127.0.0.1:' + address.port;
  const source = await sharp({ create: { width: 320, height: 320, channels: 3, background: '#4f7d3a' } }).png().toBuffer();
  const form = new FormData();
  form.append('images', new Blob([new Uint8Array(source)], { type: 'image/png' }), '商品.png');
  form.append('brief', JSON.stringify({ ...emptyBrief, category: '发饰' }));
  form.append('generationMode', 'auto');
  form.append('consistencyMode', 'ai-creative');
  const response = await fetch(base + '/api/projects', { method: 'POST', body: form });
  assert.equal(response.status, 400);
  const body = await response.json() as { error?: string };
  assert.match(body.error ?? '', /AI 自主模式需要先配置图像生成模型/);
});

test('文字 AI 不可用时回退本地规则方案并说明原因', { timeout: 60_000 }, async (t) => {
  const { request, project } = await createHarness(t, {
    brief: { ...emptyBrief, category: '发饰', style: '简约' },
    config: { ...baseConfig, apiKey: 'fake-text-key', textConfigured: true, textModel: 'fake-text-model' },
  });
  const response = await request('/api/projects/' + project.id + '/creative/plan', jsonInit({ useTextAi: true }));
  const text = await response.text();
  assert.equal(response.status, 200, text);
  const plannedProject = JSON.parse(text) as Project;
  assert.ok(plannedProject.creativePlan);
  const plan = plannedProject.creativePlan;
  assert.equal(plan.source, 'local');
  assert.ok(plan.warnings.some((warning) => warning.includes('文字 AI 不可用')));
  assert.ok(plan.copy.titles.length >= 1);
  assert.ok(plan.storyboard.length === project.assets.length);
});
