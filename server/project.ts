import { randomUUID } from 'node:crypto';
import { BadRequestError } from './errors.ts';
import { ASSET_DEFINITIONS, buildAssetPrompt } from './prompts.ts';
import type { Asset, AssetKind, AssetPlan, Project, Sku, SkuInput, UploadedImage } from './types.ts';

export const PROJECT_SCHEMA_VERSION = 3;
export const DEFAULT_ASSET_PLAN: AssetPlan = { main: 5, detail: 10, skuPerSku: 1 };
export const DEFAULT_UNCONFIRMED_FIELDS = ['材质', '尺寸', '价格', '库存'];

interface ProjectStructurePatch {
  skus?: SkuInput[];
  heroSkuId?: string;
  assetPlan?: AssetPlan;
}

function assetName(kind: AssetKind, role: string, sku?: Sku, variant = 0): string {
  if (kind === 'main') return '主图-' + role + '.jpg';
  if (kind === 'detail') return '详情图-' + role + '.jpg';
  return 'SKU图-' + String((sku?.order ?? 0) + 1).padStart(2, '0') + '-' + String(variant + 1) + '.jpg';
}

function dimensions(kind: AssetKind): { width: number; height: number } {
  return kind === 'detail' ? { width: 750, height: 1000 } : { width: 800, height: 800 };
}

export function rebuildAssets(project: Project): void {
  const heroSkuId = project.skus.some((sku) => sku.id === project.heroSkuId) ? project.heroSkuId : project.skus[0]?.id;
  const standardMain = ASSET_DEFINITIONS.filter((item) => item.kind === 'main');
  const standardDetail = ASSET_DEFINITIONS.filter((item) => item.kind === 'detail');
  const definitions: Array<{ kind: AssetKind; role: string; sku?: Sku; variant?: number }> = [
    ...Array.from({ length: project.assetPlan.main }, (_, index) => standardMain[index]
      ?? { kind: 'main' as const, role: '创意主图 ' + (index + 1), width: 800, height: 800 }),
    ...Array.from({ length: project.assetPlan.detail }, (_, index) => standardDetail[index]
      ?? { kind: 'detail' as const, role: '补充详情 ' + (index + 1), width: 750, height: 1000 }),
  ];
  for (const sku of [...project.skus].sort((a, b) => a.order - b.order)) {
    for (let index = 0; index < project.assetPlan.skuPerSku; index += 1) {
      definitions.push({ kind: 'sku', role: index === 0 ? 'SKU 展示' : 'SKU 展示 ' + (index + 1), sku, variant: index });
    }
  }

  const previous = project.assets;
  project.assets = definitions.map((definition) => {
    const existing = previous.find((asset) => asset.kind === definition.kind
      && asset.role === definition.role
      && (definition.kind !== 'sku' || asset.skuIds?.[0] === definition.sku?.id));
    const retainedAssignment = existing && existing.status !== 'pending' && existing.skuIds?.length
      ? existing.skuIds
      : undefined;
    const skuIds = definition.kind === 'sku'
      ? [definition.sku!.id]
      : retainedAssignment ?? (heroSkuId ? [heroSkuId] : []);
    const id = existing?.id ?? randomUUID();
    const size = dimensions(definition.kind);
    return {
      id,
      kind: definition.kind,
      name: assetName(definition.kind, definition.role, definition.sku, definition.variant),
      role: definition.role,
      width: size.width,
      height: size.height,
      url: existing?.url ?? '/data/projects/' + project.id + '/assets/' + id + '.jpg',
      status: existing?.status ?? 'pending',
      prompt: existing?.prompt ?? buildAssetPrompt(definition.kind, definition.role, project.brief),
      provider: existing?.provider ?? 'pending',
      skuIds,
      ...(existing?.layout ? { layout: existing.layout } : {}),
      ...(existing?.locked ? { locked: true } : {}),
      ...(existing?.error ? { error: existing.error } : {}),
    };
  });
}

export function resolveSkuSource(project: Project, sku: Sku): UploadedImage {
  const cover = sku.sourceImageIds.includes(sku.coverImageId) ? sku.coverImageId : sku.sourceImageIds[0];
  const source = project.sourceImages.find((image) => image.id === cover);
  if (!source) throw new Error('SKU「' + sku.name + '」没有可用的封面参考图');
  return source;
}

export function resolveAssetSource(project: Project, asset: Asset): UploadedImage {
  const skuId = asset.skuIds?.[0] ?? project.heroSkuId;
  const sku = project.skus.find((item) => item.id === skuId) ?? project.skus.find((item) => item.id === project.heroSkuId);
  if (!sku) throw new Error('素材没有关联有效 SKU，请先检查 SKU 分组');
  return resolveSkuSource(project, sku);
}

export function resolveHeroSource(project: Project): UploadedImage {
  const sku = project.skus.find((item) => item.id === project.heroSkuId) ?? project.skus[0];
  if (!sku) throw new Error('项目尚未设置主推 SKU');
  return resolveSkuSource(project, sku);
}

