import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { ProjectStore } from './store.ts';
import type { ProductPixelAnalysis, Project, UploadedImage } from './types.ts';

const LIMIT_INPUT_PIXELS = 40_000_000;
const ANALYSIS_EDGE = 512;
const TRANSPARENT_ALPHA = 16;
const FOREGROUND_ALPHA = 128;

type Rgb = readonly [number, number, number];

interface ColorBin {
  count: number;
  red: number;
  green: number;
  blue: number;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function channelMedian(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

function rgbAt(data: Buffer, index: number): Rgb {
  const offset = index * 4;
  return [data[offset], data[offset + 1], data[offset + 2]];
}

function colorDistance(left: Rgb, right: Rgb): number {
  const red = left[0] - right[0];
  const green = left[1] - right[1];
  const blue = left[2] - right[2];
  return Math.sqrt((red * red + green * green + blue * blue) / 3);
}

function toHex(color: Rgb): string {
  return '#' + color.map((channel) => Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, '0')).join('');
}

function luminance(color: Rgb): number {
  return (0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2]) / 255;
}

function saturation(color: Rgb): number {
  const maximum = Math.max(...color);
  const minimum = Math.min(...color);
  if (maximum === 0) return 0;
  return (maximum - minimum) / maximum;
}

/** 四角和四边都参与中位数估计，避免单个角上的商品或标注带偏背景。 */
function estimateBackground(data: Buffer, width: number, height: number): { color: Rgb; tolerance: number } {
  const reds: number[] = [];
  const greens: number[] = [];
  const blues: number[] = [];
  const border: number[] = [];
  const add = (x: number, y: number) => {
    const index = y * width + x;
    if (data[index * 4 + 3] < FOREGROUND_ALPHA) return;
    const color = rgbAt(data, index);
    reds.push(color[0]);
    greens.push(color[1]);
    blues.push(color[2]);
    border.push(index);
  };

  // 四角显式采样，边缘逐像素采样；分析图最长边不超过 512，成本有固定上限。
  const corners: Array<[number, number]> = [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1]];
  corners.forEach(([x, y]) => add(x, y));
  for (let x = 0; x < width; x += 1) {
    add(x, 0);
    add(x, height - 1);
  }
  for (let y = 1; y < height - 1; y += 1) {
    add(0, y);
    add(width - 1, y);
  }

  const color: Rgb = [channelMedian(reds), channelMedian(greens), channelMedian(blues)];
  const distances = border.map((index) => colorDistance(rgbAt(data, index), color));
  const center = channelMedian(distances);
  const mad = channelMedian(distances.map((distance) => Math.abs(distance - center)));
  return { color, tolerance: Math.max(10, Math.min(42, Math.round(center + Math.max(6, mad * 3)))) };
}

function backgroundType(color: Rgb, transparent: boolean): ProductPixelAnalysis['background']['type'] {
  if (transparent) return 'transparent';
  const minimum = Math.min(...color);
  const maximum = Math.max(...color);
  if (minimum >= 245 && maximum - minimum <= 12) return 'white';
  const lightness = luminance(color);
  if (lightness >= 0.72 && maximum - minimum <= 36) return 'light';
  if (lightness <= 0.28) return 'dark';
  return 'color';
}

function dominantColors(data: Buffer, width: number, height: number, foreground: Uint8Array): string[] {
  const bins = new Map<number, ColorBin>();
  let foregroundPixels = 0;
  for (let index = 0; index < width * height; index += 1) {
    if (!foreground[index]) continue;
    foregroundPixels += 1;
    const color = rgbAt(data, index);
    // 每通道 4 bit 量化：压缩内存和颜色长尾，同时保留商品主色差异。
    const key = ((color[0] >> 4) << 8) | ((color[1] >> 4) << 4) | (color[2] >> 4);
    const bin = bins.get(key) ?? { count: 0, red: 0, green: 0, blue: 0 };
    bin.count += 1;
    bin.red += color[0];
    bin.green += color[1];
    bin.blue += color[2];
    bins.set(key, bin);
  }

  const minimumCount = Math.max(1, Math.floor(foregroundPixels * 0.01));
  return [...bins.values()]
    .filter((bin) => bin.count >= minimumCount)
    .sort((left, right) => right.count - left.count
      || toHex([left.red / left.count, left.green / left.count, left.blue / left.count])
        .localeCompare(toHex([right.red / right.count, right.green / right.count, right.blue / right.count])))
    .slice(0, 5)
    .map((bin) => toHex([
      Math.floor(bin.red / bin.count / 16) * 16,
      Math.floor(bin.green / bin.count / 16) * 16,
      Math.floor(bin.blue / bin.count / 16) * 16,
    ]));
}

