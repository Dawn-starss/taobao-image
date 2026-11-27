import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { BadRequestError } from './errors.ts';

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

type AutoMaskKind = 'alpha' | 'white-background' | 'auto-edge';

function channelMedian(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]
    : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

function pixelColorDistance(data: Buffer, index: number, background: readonly [number, number, number]): number {
  const offset = index * 4;
  const red = data[offset] - background[0];
  const green = data[offset + 1] - background[1];
  const blue = data[offset + 2] - background[2];
  return Math.sqrt((red * red + green * green + blue * blue) / 3);
}

/**
 * 用四边框像素的中位数估计背景色，并根据边框自身的颜色离散程度确定容差。
 * 这样纯色、浅色和一般彩色背景都能走同一条本地路径，而不是只识别白底。
 */
function estimateBorderBackground(data: Buffer, width: number, height: number): {
  color: [number, number, number];
  tolerance: number;
} {
  const reds: number[] = [];
  const greens: number[] = [];
  const blues: number[] = [];
  const border: number[] = [];
  const add = (x: number, y: number) => {
    const index = y * width + x;
    const offset = index * 4;
    reds.push(data[offset]);
    greens.push(data[offset + 1]);
    blues.push(data[offset + 2]);
    border.push(index);
  };
  for (let x = 0; x < width; x += 1) {
    add(x, 0);
    add(x, height - 1);
  }
  for (let y = 1; y < height - 1; y += 1) {
    add(0, y);
    add(width - 1, y);
  }

  const color: [number, number, number] = [channelMedian(reds), channelMedian(greens), channelMedian(blues)];
  const distances = border.map((index) => pixelColorDistance(data, index, color));
  const center = channelMedian(distances);
  const deviations = distances.map((distance) => Math.abs(distance - center));
  const mad = channelMedian(deviations);
  const tolerance = Math.max(8, Math.min(40, Math.round(center + Math.max(4, mad * 3))));
  return { color, tolerance };
}

function isNearWhite(color: readonly [number, number, number]): boolean {
  const minimum = Math.min(...color);
  const maximum = Math.max(...color);
  return minimum >= 244 && maximum - minimum <= 16;
}

/**
 * 生成蒙版候选：透明 PNG 直接复用 Alpha；其他图片用四边框背景估计、边界泛洪、
 * 最大前景连通域和孔洞填充完成本地抠图，最后轻微羽化边缘。
 * 返回的 PNG 为灰度图：白色=保留，黑色=透明。不会写入磁盘，也不会改动原图。
 */
