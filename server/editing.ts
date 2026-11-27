import { randomUUID } from 'node:crypto';
import { BadRequestError } from './errors.ts';
import { rebuildAssets } from './project.ts';
import type { AssetKind, CustomStoryboardInput, EditHistoryEntry, Project } from './types.ts';

const HISTORY_LIMIT = 30;

export function recordHistory(project: Project, action: string, summary: string): void {
  const entry: EditHistoryEntry = {
    id: randomUUID(), at: new Date().toISOString(), action, summary,
    snapshot: structuredClone({
      assets: project.assets,
      copy: project.copy,
      creativePlan: project.creativePlan,
      analysis: project.analysis,
      customStoryboards: project.customStoryboards,
      removedAssetIds: project.removedAssetIds,
      sizes: project.sizes,
      lockedFields: project.lockedFields,
      skus: project.skus,
      brief: project.brief,
      name: project.name,
      heroSkuId: project.heroSkuId,
      automationMode: project.automationMode,
      consistencyMode: project.consistencyMode,
    }),
  };
  project.history = [entry, ...(project.history ?? [])].slice(0, HISTORY_LIMIT);
}

export function assertFieldsUnlocked(project: Project, ...fields: Project['lockedFields'][number][]): void {
  const locked = fields.filter((field) => project.lockedFields.includes(field));
  if (locked.length) throw new BadRequestError('以下字段已锁定，请先解锁再编辑：' + locked.join('、'));
}

export function addStoryboard(project: Project, input: Omit<CustomStoryboardInput, 'id'>): CustomStoryboardInput {
  project.customStoryboards ??= [];
  if (project.customStoryboards.length >= 40) throw new BadRequestError('自定义分镜最多 40 个');
  const sku = input.skuId ? project.skus.find((item) => item.id === input.skuId) : undefined;
  if (input.kind === 'sku' && !sku) throw new BadRequestError('自定义 SKU 分镜必须关联有效 SKU');
  if (input.kind !== 'sku' && !project.skus.length) throw new BadRequestError('请先添加商品 SKU');
  const storyboard: CustomStoryboardInput = {
    ...input,
    id: randomUUID(),
    role: input.role.trim() || '自定义分镜',
    templateId: input.templateId ?? 'clean',
    headline: input.headline ?? '',
    subline: input.subline ?? '',
  };
  recordHistory(project, 'add-storyboard', '新增分镜：' + storyboard.role);
  project.customStoryboards.push(storyboard);
  rebuildAssets(project);
  return storyboard;
}

/** storyboardId 可以是自定义分镜 ID，也可以是素材 ID（用于删除标准分镜）。 */
export function removeStoryboard(project: Project, storyboardId: string): void {
  project.customStoryboards ??= [];
  const asset = project.assets.find((item) => item.id === storyboardId);
  const custom = project.customStoryboards.find((item) => item.id === storyboardId);
  if (!asset && !custom) throw new BadRequestError('分镜不存在或已被删除');
  const targetId = custom?.id ?? asset?.customStoryboardId ?? asset?.id;
  if (!targetId) throw new BadRequestError('无法识别要删除的分镜');
  recordHistory(project, 'remove-storyboard', '删除分镜：' + (custom?.role ?? asset?.role ?? targetId));
  if (custom) project.customStoryboards = project.customStoryboards.filter((item) => item.id !== targetId);
  project.removedAssetIds = [...new Set([...(project.removedAssetIds ?? []), targetId])];
  rebuildAssets(project);
}

export function restoreHistory(project: Project, historyId: string): void {
  project.history ??= [];
  const index = project.history.findIndex((entry) => entry.id === historyId);
  if (index < 0) throw new BadRequestError('编辑历史不存在');
  const entry = project.history[index];
  recordHistory(project, 'restore-history', '恢复到：' + entry.summary);
  const snapshot = structuredClone(entry.snapshot);
  project.assets = snapshot.assets;
  project.copy = snapshot.copy;
  project.creativePlan = snapshot.creativePlan;
  if (snapshot.analysis !== undefined) project.analysis = snapshot.analysis;
  if (snapshot.customStoryboards !== undefined) project.customStoryboards = snapshot.customStoryboards;
  if (snapshot.removedAssetIds !== undefined) project.removedAssetIds = snapshot.removedAssetIds;
  if (snapshot.sizes !== undefined) project.sizes = snapshot.sizes;
  if (snapshot.lockedFields !== undefined) project.lockedFields = snapshot.lockedFields;
  if (snapshot.skus !== undefined) project.skus = snapshot.skus;
  if (snapshot.brief !== undefined) project.brief = snapshot.brief;
  if (snapshot.name !== undefined) project.name = snapshot.name;
  if (snapshot.heroSkuId !== undefined) project.heroSkuId = snapshot.heroSkuId;
  if (snapshot.automationMode !== undefined) project.automationMode = snapshot.automationMode;
  if (snapshot.consistencyMode !== undefined) project.consistencyMode = snapshot.consistencyMode;
  // 恢复被删除的标准/自定义分镜，同时避免随后重建时再次被 removedAssetIds 过滤。
  const restoredIds = new Set(project.assets.map((asset) => asset.customStoryboardId ?? asset.id));
  project.removedAssetIds = (project.removedAssetIds ?? []).filter((id) => !restoredIds.has(id));
  const customStoryboards = project.customStoryboards ??= [];
  for (const asset of project.assets) {
    if (asset.customStoryboardId && !customStoryboards.some((item) => item.id === asset.customStoryboardId)) {
      customStoryboards.push({
        id: asset.customStoryboardId, kind: asset.kind, role: asset.role,
        ...(asset.skuIds?.[0] ? { skuId: asset.skuIds[0] } : {}),
        templateId: asset.layout?.templateId ?? 'clean',
        headline: asset.layout?.headline ?? '', subline: asset.layout?.subline ?? '',
      });
    }
  }
}

export function storyboardKind(value: string): AssetKind {
  if (value === 'main' || value === 'detail' || value === 'sku') return value;
  throw new BadRequestError('分镜类型必须是 main、detail 或 sku');
}
