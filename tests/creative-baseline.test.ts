import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import type { RuntimeConfig } from '../server/config.ts';
import { applyPlan, buildLocalPlan, detectRecentCreativeDuplicate } from '../server/creative.ts';
import { GenerationService } from '../server/generation.ts';
import { buildFrame, normalizeLayerOrder, normalizeLayout, textSvg } from '../server/layout.ts';
import { renderOfflineAsset } from '../server/image.ts';
import { ProjectStore } from '../server/store.ts';
import type { Asset, DesignDna, Project, Sku } from '../server/types.ts';

const config: RuntimeConfig = {
  baseUrl: 'http://127.0.0.1:1', imageModel: 'unused',
  aiConfigured: false, textConfigured: false, visionConfigured: false,
  imageBudget: 60, requestTimeoutMs: 100,
};

function sku(): Sku {
  return {
    id: 'sku-1', name: '雾蓝帆布包', sourceImageIds: ['source-1', 'source-2'], coverImageId: 'source-1',
    facts: { color: '雾蓝', material: '待确认', size: '中号', notes: '' },
    unconfirmedFields: ['材质'], order: 0, maskStatus: 'pending',
  };
}

function asset(role = '白底主图', kind: Asset['kind'] = 'main'): Asset {
  return {
    id: 'asset-' + kind + '-' + role, kind, name: role, role,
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
    skus: [sku()], heroSkuId: 'sku-1', assetPlan: { main: 1, detail: 1, skuPerSku: 0 },
    automationMode: 'guided', consistencyMode: 'strict', lockedFields: [],
    brief: { category: '帆布包', brand: '简物', style: '自然简约', audience: '日常通勤', extraInfo: '' },
    copy: null, assets: [asset(), asset('首屏海报', 'detail')], composites: [], generationMode: 'offline', progress: 0,
    ...overrides,
  };
}

interface PrivateGeneration {
  defaultText(project: Project, asset: Asset): { headline: string; subline: string };
  whiteLayoutOverride(asset: Asset, override?: Record<string, unknown>): Record<string, unknown>;
}

function generation(): PrivateGeneration {
  return new GenerationService({} as ProjectStore, () => config) as unknown as PrivateGeneration;
}

function analysis(sourceImageId: string, dominantColors: string[]) {
  return {
    sourceImageId, sourceHash: 'a'.repeat(64), width: 100, height: 100, dominantColors,
    background: { type: 'white' as const, hex: '#ffffff', ratio: 0.8 },
    occupancy: 0.2, brightness: 0.5, saturation: 0.5, contrast: 0.1,
    analyzedAt: new Date(0).toISOString(), note: '本地像素分析',
  };
}

test('白底主图默认无标题副标题，SKU 文案只使用已确认颜色尺寸', () => {
  const service = generation();
  const current = project();
  const white = asset();
  assert.deepEqual(service.defaultText(current, white), { headline: '', subline: '' });
  assert.deepEqual(service.whiteLayoutOverride(white), { showText: false, showFooter: false, headline: '', subline: '' });

  const unconfirmed = project();
  unconfirmed.skus[0].facts.color = '红色';
  unconfirmed.skus[0].unconfirmedFields = ['材质', '颜色', '尺寸'];
  assert.deepEqual(service.defaultText(unconfirmed, asset('SKU 主图', 'sku')), {
    headline: '雾蓝帆布包', subline: '颜色与规格以下单选项为准',
  });
  const confirmed = project();
  assert.deepEqual(service.defaultText(confirmed, asset('SKU 主图', 'sku')), {
    headline: '雾蓝帆布包', subline: '雾蓝 · 中号',
  });
  const reenabled = service.whiteLayoutOverride({ ...white, layout: { ...normalizeLayout(undefined, 'clean', '', ''), showText: true } }, { showFooter: true });
  assert.equal(reenabled.showText, true);
  assert.equal(reenabled.showFooter, true);
});

test('本地方案新增使用场景与保养说明，并以真实像素主色驱动 DNA', () => {
  const current = project({ analysis: { 'source-1': analysis('source-1', ['#112233', '#445566']), 'source-2': analysis('source-2', ['#778899']) } });
  const plan = buildLocalPlan(current, config);
  assert.deepEqual(plan.copy.detailSections.map((section) => section.heading), [
    '商品外观', '风格与搭配', '规格说明', '使用场景', '保养说明', '购买保障',
  ]);
  assert.deepEqual(plan.designDna.palette.slice(0, 3), ['#112233', '#445566', '#778899']);
  assert.match(plan.analysisNote, /已读取 2 张来源图的像素主色/);
  assert.doesNotMatch(plan.analysisNote, /未读取|暂无图片像素分析/);
  assert.ok(plan.warnings.some((warning) => warning.includes('像素主色并用于设计 DNA')));
  assert.ok(!plan.copy.detailSections.some((section) => /纯棉|防水|防臭|功效/.test(section.body)));

  applyPlan(current, plan);
  const whiteLayout = current.assets.find((item) => item.role === '白底主图')?.layout;
  assert.equal(whiteLayout?.showText, false);
  assert.equal(whiteLayout?.showFooter, false);
  assert.equal(whiteLayout?.headline, '');
  assert.equal(whiteLayout?.subline, '');
});

test('没有像素分析时明确使用本地规则，不谎称已读图', () => {
  const plan = buildLocalPlan(project(), config);
  assert.match(plan.analysisNote, /暂无图片像素分析/);
  assert.ok(plan.warnings.some((warning) => warning.includes('使用本地类目色板')));
});

