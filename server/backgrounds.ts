import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { BadRequestError, ConflictError } from './errors.ts';
import type { ProjectStore } from './store.ts';
import { NotFoundError } from './store.ts';
import type { Project } from './types.ts';

function assertAssetEditable(project: Project, assetId: string) {
  if (project.status === 'generating') throw new ConflictError('项目正在生成，请稍后再更换背景');
  const asset = project.assets.find((item) => item.id === assetId);
  if (!asset) throw new NotFoundError('素材不存在');
  if (asset.locked) throw new ConflictError('该素材已锁定，请先解锁再更换背景');
  if ((asset.strategy ?? project.consistencyMode) === 'ai-creative') {
    throw new BadRequestError('AI 创意图不能使用自定义背景；请先把素材切回「严格一致」');
  }
  return asset;
}

/** 上传背景只是本地文件操作：按素材尺寸裁切，不请求任何图像模型。 */
export async function saveCustomBackground(store: ProjectStore, projectId: string, assetId: string, buffer: Buffer): Promise<void> {
  if (!buffer.length) throw new BadRequestError('请上传 JPG、PNG 或 WebP 背景图');
  const metadata = await sharp(buffer, { limitInputPixels: 40_000_000 }).metadata();
  if (metadata.format !== 'jpeg' && metadata.format !== 'png' && metadata.format !== 'webp') {
    throw new BadRequestError('背景图必须是 JPG、PNG 或 WebP');
  }
  const project = await store.get(projectId);
  const asset = assertAssetEditable(project, assetId);
  const diskPath = store.customBackgroundDiskPath(projectId, assetId);
  await mkdir(path.dirname(diskPath), { recursive: true });
  const info = await sharp(buffer, { limitInputPixels: 40_000_000 })
    .rotate()
    .resize(asset.width, asset.height, { fit: 'cover', position: 'centre' })
    .jpeg({ quality: 90, mozjpeg: true })
    .toFile(diskPath);
  const url = '/data/projects/' + projectId + '/backgrounds/' + path.basename(diskPath);
  await store.update(projectId, (latest) => {
    const target = latest.assets.find((item) => item.id === assetId)!;
    target.customBackground = { url, width: info.width, height: info.height, uploadedAt: new Date().toISOString() };
  });
}

export async function removeCustomBackground(store: ProjectStore, projectId: string, assetId: string): Promise<void> {
  const project = await store.get(projectId);
  assertAssetEditable(project, assetId);
  await store.update(projectId, (latest) => {
    const target = latest.assets.find((item) => item.id === assetId)!;
    delete target.customBackground;
  });
  await rm(store.customBackgroundDiskPath(projectId, assetId), { force: true });
}

export function customBackgroundFile(store: ProjectStore, project: Project, assetId: string): string {
  const asset = project.assets.find((item) => item.id === assetId);
  if (!asset?.customBackground) throw new NotFoundError('尚未上传自定义背景');
  const diskPath = store.customBackgroundDiskPath(project.id, assetId);
  if (!existsSync(diskPath)) throw new NotFoundError('自定义背景文件不存在');
  return diskPath;
}