export function applyProjectStructure(project: Project, patch: ProjectStructurePatch): void {
  if (patch.skus) {
    const validSources = new Set(project.sourceImages.map((image) => image.id));
    const assigned = new Set<string>();
    const skuIds = new Set<string>();
    const nextSkus = patch.skus.map((input, order): Sku => {
      if (skuIds.has(input.id)) throw new BadRequestError('SKU ID 不能重复');
      skuIds.add(input.id);
      if (!input.sourceImageIds.length) throw new BadRequestError('每个 SKU 至少需要一张来源图');
      for (const imageId of input.sourceImageIds) {
        if (!validSources.has(imageId)) throw new BadRequestError('SKU 包含不属于当前项目的图片');
        if (assigned.has(imageId)) throw new BadRequestError('同一张来源图不能分配给多个 SKU');
        assigned.add(imageId);
      }
      if (!input.sourceImageIds.includes(input.coverImageId)) throw new BadRequestError('SKU 封面必须来自该 SKU 的来源图');
      const existing = project.skus.find((sku) => sku.id === input.id);
      const sourceChanged = !!existing && (existing.coverImageId !== input.coverImageId
        || existing.sourceImageIds.join(',') !== input.sourceImageIds.join(','));
      const merged: Sku = { ...existing, ...input, order, maskStatus: sourceChanged ? 'pending' : existing?.maskStatus ?? 'pending' };
      if (sourceChanged) {
        delete merged.maskPath;
        delete merged.maskHash;
        delete merged.productLayerPath;
        delete merged.productLayerHash;
        delete merged.maskUpdatedAt;
      }
      return merged;
    });
    if (assigned.size !== validSources.size) throw new BadRequestError('请为每张来源图分配一个 SKU');
    project.skus = nextSkus;
  }
  const heroSkuId = patch.heroSkuId ?? project.heroSkuId;
  if (!project.skus.some((sku) => sku.id === heroSkuId)) throw new BadRequestError('主推 SKU 不存在');
  project.heroSkuId = heroSkuId;
  if (patch.assetPlan) project.assetPlan = patch.assetPlan;
  if (patch.skus || patch.heroSkuId !== undefined || patch.assetPlan) rebuildAssets(project);
  project.schemaVersion = PROJECT_SCHEMA_VERSION;
}

export function migrateProject(input: Project): { project: Project; changed: boolean } {
  const needsMigration = input.schemaVersion !== PROJECT_SCHEMA_VERSION
    || !Array.isArray(input.skus) || !input.skus.length
    || !input.assetPlan || !input.heroSkuId
    || !input.automationMode || !input.consistencyMode
    || input.assets.some((asset) => !Array.isArray(asset.skuIds));
  if (!needsMigration) return { project: input, changed: false };

  const project = input;
  const sourceIds = new Set(project.sourceImages.map((image) => image.id));
  if (!Array.isArray(project.skus) || !project.skus.length) {
    const skuId = randomUUID();
    project.skus = [{
      id: skuId,
      name: project.brief.category || '默认 SKU',
      order: 0,
      sourceImageIds: project.sourceImages.map((image) => image.id),
      coverImageId: project.sourceImages[0]?.id ?? '',
      facts: { color: '', material: '', size: '', notes: '' },
      unconfirmedFields: [...DEFAULT_UNCONFIRMED_FIELDS],
      maskStatus: 'pending',
    }];
  } else {
    const assigned = new Set(project.skus.flatMap((sku) => sku.sourceImageIds));
    const unassigned = project.sourceImages.filter((image) => !assigned.has(image.id)).map((image) => image.id);
    if (unassigned.length) project.skus[0].sourceImageIds.push(...unassigned);
    project.skus.forEach((sku, order) => {
      sku.order = order;
      sku.sourceImageIds = sku.sourceImageIds.filter((id) => sourceIds.has(id));
      if (!sku.sourceImageIds.includes(sku.coverImageId)) sku.coverImageId = sku.sourceImageIds[0] ?? '';
      sku.facts ??= { color: '', material: '', size: '', notes: '' };
      sku.unconfirmedFields ??= [...DEFAULT_UNCONFIRMED_FIELDS];
      sku.maskStatus ??= 'pending';
    });
  }
  if (!project.skus.some((sku) => sku.id === project.heroSkuId)) project.heroSkuId = project.skus[0].id;
  if (!project.assetPlan) {
    project.assetPlan = {
      main: project.assets.filter((asset) => asset.kind === 'main').length || 5,
      detail: project.assets.filter((asset) => asset.kind === 'detail').length || 6,
      skuPerSku: 1,
    };
  }
  project.automationMode ??= 'one-click';
  project.consistencyMode ??= 'strict';
  // 轻量定制的一句话需求是创意方向，不是商品事实；旧项目补齐为空字符串。
  if (typeof project.brief.request !== 'string') project.brief.request = '';
  for (const asset of project.assets) {
    if (!Array.isArray(asset.skuIds)) asset.skuIds = [project.heroSkuId];
  }
  project.schemaVersion = PROJECT_SCHEMA_VERSION;
  rebuildAssets(project);
  return { project, changed: true };
}
