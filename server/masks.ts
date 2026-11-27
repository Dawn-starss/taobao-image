import { existsSync, readFileSync } from 'node:fs';
import { BadRequestError, ConflictError } from './errors.ts';
import { NotFoundError, type ProjectStore } from './store.ts';
import { autoMask, buildProductLayer, orientedSource, sha256, validateMaskPng, writePng } from './productLayer.ts';
import { markCompositesStale, resolveSkuSource } from './project.ts';
import type { Project, Sku, SkuMaskKind, SkuMaskSource } from './types.ts';

export interface SkuMaskMetadata {
  kind?: SkuMaskKind;
  coverage?: number;
  source?: SkuMaskSource;
}

export interface AutoMaskPayload {
  dataUrl: string;
  width: number;
  height: number;
  coverage: number;
  kind: 'alpha' | 'white-background' | 'auto-edge';
}

function findSku(project: Project, skuId: string): Sku {
  const sku = project.skus.find((item) => item.id === skuId);
  if (!sku) throw new NotFoundError('SKU 不存在');
  return sku;
}

function assertEditable(project: Project): void {
  if (project.status === 'generating') throw new ConflictError('项目正在生成，请稍后再编辑蒙版');
}

/** 自动生成草稿蒙版，只返回预览，不落盘；用户确认后再手工保存。 */
export async function autoSkuMask(store: ProjectStore, projectId: string, skuId: string): Promise<AutoMaskPayload> {
  const project = await store.get(projectId);
  assertEditable(project);
  const sku = findSku(project, skuId);
  const sourcePath = store.sourcePath(project, resolveSkuSource(project, sku));
  const mask = await autoMask(sourcePath);
  return {
    dataUrl: 'data:image/png;base64,' + mask.png.toString('base64'),
    width: mask.width,
    height: mask.height,
    coverage: mask.coverage,
    kind: mask.kind,
  };
}

/** 保存草稿蒙版：白色为保留，黑色为透明。状态回到待确认。 */
export async function saveSkuMask(
  store: ProjectStore,
  projectId: string,
  skuId: string,
  png: Buffer,
  metadata: SkuMaskMetadata = {},
): Promise<Project> {
  const project = await store.get(projectId);
  assertEditable(project);
  findSku(project, skuId);
  const size = await validateMaskPng(png);
  const sourcePath = store.sourcePath(project, resolveSkuSource(project, findSku(project, skuId)));
  const source = await orientedSource(sourcePath);
  if (size.width !== source.width || size.height !== source.height) {
    throw new BadRequestError('蒙版尺寸必须与商品原图一致（' + source.width + '×' + source.height + '），请重新导出蒙版');
  }
  const sourceHash = sha256(source.png);
  const diskPath = store.maskDiskPath(projectId, skuId);
  await writePng(diskPath, png);
  const maskUrl = '/data/projects/' + projectId + '/masks/' + diskPath.split(/[\\/]/).pop();
  return store.update(projectId, (latest) => {
    const target = findSku(latest, skuId);
    target.maskStatus = 'needs-review';
    target.maskPath = maskUrl;
    target.sourceHash = sourceHash;
    target.maskSourceHash = sourceHash;
    target.maskHash = sha256(png);
    target.maskUpdatedAt = new Date().toISOString();
    target.maskSource = metadata.source ?? 'manual';
    if (metadata.kind) target.maskKind = metadata.kind;
    else delete target.maskKind;
    target.maskCoverage = size.coverage;
    delete target.productLayerPath;
    delete target.productLayerHash;
  });
}

/** 确认蒙版并生成不可变商品层：只用原图 RGB + Alpha，不做任何重绘。 */
export async function confirmSkuMask(store: ProjectStore, projectId: string, skuId: string): Promise<Project> {
  const project = await store.get(projectId);
  assertEditable(project);
  const sku = findSku(project, skuId);
  const maskPath = store.maskDiskPath(projectId, skuId);
  if (!existsSync(maskPath)) throw new BadRequestError('请先保存蒙版，再确认商品层');
  const maskPng = readFileSync(maskPath);
  const maskSize = await validateMaskPng(maskPng);
  const sourcePath = store.sourcePath(project, resolveSkuSource(project, sku));
  const source = await orientedSource(sourcePath);
  if (maskSize.width !== source.width || maskSize.height !== source.height) {
    throw new BadRequestError('蒙版尺寸与商品原图不一致，请重新保存匹配尺寸的蒙版');
  }
  const layer = await buildProductLayer({ sourcePath, maskPng });
  const layerPath = store.productLayerDiskPath(projectId, skuId);
  await writePng(layerPath, layer.png);
  const maskUrl = '/data/projects/' + projectId + '/masks/' + maskPath.split(/[\\/]/).pop();
  const layerUrl = '/data/projects/' + projectId + '/product-layers/' + layerPath.split(/[\\/]/).pop();
  return store.update(projectId, (latest) => {
    const target = findSku(latest, skuId);
    target.maskStatus = 'confirmed';
    target.maskPath = maskUrl;
    target.maskHash = sha256(maskPng);
    target.sourceHash = sha256(source.png);
    target.productLayerPath = layerUrl;
    target.productLayerHash = layer.hash;
    target.maskUpdatedAt = new Date().toISOString();
    markCompositesStale(latest);
  });
}

/** 蒙版与商品层图片文件；项目记录失效后即使磁盘仍有旧文件也不再返回。 */
export function maskFile(store: ProjectStore, project: Project, skuId: string): string {
  const sku = findSku(project, skuId);
  if (!sku.maskPath) throw new NotFoundError('尚未保存蒙版');
  const file = store.maskDiskPath(project.id, skuId);
  if (!existsSync(file)) throw new NotFoundError('尚未保存蒙版');
  return file;
}

export function productLayerFile(store: ProjectStore, project: Project, skuId: string): string {
  const sku = findSku(project, skuId);
  if (sku.maskStatus !== 'confirmed' || !sku.productLayerPath) throw new NotFoundError('尚未确认商品层');
  const file = store.productLayerDiskPath(project.id, skuId);
  if (!existsSync(file)) throw new NotFoundError('尚未确认商品层');
  return file;
}