export async function autoMask(sourcePath: string): Promise<{
  png: Buffer; width: number; height: number; coverage: number; kind: AutoMaskKind;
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

  let kind: AutoMaskKind = 'auto-edge';
  let kept = 0;
  if (hasAlpha && transparent > total * 0.01) {
    kind = 'alpha';
    for (let index = 0; index < total; index += 1) {
      const alpha = data[index * 4 + 3];
      keep[index] = alpha;
      if (alpha > 127) kept += 1;
    }
  } else {
    const { color, tolerance } = estimateBorderBackground(data, width, height);
    kind = isNearWhite(color) ? 'white-background' : 'auto-edge';

    // 只把与图像边界连通、且颜色接近背景估计的像素视为背景。
    const background = new Uint8Array(total);
    const floodQueue = new Int32Array(total);
    let floodHead = 0;
    let floodTail = 0;
    const seedBackground = (index: number) => {
      if (background[index] === 0 && pixelColorDistance(data, index, color) <= tolerance) {
        background[index] = 1;
        floodQueue[floodTail] = index;
        floodTail += 1;
      }
    };
    for (let x = 0; x < width; x += 1) {
      seedBackground(x);
      seedBackground((height - 1) * width + x);
    }
    for (let y = 1; y < height - 1; y += 1) {
      seedBackground(y * width);
      seedBackground(y * width + width - 1);
    }

    const visitFloodNeighbor = (index: number) => {
      if (background[index] === 0 && pixelColorDistance(data, index, color) <= tolerance) {
        background[index] = 1;
        floodQueue[floodTail] = index;
        floodTail += 1;
      }
    };
    while (floodHead < floodTail) {
      const index = floodQueue[floodHead];
      floodHead += 1;
      const x = index % width;
      const y = Math.floor(index / width);
      if (x > 0) visitFloodNeighbor(index - 1);
      if (x + 1 < width) visitFloodNeighbor(index + 1);
      if (y > 0) visitFloodNeighbor(index - width);
      if (y + 1 < height) visitFloodNeighbor(index + width);
    }

    // 背景泛洪后，保留最大的前景连通域，去掉孤立噪点或碎屑。
    const visited = new Uint8Array(total);
    const componentQueue = floodQueue;
    let largestSize = 0;
    let largestSeed = -1;
    for (let start = 0; start < total; start += 1) {
      if (background[start] || visited[start]) continue;
      let head = 0;
      let tail = 0;
      let size = 0;
      componentQueue[tail] = start;
      tail += 1;
      visited[start] = 1;
      while (head < tail) {
        const index = componentQueue[head];
        head += 1;
        size += 1;
        const x = index % width;
        const y = Math.floor(index / width);
        const visit = (neighbor: number) => {
          if (!background[neighbor] && !visited[neighbor]) {
            visited[neighbor] = 1;
            componentQueue[tail] = neighbor;
            tail += 1;
          }
        };
        if (x > 0) visit(index - 1);
        if (x + 1 < width) visit(index + 1);
        if (y > 0) visit(index - width);
        if (y + 1 < height) visit(index + width);
      }
      if (size > largestSize) {
        largestSize = size;
        largestSeed = start;
      }
    }

    if (largestSeed >= 0) {
      let head = 0;
      let tail = 0;
      componentQueue[tail] = largestSeed;
      tail += 1;
      keep[largestSeed] = 255;
      while (head < tail) {
        const index = componentQueue[head];
        head += 1;
        const x = index % width;
        const y = Math.floor(index / width);
        const visit = (neighbor: number) => {
          if (!background[neighbor] && keep[neighbor] === 0) {
            keep[neighbor] = 255;
            componentQueue[tail] = neighbor;
            tail += 1;
          }
        };
        if (x > 0) visit(index - 1);
        if (x + 1 < width) visit(index + 1);
        if (y > 0) visit(index - width);
        if (y + 1 < height) visit(index + width);
      }
    }

    // 填充最大连通域内部未与图像边界连通的孔洞。
    visited.fill(0);
    const exterior = visited;
    let exteriorHead = 0;
    let exteriorTail = 0;
    const seedExterior = (index: number) => {
      if (keep[index] === 0 && exterior[index] === 0) {
        exterior[index] = 1;
        componentQueue[exteriorTail] = index;
        exteriorTail += 1;
      }
    };
    for (let x = 0; x < width; x += 1) {
      seedExterior(x);
      seedExterior((height - 1) * width + x);
    }
    for (let y = 1; y < height - 1; y += 1) {
      seedExterior(y * width);
      seedExterior(y * width + width - 1);
    }
    while (exteriorHead < exteriorTail) {
      const index = componentQueue[exteriorHead];
      exteriorHead += 1;
      const x = index % width;
      const y = Math.floor(index / width);
      const visit = (neighbor: number) => {
        if (keep[neighbor] === 0 && exterior[neighbor] === 0) {
          exterior[neighbor] = 1;
          componentQueue[exteriorTail] = neighbor;
          exteriorTail += 1;
        }
      };
      if (x > 0) visit(index - 1);
      if (x + 1 < width) visit(index + 1);
      if (y > 0) visit(index - width);
      if (y + 1 < height) visit(index + width);
    }
    for (let index = 0; index < total; index += 1) {
      if (keep[index] === 0 && exterior[index] === 0) keep[index] = 255;
      if (keep[index] > 127) kept += 1;
    }
  }

  const rawMask = sharp(keep, { raw: { width, height, channels: 1 } });
  const softened = kind === 'alpha'
    ? await rawMask.png().toBuffer()
    : await rawMask.blur(Math.max(0.6, Math.min(1.1, Math.min(width, height) / 500))).png().toBuffer();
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
    const maskMeta = await sharp(input.maskPng).metadata();
    if (maskMeta.width !== width || maskMeta.height !== height) {
      throw new BadRequestError('蒙版尺寸与商品原图不一致，请重新保存匹配尺寸的蒙版');
    }
    alpha = await sharp(input.maskPng).greyscale().raw().toBuffer();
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

export async function validateMaskPng(buffer: Buffer): Promise<{ width: number; height: number; coverage: number }> {
  let meta;
  try {
    meta = await sharp(buffer, { limitInputPixels: LIMIT_INPUT_PIXELS }).metadata();
  } catch {
    throw new BadRequestError('蒙版文件不是有效的 PNG 图片');
  }
  if (meta.format !== 'png') throw new BadRequestError('蒙版必须是 PNG 图片');
  if (!meta.width || !meta.height || meta.width < 8 || meta.height < 8) throw new BadRequestError('蒙版尺寸过小');
  if (meta.width > 8192 || meta.height > 8192) throw new BadRequestError('蒙版尺寸过大');
  const { data } = await sharp(buffer).greyscale().raw().toBuffer({ resolveWithObject: true });
  let min = 255;
  let max = 0;
  let kept = 0;
  for (const value of data) {
    if (value < min) min = value;
    if (value > max) max = value;
    if (value > 127) kept += 1;
  }
  const coverage = data.length ? kept / data.length : 0;
  if (min === max) throw new BadRequestError('蒙版不能为全白或全黑，请先分割或擦出商品区域');
  if (coverage <= 0.001 || coverage >= 0.999) throw new BadRequestError('蒙版保留区域过小或接近整图，请人工检查后再保存');
  return { width: meta.width, height: meta.height, coverage };
}
