import { existsSync, readFileSync } from 'node:fs';
import { analyzeProductPixels } from './analysis.ts';
import { ConflictError } from './errors.ts';
import { confirmSkuMask, saveSkuMask } from './masks.ts';
import { autoMask, orientedSource, sha256 } from './productLayer.ts';
import { resolveSkuSource } from './project.ts';
import type { ProjectStore } from './store.ts';
import type { Project, SkuMaskKind, SkuMaskSource } from './types.ts';

export const SAFE_MASK_COVERAGE_MIN = 0.002;
export const SAFE_MASK_COVERAGE_MAX = 0.98;

export interface PreparedMaskSummary {
  skuId: string;
  skuName: string;
  status: 'confirmed' | 'needs-review';
  kind?: SkuMaskKind;
  coverage?: number;
  sourceImageId?: string;
  maskHash?: string;
  productLayerHash?: string;
  reason?: string;
}

export interface PrepareProjectResult {
  project: Project;
  masks: PreparedMaskSummary[];
}

function isSafeCoverage(coverage: number): boolean {
  return Number.isFinite(coverage) && coverage >= SAFE_MASK_COVERAGE_MIN && coverage <= SAFE_MASK_COVERAGE_MAX;
}

function unsafeCoverageReason(coverage: number): string {
  if (coverage < SAFE_MASK_COVERAGE_MIN) return '自动蒙版覆盖率过低，商品可能接近空蒙版，请人工检查';
  if (coverage > SAFE_MASK_COVERAGE_MAX) return '自动蒙版覆盖率过高，可能没有分离背景，请人工检查';
  return '自动蒙版覆盖率不在安全范围内，请人工检查';
}

async function confirmedLayerIsCurrent(store: ProjectStore, projectId: string, sku: Project['skus'][number], sourceHash: string): Promise<boolean> {
  if (sku.maskStatus !== 'confirmed' || !sku.productLayerPath || sku.sourceHash !== sourceHash) return false;
  const layerPath = store.productLayerDiskPath(projectId, sku.id);
  if (!existsSync(layerPath)) return false;
  const actualHash = sha256(readFileSync(layerPath));
  if (sku.productLayerHash && sku.productLayerHash !== actualHash) return false;
  if (!sku.productLayerHash) {
    await store.update(projectId, (latest) => {
      const target = latest.skus.find((item) => item.id === sku.id);
      if (target) {
        target.productLayerHash = actualHash;
        target.maskSourceHash ??= sourceHash;
      }
    });
  }
  return true;
}

async function savedMaskIsCurrent(store: ProjectStore, projectId: string, sku: Project['skus'][number], sourceHash: string): Promise<boolean> {
  if (!sku.maskPath || sku.maskSourceHash !== sourceHash || !sku.maskHash) return false;
  const maskPath = store.maskDiskPath(projectId, sku.id);
  return existsSync(maskPath) && sha256(readFileSync(maskPath)) === sku.maskHash;
}

function summaryFor(project: Project, skuId: string, reason?: string): PreparedMaskSummary {
  const sku = project.skus.find((item) => item.id === skuId)!;
  return {
    skuId: sku.id,
    skuName: sku.name,
    status: sku.maskStatus === 'confirmed' ? 'confirmed' : 'needs-review',
    ...(sku.maskKind ? { kind: sku.maskKind } : {}),
    ...(typeof sku.maskCoverage === 'number' ? { coverage: sku.maskCoverage } : {}),
    ...(sku.coverImageId ? { sourceImageId: sku.coverImageId } : {}),
    ...(sku.maskHash ? { maskHash: sku.maskHash } : {}),
    ...(sku.productLayerHash ? { productLayerHash: sku.productLayerHash } : {}),
    ...(sku.maskStatus !== 'confirmed' && reason ? { reason } : {}),
  };
}

/** 全本地准备流程：补齐全量像素分析，并为每个 SKU 自动生成、落盘、按安全覆盖率确认商品层。 */
export async function prepareProject(store: ProjectStore, projectId: string): Promise<PrepareProjectResult> {
  const initial = await store.get(projectId);
  if (initial.status === 'generating') throw new ConflictError('项目正在生成，请稍后再准备蒙版');

  const analysis: NonNullable<Project['analysis']> = {};
  for (const source of initial.sourceImages) {
    analysis[source.id] = await analyzeProductPixels(source, store.sourcePath(initial, source));
  }

  const reasons = new Map<string, string>();
  for (const initialSku of initial.skus) {
    let saved = false;
    try {
      const latest = await store.get(projectId);
      if (latest.status === 'generating') throw new ConflictError('项目正在生成，请稍后再准备蒙版');
      const sku = latest.skus.find((item) => item.id === initialSku.id) ?? initialSku;
      const source = resolveSkuSource(latest, sku);
      const oriented = await orientedSource(store.sourcePath(latest, source));
      const sourceHash = sha256(oriented.png);

      if (await confirmedLayerIsCurrent(store, projectId, sku, sourceHash)) continue;

      if (await savedMaskIsCurrent(store, projectId, sku, sourceHash)) {
        if (sku.maskStatus === 'confirmed') {
          await confirmSkuMask(store, projectId, sku.id);
          continue;
        }
        if (sku.maskSource === 'manual') {
          reasons.set(sku.id, '已保留人工蒙版，等待确认商品层');
          continue;
        }
        if (typeof sku.maskCoverage === 'number' && isSafeCoverage(sku.maskCoverage)) {
          await confirmSkuMask(store, projectId, sku.id);
          continue;
        }
        reasons.set(sku.id, typeof sku.maskCoverage === 'number' ? unsafeCoverageReason(sku.maskCoverage) : '已保留自动蒙版，等待人工确认');
        continue;
      }

      const mask = await autoMask(store.sourcePath(latest, source));
      await saveSkuMask(store, projectId, sku.id, mask.png, {
        kind: mask.kind,
        coverage: mask.coverage,
        source: 'auto',
      });
      saved = true;
      if (isSafeCoverage(mask.coverage)) await confirmSkuMask(store, projectId, sku.id);
      else reasons.set(sku.id, unsafeCoverageReason(mask.coverage));
    } catch (error) {
      if (error instanceof ConflictError) throw error;
      const message = error instanceof Error ? error.message : '自动蒙版生成失败';
      reasons.set(initialSku.id, message);
      if (!saved) {
        await store.update(projectId, (latest) => {
          const sku = latest.skus.find((item) => item.id === initialSku.id);
          if (!sku) return;
          sku.maskStatus = 'needs-review';
          delete sku.maskPath;
          delete sku.maskHash;
          delete sku.productLayerPath;
          delete sku.productLayerHash;
          delete sku.sourceHash;
          delete sku.maskSourceHash;
          delete sku.maskKind;
          delete sku.maskCoverage;
          delete sku.maskSource;
          sku.maskUpdatedAt = new Date().toISOString();
        });
      }
    }
  }

  const project = await store.update(projectId, (latest) => {
    latest.analysis = analysis;
    return latest;
  });
  return {
    project,
    masks: project.skus.map((sku) => summaryFor(project, sku.id, reasons.get(sku.id))),
  };
}
