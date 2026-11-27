import { randomUUID } from 'node:crypto';
import { BadRequestError } from './errors.ts';
import { ASSET_DEFINITIONS, buildAssetPrompt } from './prompts.ts';
import type { Asset, AssetKind, AssetPlan, AspectRatio, Composite, CustomStoryboardInput, Project, Sku, SkuInput, UploadedImage } from './types.ts';

export const PROJECT_SCHEMA_VERSION = 5;
export const DEFAULT_ASSET_PLAN: AssetPlan = { main: 5, detail: 10, skuPerSku: 1 };
export const DEFAULT_UNCONFIRMED_FIELDS = ['材质', '尺寸', '价格', '库存'];
export const DEFAULT_LOCKED_FIELDS: Project['lockedFields'] = [];

interface ProjectStructurePatch {
  skus?: SkuInput[];
  heroSkuId?: string;
  assetPlan?: AssetPlan;
  sizes?: Record<AssetKind, AspectRatio>;
  customStoryboards?: CustomStoryboardInput[];
}

function assetName(kind: AssetKind, role: string, sku?: Sku, variant = 0): string {
  if (kind === 'main') return '主图-' + role + '.jpg';
  if (kind === 'detail') return '详情图-' + role + '.jpg';
  return 'SKU图-' + String((sku?.order ?? 0) + 1).padStart(2, '0') + '-' + String(variant + 1) + '.jpg';
}

const RATIO_DIMENSIONS: Record<AspectRatio, { width: number; height: number }> = {
  '1:1': { width: 800, height: 800 },
  '4:5': { width: 800, height: 1000 },
  '3:4': { width: 750, height: 1000 },
  '16:9': { width: 1000, height: 563 },
  '9:16': { width: 563, height: 1000 },
};

function dimensions(kind: AssetKind, sizes?: Record<AssetKind, AspectRatio>): { width: number; height: number } {
  const fallback: AspectRatio = kind === 'detail' ? '3:4' : '1:1';
  return RATIO_DIMENSIONS[sizes?.[kind] ?? fallback];
}

