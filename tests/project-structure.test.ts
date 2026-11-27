import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { applyProjectStructure, migrateProject, PROJECT_SCHEMA_VERSION, rebuildAssets, resolveAssetSource, resolveHeroSource } from '../server/project.ts';
import { ProjectStore } from '../server/store.ts';
import type { Project, SkuInput } from '../server/types.ts';

const brief = { category: '发饰', brand: '', style: '简约', audience: '日常', extraInfo: '' };

function skuInput(id: string, name: string, imageIds: string[]): SkuInput {
  return {
    id, name, sourceImageIds: imageIds, coverImageId: imageIds[0],
    facts: { color: '', material: '', size: '', notes: '' },
    unconfirmedFields: ['材质', '尺寸'],
  };
}

function makeProject(): Project {
  const project = {
    schemaVersion: 4, id: 'project-test', name: '测试项目', createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z', status: 'draft',
    sourceImages: [
      { id: 'image-a', name: 'A.png', url: '/a.png', size: 1, mimeType: 'image/png' },
      { id: 'image-b', name: 'B.png', url: '/b.png', size: 1, mimeType: 'image/png' },
    ],
    skus: [], heroSkuId: '', assetPlan: { main: 5, detail: 10, skuPerSku: 1 },
    automationMode: 'one-click', consistencyMode: 'strict', lockedFields: [], brief, copy: null, assets: [], composites: [],
    generationMode: 'offline', progress: 0,
  } as Project;
  applyProjectStructure(project, { skus: [skuInput('sku-a', '款式 A', ['image-a', 'image-b'])], heroSkuId: 'sku-a' });
  return project;
}

test('一个项目可拆分多个 SKU，标准方案与参考图映射正确', () => {
  const project = makeProject();
  applyProjectStructure(project, {
    skus: [skuInput('sku-a', '款式 A', ['image-a']), skuInput('sku-b', '款式 B', ['image-b'])],
    heroSkuId: 'sku-b',
  });
  assert.equal(project.schemaVersion, PROJECT_SCHEMA_VERSION);
  assert.equal(project.heroSkuId, 'sku-b');
  assert.equal(project.assets.filter((asset) => asset.kind === 'main').length, 5);
  assert.equal(project.assets.filter((asset) => asset.kind === 'detail').length, 10);
  assert.equal(project.assets.filter((asset) => asset.kind === 'sku').length, 2);
  assert.equal(resolveHeroSource(project).id, 'image-b');
  const skuA = project.assets.find((asset) => asset.kind === 'sku' && asset.skuIds[0] === 'sku-a')!;
  const skuB = project.assets.find((asset) => asset.kind === 'sku' && asset.skuIds[0] === 'sku-b')!;
  assert.equal(resolveAssetSource(project, skuA).id, 'image-a');
  assert.equal(resolveAssetSource(project, skuB).id, 'image-b');
  assert.ok(project.assets.filter((asset) => asset.kind !== 'sku').every((asset) => asset.skuIds[0] === 'sku-b'));
});

test('修改主推 SKU 只迁移待生成素材，不改已完成素材绑定', () => {
  const project = makeProject();
  applyProjectStructure(project, {
    skus: [skuInput('sku-a', '款式 A', ['image-a']), skuInput('sku-b', '款式 B', ['image-b'])],
    heroSkuId: 'sku-a',
  });
  const main = project.assets.find((asset) => asset.kind === 'main')!;
  main.status = 'completed';
  applyProjectStructure(project, { heroSkuId: 'sku-b' });
  assert.deepEqual(project.assets.find((asset) => asset.id === main.id)!.skuIds, ['sku-a']);
  assert.ok(project.assets.filter((asset) => asset.kind !== 'sku' && asset.status === 'pending').every((asset) => asset.skuIds[0] === 'sku-b'));
});