test('字体、调色板、装饰与任意图层顺序可解释地进入离线合成', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'listing-creative-baseline-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const source = path.join(directory, 'source.png');
  const output = path.join(directory, 'output.jpg');
  await sharp({ create: { width: 160, height: 200, channels: 3, background: '#d42b2b' } }).png().toFile(source);

  const frame = buildFrame({
    templateId: 'clean', width: 800, height: 800,
    palette: ['#102030', '#405060', '#708090', '#f0f0f0'], fontId: 'serif',
    accentColor: '#abcdef', textColor: '#fedcba', decoration: 'none',
  });
  assert.equal(frame.bgColor, '#102030');
  assert.equal(frame.ink, '#fedcba');
  assert.equal(frame.accent, '#abcdef');
  assert.equal(frame.fontId, 'serif');
  assert.equal(frame.decoration, '');
  assert.match(textSvg(['标题'], 10, 10, 20, '#000000', 28, 400, 'start', 'serif'), /SimSun/);
  assert.deepEqual(normalizeLayerOrder(['text', 'shadow', 'product', 'decoration', 'background']), ['background', 'text', 'shadow', 'product', 'decoration']);
  assert.deepEqual(normalizeLayerOrder(['product', 'background', 'decoration', 'shadow', 'text']), ['background', 'product', 'decoration', 'shadow', 'text']);

  const current = asset();
  const result = await renderOfflineAsset({
    productPath: source, outputPath: output, asset: current, brief: project().brief,
    headline: '测试标题', subline: '',
    layoutOverride: {
      palette: ['#102030', '#405060', '#708090', '#f0f0f0'], fontId: 'serif',
      accentColor: '#abcdef', textColor: '#fedcba', decoration: 'none',
      layerOrder: ['text', 'shadow', 'product', 'decoration', 'background'],
      showText: true, showFooter: false, showShadow: false,
    },
  });
  assert.equal(result.layout.fontId, 'serif');
  assert.equal(result.layout.decoration, 'none');
  assert.deepEqual(result.layout.layerOrder, ['background', 'text', 'shadow', 'product', 'decoration']);
  const pixel = await sharp(output).raw().toBuffer({ resolveWithObject: true });
  const index = (328 * pixel.info.width + 400) * pixel.info.channels;
  const rgb = [pixel.data[index], pixel.data[index + 1], pixel.data[index + 2]];
  assert.ok(Math.abs(rgb[0] - 212) < 24 && Math.abs(rgb[1] - 43) < 24 && Math.abs(rgb[2] - 43) < 24, 'product RGB changed: ' + rgb.join(','));

  const designDna: DesignDna = {
    name: '测试 DNA', concept: '像素主色', palette: ['#112233', '#445566', '#778899', '#aabbcc'],
    lighting: '自然光', scene: '浅色背景', composition: '居中', props: '无', typography: '黑体', density: '克制', copyAngle: '日常',
  };
  const whiteOutput = path.join(directory, 'white-dna.jpg');
  await renderOfflineAsset({
    productPath: source, outputPath: whiteOutput, asset: asset(), brief: project().brief,
    headline: '', subline: '', designDna,
    layoutOverride: { showText: false, showFooter: false, showShadow: false, decoration: 'none' },
  });
  const whitePixel = await sharp(whiteOutput).raw().toBuffer({ resolveWithObject: true });
  assert.ok(whitePixel.data[0] > 235 && whitePixel.data[1] > 235 && whitePixel.data[2] > 230, 'white main background was recolored by DNA: ' + [...whitePixel.data.slice(0, 3)].join(','));

  const sceneOutput = path.join(directory, 'scene-dna.jpg');
  await renderOfflineAsset({
    productPath: source, outputPath: sceneOutput, asset: asset('场景主图'), brief: project().brief,
    headline: '', subline: '', designDna,
    layoutOverride: { templateId: 'clean', showText: false, showFooter: false, showShadow: false, decoration: 'none' },
  });
  const scenePixel = await sharp(sceneOutput).raw().toBuffer({ resolveWithObject: true });
  assert.ok(Math.abs(scenePixel.data[0] - 17) < 8 && Math.abs(scenePixel.data[1] - 34) < 8 && Math.abs(scenePixel.data[2] - 51) < 8,
    'DNA palette did not drive scene background: ' + [...scenePixel.data.slice(0, 3)].join(','));
});

test('近期创意重复检测使用可解释权重并识别完全相同方案', () => {
  const current = {
    id: 'current', designDna: { palette: ['#112233', '#445566', '#778899', '#aabbcc'] },
    storyboard: [{ role: '白底主图', templateId: 'clean', headline: '清新日常' }],
  };
  const same = { ...current, id: 'recent' };
  const duplicate = detectRecentCreativeDuplicate(current, [same]);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.score, 1);
  assert.equal(duplicate.recentId, 'recent');
  assert.equal(duplicate.reasons.length, 4);
  assert.match(duplicate.reasons[0], /调色板 100%/);

  const different = {
    id: 'different', designDna: { palette: ['#ffffff', '#000000', '#ff0000', '#00ff00'] },
    storyboard: [{ role: '白底主图', templateId: 'poster', headline: '复古剧场' }],
  };
  const unique = detectRecentCreativeDuplicate(current, [different]);
  assert.equal(unique.duplicate, false);
  assert.ok(unique.score < 0.82);
  assert.match(unique.reasons[1], /角色集合 100%/);
});
