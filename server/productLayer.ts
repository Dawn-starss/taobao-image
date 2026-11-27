import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const LIMIT_INPUT_PIXELS = 40_000_000;

export function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

export async function orientedSource(sourcePath: string): Promise<{ png: Buffer; width: number; height: number; hasAlpha: boolean }> {
  const png = await sharp(sourcePath, { limitInputPixels: LIMIT_INPUT_PIXELS }).rotate().png().toBuffer();
  const meta = await sharp(png).metadata();
  if (!meta.width || !meta.height) throw new Error('无法读取商品原图尺寸');
  return { png, width: meta.width, height: meta.height, hasAlpha: Boolean(meta.hasAlpha) };
}

/**
 * 生成蒙版候选：白色/浅色背景走亮度阈值，透明 PNG 直接复用 Alpha。
 * 返回的 PNG 为灰度图：白色=保留，黑色=透明。不会写入磁盘，也不会改动原图。
 */
export async function autoMask(sourcePath: string): Promise<{
  png: Buffer; width: number; height: number; coverage: number; kind: 'alpha' | 'white-background';
}> {
  const { png, width, height, hasAlpha } = await orientedSource(sourcePath);
  const { data } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const total = width * height;
  const keep = Buffer.alloc(total);
  let transparent = 0;
  if (hasAlpha) {
    for (let index = 0; index < total; index += 1) {
      if (data[index * 4 + 3] < 250) transparent += 1;
    }
  }
  let kind: 'alpha' | 'white-background' = 'white-background';
  let kept = 0;
  if (hasAlpha && transparent > total * 0.01) {
    kind = 'alpha';
    for (let index = 0; index < total; index += 1) {
      const alpha = data[index * 4 + 3];
      keep[index] = alpha;
      if (alpha > 127) kept += 1;
    }
  } else {
    for (let index = 0; index < total; index += 1) {
      const r = data[index * 4];
      const g = data[index * 4 + 1];
      const b = data[index * 4 + 2];
      const distance = Math.sqrt(((255 - r) ** 2 + (255 - g) ** 2 + (255 - b) ** 2) / 3);
      const value = Math.max(0, Math.min(255, Math.round((distance - 6) * (255 / 26))));
      keep[index] = value;
      if (value > 127) kept += 1;
    }
  }
  const softened = await sharp(keep, { raw: { width, height, channels: 1 } }).blur(0.8).png().toBuffer();
  return { png: softened, width, height, coverage: total ? kept / total : 0, kind };
}

/**
 * 不可变商品层 = 原图 RGB + 蒙版 Alpha。
 * 只补充 Alpha 通道，RGB 像素逐字节保留；透明 PNG 且未提供蒙版时直接沿用原图 Alpha。
 */
export async function buildProductLayer(input: { sourcePath: string; maskPng?: Buffer | null }): Promise<{
  png: Buffer; width: number; height: number; hash: string; maskKind: 'manual' | 'source-alpha' | 'full';
}> {
  const { png, width, height, hasAlpha } = await orientedSource(input.sourcePath);
  let alpha: Buffer;
  let maskKind: 'manual' | 'source-alpha' | 'full';
  if (input.maskPng) {
    alpha = await sharp(input.maskPng).resize(width, height, { fit: 'fill' }).greyscale().raw().toBuffer();
    maskKind = 'manual';
  } else if (hasAlpha) {
    alpha = await sharp(png).ensureAlpha().extractChannel('alpha').raw().toBuffer();
    maskKind = 'source-alpha';
  } else {
    alpha = Buffer.alloc(width * height, 255);
    maskKind = 'full';
  }
  const rgb = await sharp(png).removeAlpha().raw().toBuffer();
  const layer = await sharp(rgb, { raw: { width, height, channels: 3 } })
    .joinChannel(alpha, { raw: { width, height, channels: 1 } })
    .png().toBuffer();
  return { png: layer, width, height, hash: sha256(layer), maskKind };
}

export async function writePng(targetPath: string, png: Buffer): Promise<void> {
  await mkdir(path.dirname(targetPath), { recursive: true });
  await writeFile(targetPath, png);
}

export async function validateMaskPng(buffer: Buffer): Promise<{ width: number; height: number }> {
  let meta;
  try {
    meta = await sharp(buffer, { limitInputPixels: LIMIT_INPUT_PIXELS }).metadata();
  } catch {
    throw new Error('蒙版文件不是有效的 PNG 图片');
  }
  if (meta.format !== 'png') throw new Error('蒙版必须是 PNG 图片');
  if (!meta.width || !meta.height || meta.width < 8 || meta.height < 8) throw new Error('蒙版尺寸过小');
  if (meta.width > 8192 || meta.height > 8192) throw new Error('蒙版尺寸过大');
  return { width: meta.width, height: meta.height };
}