test('SKU 分组拒绝重复分配、遗漏图片和无效封面', () => {
  const project = makeProject();
  assert.throws(() => applyProjectStructure(project, {
    skus: [skuInput('sku-a', 'A', ['image-a', 'image-b']), skuInput('sku-b', 'B', ['image-b'])],
  }), /不能分配给多个 SKU/);
  assert.throws(() => applyProjectStructure(project, { skus: [skuInput('sku-a', 'A', ['image-a'])] }), /每张来源图/);
  assert.throws(() => applyProjectStructure(project, {
    skus: [{ ...skuInput('sku-a', 'A', ['image-a', 'image-b']), coverImageId: 'missing' }],
  }), /封面/);
});

test('旧项目迁移保留原素材和文案，并补齐单 SKU 与 SKU 图', () => {
  const project = makeProject();
  const legacy = {
    ...project,
    schemaVersion: undefined, skus: undefined, heroSkuId: undefined, assetPlan: undefined,
    automationMode: undefined, consistencyMode: undefined,
    assets: [project.assets.find((asset) => asset.kind === 'main')!, project.assets.find((asset) => asset.kind === 'detail')!].map((asset) => ({ ...asset, skuIds: undefined })),
    copy: { titles: ['保留文案'], selectedTitle: '保留文案', sellingPoints: [], detailSections: [], keywords: [], skuSuggestions: [] },
  } as unknown as Project;
  const originalAssets = structuredClone(legacy.assets);
  const { project: migrated, changed } = migrateProject(legacy);
  assert.equal(changed, true);
  assert.equal(migrated.schemaVersion, PROJECT_SCHEMA_VERSION);
  assert.equal(migrated.skus.length, 1);
  assert.deepEqual(migrated.skus[0].sourceImageIds, ['image-a', 'image-b']);
  assert.equal(migrated.copy?.selectedTitle, '保留文案');
  assert.equal(migrated.assetPlan.main, 1);
  assert.equal(migrated.assetPlan.detail, 1);
  assert.equal(migrated.assets.length, 3);
  for (const original of originalAssets) {
    const retained = migrated.assets.find((asset) => asset.id === original.id)!;
    assert.equal(retained.url, original.url);
    assert.equal(retained.status, original.status);
  }
});

test('ProjectStore 读取时持久化迁移且不刷新旧项目更新时间', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'listing-migration-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new ProjectStore(root);
  const legacy = makeProject() as unknown as Record<string, unknown>;
  delete legacy.schemaVersion;
  delete legacy.skus;
  delete legacy.heroSkuId;
  delete legacy.assetPlan;
  delete legacy.automationMode;
  delete legacy.consistencyMode;
  legacy.assets = (legacy.assets as Array<Record<string, unknown>>).slice(0, 1).map((asset) => {
    delete asset.skuIds;
    return asset;
  });
  const directory = path.join(root, 'projects', 'project-test');
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'project.json'), JSON.stringify(legacy), 'utf8');
  const migrated = await store.get('project-test');
  assert.equal(migrated.schemaVersion, PROJECT_SCHEMA_VERSION);
  assert.equal(migrated.updatedAt, '2026-01-01T00:00:00.000Z');
  const persisted = JSON.parse(await readFile(path.join(directory, 'project.json'), 'utf8')) as Project;
  assert.equal(persisted.skus.length, 1);
  assert.equal(persisted.assets.filter((asset) => asset.kind === 'sku').length, 1);
  assert.equal(migrateProject(persisted).changed, false);
});

test('自定义数量可超过标准角色且不会静默少建素材', () => {
  const project = makeProject();
  project.assetPlan = { main: 6, detail: 11, skuPerSku: 2 };
  rebuildAssets(project);
  assert.equal(project.assets.filter((asset) => asset.kind === 'main').length, 6);
  assert.equal(project.assets.filter((asset) => asset.kind === 'detail').length, 11);
  assert.equal(project.assets.filter((asset) => asset.kind === 'sku').length, 2);
});