/**
 * 完全离线的商品像素分析。只读取 absolutePath 指向的本地图片，不请求视觉或网络 API。
 * 所有比例与统计量归一化到 0–1；对比度定义为商品前景亮度的总体标准差。
 */
export async function analyzeProductPixels(source: UploadedImage, absolutePath: string): Promise<ProductPixelAnalysis> {
  if (!path.isAbsolute(absolutePath)) throw new Error('商品像素分析需要本地图片的绝对路径');
  const input = await readFile(absolutePath);
  const sourceHash = createHash('sha256').update(input).digest('hex');
  const image = sharp(input, { limitInputPixels: LIMIT_INPUT_PIXELS }).rotate();
  const metadata = await image.clone().metadata();
  if (!metadata.width || !metadata.height) throw new Error('无法读取商品图片尺寸');
  const { data, info } = await image
    .resize(ANALYSIS_EDGE, ANALYSIS_EDGE, { fit: 'inside', withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const width = info.width;
  const height = info.height;
  const total = width * height;
  let transparentPixels = 0;
  for (let index = 0; index < total; index += 1) {
    if (data[index * 4 + 3] < TRANSPARENT_ALPHA) transparentPixels += 1;
  }
  const transparentRatio = transparentPixels / total;
  const transparent = transparentRatio >= 0.5;
  const background = estimateBackground(data, width, height);
  const foreground = new Uint8Array(total);
  let foregroundWeight = 0;

  for (let index = 0; index < total; index += 1) {
    const offset = index * 4;
    const alpha = data[offset + 3];
    if (alpha < TRANSPARENT_ALPHA) continue;
    if (transparent || colorDistance(rgbAt(data, index), background.color) > background.tolerance) {
      // 半透明抗锯齿边缘也按 Alpha 加权占比；主色统计仍只使用较实的前景像素。
      foregroundWeight += alpha / 255;
      if (alpha >= FOREGROUND_ALPHA) foreground[index] = 1;
    }
  }

  const foregroundIndices: number[] = [];
  for (let index = 0; index < total; index += 1) if (foreground[index]) foregroundIndices.push(index);
  // 极端图片没有可分离前景时，亮度等指标回退到所有可见像素，仍返回真实结构数据。
  const statisticIndices = foregroundIndices.length ? foregroundIndices : Array.from({ length: total }, (_, index) => index)
    .filter((index) => data[index * 4 + 3] >= FOREGROUND_ALPHA);
  let brightnessTotal = 0;
  let saturationTotal = 0;
  let brightnessSquaredTotal = 0;
  for (const index of statisticIndices) {
    const color = rgbAt(data, index);
    const lightness = luminance(color);
    brightnessTotal += lightness;
    saturationTotal += saturation(color);
    brightnessSquaredTotal += lightness * lightness;
  }
  const statisticCount = Math.max(1, statisticIndices.length);
  const brightness = brightnessTotal / statisticCount;
  const variance = Math.max(0, brightnessSquaredTotal / statisticCount - brightness * brightness);
  const occupancy = total ? foregroundWeight / total : 0;
  const backgroundHex = transparent ? '#000000' : toHex(background.color);

  return {
    sourceImageId: source.id,
    sourceHash,
    width: metadata.width,
    height: metadata.height,
    dominantColors: dominantColors(data, width, height, foreground),
    background: {
      type: backgroundType(background.color, transparent),
      hex: backgroundHex,
      ratio: round(clamp01(1 - occupancy)),
    },
    occupancy: round(clamp01(occupancy)),
    brightness: round(clamp01(brightness)),
    saturation: round(clamp01(saturationTotal / statisticCount)),
    contrast: round(clamp01(Math.sqrt(variance))),
    analyzedAt: new Date().toISOString(),
    note: '本地 Sharp 分析（无网络）：四角与边缘估计背景，前景按背景距离/Alpha 分离；主色为 4bit 量化；亮度、饱和度、对比度均归一化到 0–1。',
  };
}

/** 返回以 sourceImageId 为键的分析结果，不修改 project；dataRoot 与 app 的 DATA_DIR 约定一致。 */
export async function analyzeProjectPixels(
  project: Project,
  dataRoot = process.env.DATA_DIR ?? path.join(process.cwd(), 'data'),
): Promise<Record<string, ProductPixelAnalysis>> {
  const store = new ProjectStore(path.resolve(dataRoot));
  const entries = await Promise.all(project.sourceImages.map(async (source) => {
    const analysis = await analyzeProductPixels(source, store.sourcePath(project, source));
    return [source.id, analysis] as const;
  }));
  return Object.fromEntries(entries);
}