export function rebuildAssets(project: Project): void {
  const heroSkuId = project.skus.some((sku) => sku.id === project.heroSkuId) ? project.heroSkuId : project.skus[0]?.id;
  const standardMain = ASSET_DEFINITIONS.filter((item) => item.kind === 'main');
  const standardDetail = ASSET_DEFINITIONS.filter((item) => item.kind === 'detail');
  const definitions: Array<{ kind: AssetKind; role: string; sku?: Sku; variant?: number; customStoryboardId?: string; templateId?: CustomStoryboardInput['templateId']; headline?: string; subline?: string }> = [
    ...Array.from({ length: project.assetPlan.main }, (_, index) => standardMain[index]
      ?? { kind: 'main' as const, role: '创意主图 ' + (index + 1), width: 800, height: 800 }),
    ...Array.from({ length: project.assetPlan.detail }, (_, index) => standardDetail[index]
      ?? { kind: 'detail' as const, role: '补充详情 ' + (index + 1), width: 750, height: 1000 }),
  ];
  for (const storyboard of project.customStoryboards ?? []) {
    const sku = storyboard.skuId ? project.skus.find((item) => item.id === storyboard.skuId) : undefined;
    if (storyboard.kind === 'sku' && !sku) throw new BadRequestError('自定义 SKU 分镜关联的 SKU 不存在');
    definitions.push({ kind: storyboard.kind, role: storyboard.role, sku, customStoryboardId: storyboard.id, templateId: storyboard.templateId, headline: storyboard.headline, subline: storyboard.subline });
  }
  for (const sku of [...project.skus].sort((a, b) => a.order - b.order)) {
    for (let index = 0; index < project.assetPlan.skuPerSku; index += 1) {
      definitions.push({ kind: 'sku', role: index === 0 ? 'SKU 展示' : 'SKU 展示 ' + (index + 1), sku, variant: index });
    }
  }

  const previous = project.assets;
  const removed = new Set(project.removedAssetIds ?? []);
  const findExisting = (definition: typeof definitions[number]) => previous.find((asset) => definition.customStoryboardId
    ? asset.customStoryboardId === definition.customStoryboardId
    : !asset.customStoryboardId && asset.kind === definition.kind && asset.role === definition.role
      && (definition.kind !== 'sku' || asset.skuIds?.[0] === definition.sku?.id));
  project.assets = definitions.filter((definition) => {
    const asset = findExisting(definition);
    return !removed.has(definition.customStoryboardId ?? '') && !(asset && removed.has(asset.id));
  }).map((definition) => {
    const existing = previous.find((asset) => definition.customStoryboardId
      ? asset.customStoryboardId === definition.customStoryboardId
      : !asset.customStoryboardId && asset.kind === definition.kind && asset.role === definition.role
        && (definition.kind !== 'sku' || asset.skuIds?.[0] === definition.sku?.id));
    const retainedAssignment = existing && existing.status !== 'pending' && existing.skuIds?.length
      ? existing.skuIds
      : undefined;
    const skuIds = definition.kind === 'sku'
      ? [definition.sku!.id]
      : retainedAssignment ?? (heroSkuId ? [heroSkuId] : []);
    const id = existing?.id ?? randomUUID();
    const size = dimensions(definition.kind, project.sizes);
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
      ...(definition.customStoryboardId ? { customStoryboardId: definition.customStoryboardId } : {}),
      ...(existing?.layout ? { layout: existing.layout } : definition.templateId || definition.headline !== undefined || definition.subline !== undefined
        ? { layout: { templateId: definition.templateId ?? 'clean', headline: definition.headline ?? '', subline: definition.subline ?? '', productScale: 1, offsetX: 0, offsetY: 0, productRotation: 0, showShadow: true, showText: true, showFooter: true, updatedAt: new Date().toISOString(), warnings: [] } }
        : {}),
      ...(existing?.locked ? { locked: true } : {}),
      ...(existing?.strategy ? { strategy: existing.strategy } : {}),
      ...(existing?.aiCreative ? { aiCreative: true } : {}),
      ...(existing?.model ? { model: existing.model } : {}),
      ...(existing?.usage ? { usage: existing.usage } : {}),
      ...(existing?.background ? { background: existing.background } : {}),
      ...(existing?.customBackground ? { customBackground: existing.customBackground } : {}),
      ...(existing?.request ? { request: existing.request } : {}),
      ...(existing?.promptKind ? { promptKind: existing.promptKind } : {}),
      ...(existing?.review ? { review: existing.review } : {}),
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
        delete merged.sourceHash;
        delete merged.maskSourceHash;
        delete merged.maskKind;
        delete merged.maskCoverage;
        delete merged.maskSource;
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
  if (patch.sizes) project.sizes = patch.sizes;
  if (patch.customStoryboards !== undefined) project.customStoryboards = patch.customStoryboards;
  if (patch.skus || patch.heroSkuId !== undefined || patch.assetPlan || patch.sizes || patch.customStoryboards !== undefined) rebuildAssets(project);
  // 更换来源/封面后旧合体图不再能证明商品身份；保留文件但要求重新合成。
  if (patch.skus) markCompositesStale(project);
  project.schemaVersion = PROJECT_SCHEMA_VERSION;
}


/** 合体图绑定的商品层哈希一旦与当前 SKU 不一致，就只标记需重新合成，不删除历史文件。 */
export function markCompositesStale(project: Project): void {
  for (const composite of project.composites ?? []) {
    const stale = composite.items.some((item) => {
      const sku = project.skus.find((candidate) => candidate.id === item.skuId);
      return !sku || sku.maskStatus !== 'confirmed' || !sku.productLayerPath || sku.productLayerHash !== item.productLayerHash;
    });
    if (stale) composite.stale = true;
  }
}

function backfillLayout(asset: Asset): boolean {
  if (!asset.layout) return false;
  let changed = false;
  if (typeof asset.layout.productRotation !== 'number') { asset.layout.productRotation = 0; changed = true; }
  if (typeof asset.layout.showShadow !== 'boolean') { asset.layout.showShadow = true; changed = true; }
  if (typeof asset.layout.showText !== 'boolean') { asset.layout.showText = true; changed = true; }
  if (typeof asset.layout.showFooter !== 'boolean') { asset.layout.showFooter = true; changed = true; }
  return changed;
}
export function migrateProject(input: Project): { project: Project; changed: boolean } {
  const needsMigration = input.schemaVersion !== PROJECT_SCHEMA_VERSION
    || !Array.isArray(input.skus) || !input.skus.length
    || !input.assetPlan || !input.heroSkuId
    || !input.automationMode || !input.consistencyMode || !Array.isArray(input.lockedFields)
    || !Array.isArray(input.composites) || !input.sizes || !Array.isArray(input.customStoryboards)
    || !Array.isArray(input.removedAssetIds) || !Array.isArray(input.history)
    || input.assets.some((asset) => !Array.isArray(asset.skuIds))
    || input.assets.some((asset) => !!asset.layout && (typeof asset.layout.productRotation !== 'number'
      || typeof asset.layout.showShadow !== 'boolean'
      || typeof asset.layout.showText !== 'boolean'
      || typeof asset.layout.showFooter !== 'boolean'))
    || !input.usage || !Number.isFinite(input.usage.successfulImages)
    || input.skus.some((sku) => sku.maskStatus === 'confirmed' && !sku.productLayerPath)
    || input.skus.some((sku) => sku.maskKind !== undefined && !['alpha', 'white-background', 'auto-edge', 'local-rembg', 'local-birefnet', 'local-sam'].includes(sku.maskKind))
    || input.skus.some((sku) => sku.maskCoverage !== undefined && (!Number.isFinite(sku.maskCoverage) || sku.maskCoverage < 0 || sku.maskCoverage > 1))
    || input.skus.some((sku) => sku.maskSource !== undefined && !['auto', 'manual', 'local-model'].includes(sku.maskSource));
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
      if (sku.maskStatus === 'confirmed' && !sku.productLayerPath) sku.maskStatus = 'needs-review';
      if (sku.maskKind !== undefined && !['alpha', 'white-background', 'auto-edge', 'local-rembg', 'local-birefnet', 'local-sam'].includes(sku.maskKind)) delete sku.maskKind;
      if (sku.maskCoverage !== undefined && (!Number.isFinite(sku.maskCoverage) || sku.maskCoverage < 0 || sku.maskCoverage > 1)) delete sku.maskCoverage;
      if (sku.maskSource !== undefined && !['auto', 'manual', 'local-model'].includes(sku.maskSource)) delete sku.maskSource;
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
  project.lockedFields = Array.isArray(project.lockedFields)
    ? project.lockedFields.filter((field) => ['copy', 'name', 'brief', 'title', 'subline', 'layout', 'palette', 'font', 'layers', 'analysis', 'storyboard'].includes(field))
    : [...DEFAULT_LOCKED_FIELDS];
  // 轻量定制的一句话需求是创意方向，不是商品事实；旧项目补齐为空字符串。
  if (typeof project.brief.request !== 'string') project.brief.request = '';
  project.usage ??= { imageCalls: 0, successfulImages: 0, visionCalls: 0, totalTokens: 0 };
  if (!Number.isFinite(project.usage.successfulImages)) {
    project.usage.successfulImages = project.assets.filter((asset) => asset.status === 'completed').length;
  }
  project.composites = Array.isArray(project.composites) ? project.composites : [];
  project.sizes ??= { main: '1:1', detail: '3:4', sku: '1:1' };
  project.customStoryboards = Array.isArray(project.customStoryboards) ? project.customStoryboards : [];
  project.removedAssetIds = Array.isArray(project.removedAssetIds) ? project.removedAssetIds : [];
  project.history = Array.isArray(project.history) ? project.history.slice(-30) : [];
  project.assets.forEach(backfillLayout);
  if (project.heroAnchor && !project.assets.some((asset) => asset.id === project.heroAnchor!.assetId)) {
    delete project.heroAnchor;
  }
  for (const asset of project.assets) {
    if (!Array.isArray(asset.skuIds)) asset.skuIds = [project.heroSkuId];
    // 旧版 AI 产物没有策略标记，按历史 provider 补上，避免被误认为严格一致图。
    if (!asset.strategy && asset.provider.startsWith('ai:')) {
      asset.strategy = 'ai-creative';
      asset.aiCreative = true;
      asset.model ??= asset.provider.slice(3) || undefined;
    }
  }
  project.schemaVersion = PROJECT_SCHEMA_VERSION;
  rebuildAssets(project);
  markCompositesStale(project);
  return { project, changed: true };
}
