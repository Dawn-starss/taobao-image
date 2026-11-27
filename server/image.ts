import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { buildFrame, checkText, defaultTemplateFor, normalizeLayout, textSvg } from './layout.ts';
import type { AssetLayout, LayoutOverride } from './layout.ts';
import type { Asset, Brief } from './types.ts';

const ROLE_ORDER = ['白底主图', '场景主图', '卖点主图', '细节主图', '信任主图', '首屏海报', '核心卖点', '细节展示', '场景搭配', '规格说明', '购买保障'];

interface OfflineRenderInput {
  productPath: string;
  outputPath: string;
  asset: Asset;
  brief: Brief;
  headline: string;
  subline: string;
  layoutOverride?: LayoutOverride & Partial<AssetLayout>;
}

export interface OfflineRenderResult { layout: AssetLayout }

function svg(width: number, height: number, body: string): Buffer {
  return Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height
    + '" viewBox="0 0 ' + width + ' ' + height + '">' + body + '</svg>');
}

async function placeProduct(productPath: string, boxWidth: number, boxHeight: number) {
  const { data, info } = await sharp(productPath, { limitInputPixels: 40_000_000 }).rotate()
    .resize(boxWidth, boxHeight, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png().toBuffer({ resolveWithObject: true });
  return { input: data, width: info.width, height: info.height };
}

function shadowSvg(width: number, height: number, cx: number, cy: number, rx: number, ry: number): Buffer {
  return svg(width, height,
    '<defs><filter id="s" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="14"/></filter></defs>'
    + '<ellipse cx="' + cx + '" cy="' + cy + '" rx="' + rx + '" ry="' + ry + '" fill="#000000" opacity="0.22" filter="url(#s)"/>');
}

/** 商品大于画布或位移越界时按可视区域裁剪，保证 Sharp 合成不越界。 */
async function cropToCanvas(input: Buffer, width: number, height: number, left: number, top: number,
  canvasWidth: number, canvasHeight: number): Promise<{ input: Buffer; left: number; top: number } | null> {
  const visibleLeft = Math.max(0, left);
  const visibleTop = Math.max(0, top);
  const visibleRight = Math.min(canvasWidth, left + width);
  const visibleBottom = Math.min(canvasHeight, top + height);
  if (visibleRight <= visibleLeft || visibleBottom <= visibleTop) return null;
  if (visibleLeft === left && visibleTop === top && visibleRight === left + width && visibleBottom === top + height) {
    return { input, left, top };
  }
  const cropped = await sharp(input).extract({
    left: visibleLeft - left, top: visibleTop - top,
    width: visibleRight - visibleLeft, height: visibleBottom - visibleTop,
  }).png().toBuffer();
  return { input: cropped, left: visibleLeft, top: visibleTop };
}

/**
 * 严格一致的本地分层合成：背景 → 独立阴影 → 锁定商品层（原图 RGB + Alpha）→ SVG 文字。
 * 不调用任何图像模型，商品层只做缩放/平移（必要时裁剪），不重新着色或重绘。
 */
export async function renderOfflineAsset(input: OfflineRenderInput): Promise<OfflineRenderResult> {
  const { asset, brief, productPath, outputPath } = input;
  const p = buildFrame({
    templateId: asset.layout?.templateId ?? defaultTemplateFor(asset),
    width: asset.width,
    height: asset.height,
    paletteIndex: Math.max(0, ROLE_ORDER.indexOf(asset.role)),
  });
  const layout = normalizeLayout(
    { ...asset.layout, ...input.layoutOverride },
    defaultTemplateFor(asset),
    input.headline,
    input.subline,
  );
  const frame = p.templateId === layout.templateId ? p : buildFrame({
    templateId: layout.templateId,
    width: asset.width,
    height: asset.height,
    paletteIndex: Math.max(0, ROLE_ORDER.indexOf(asset.role)),
  });

  const headline = checkText(layout.headline, frame.headline.units, frame.headline.size, frame.headline.lines);
  const subline = checkText(layout.subline, frame.subline.units, frame.subline.size, frame.subline.lines);
  const warnings: string[] = [];
  if (headline.truncated) warnings.push('标题超出文字安全区，已截断，请缩短后再重排');
  if (subline.truncated) warnings.push('副标题超出文字安全区，已截断，请缩短后再重排');

  const scale = layout.productScale;
  const boxWidth = Math.max(80, Math.round(frame.productBox.w * scale));
  const boxHeight = Math.max(80, Math.round(frame.productBox.h * scale));
  const product = await placeProduct(productPath, boxWidth, boxHeight);
  const left = Math.round(frame.productBox.x + (frame.productBox.w - product.width) / 2 + layout.offsetX);
  const top = Math.round(frame.productBox.y + (frame.productBox.h - product.height) / 2 + layout.offsetY);

  const rx = Math.max(24, Math.round(product.width * 0.4));
  const ry = Math.max(10, Math.round(product.height * 0.05));
  const shadowCx = Math.round(left + product.width / 2);
  const shadowCy = Math.round(top + product.height - ry * 0.6);
  const shadow = shadowSvg(asset.width, asset.height, shadowCx, shadowCy, rx, ry);
  const clipping = left < 0 || top < 0 || left + product.width > asset.width || top + product.height > asset.height;
  if (clipping) warnings.push('商品超出画布，已按可视范围裁剪');
  const placed = await cropToCanvas(product.input, product.width, product.height, left, top, asset.width, asset.height);

  const text = svg(asset.width, asset.height,
    (headline.lines.length ? textSvg(headline.lines, frame.headline.x, frame.headline.y, frame.headline.size,
      frame.ink, Math.round(frame.headline.size * 1.4), frame.headline.weight, frame.headline.anchor) : '')
    + (subline.lines.length ? textSvg(subline.lines, frame.subline.x, frame.subline.y, frame.subline.size,
      frame.primary, Math.round(frame.subline.size * 1.5), 400, frame.subline.anchor) : '')
    + textSvg(['图片为商品展示与搭配参考｜规格以实际商品为准'], frame.footer.x, frame.footer.y,
      asset.width >= 800 ? 18 : 19, frame.muted, 24, 400, frame.footer.anchor));

  await mkdir(path.dirname(outputPath), { recursive: true });
  await sharp({ create: { width: asset.width, height: asset.height, channels: 4, background: frame.bgColor } })
    .composite([
      { input: svg(asset.width, asset.height, frame.background), left: 0, top: 0 },
      { input: shadow, left: 0, top: 0 },
      ...(placed ? [{ input: placed.input, left: placed.left, top: placed.top }] : []),
      { input: text, left: 0, top: 0 },
    ])
    .flatten({ background: frame.bgColor })
    .jpeg({ quality: 92, mozjpeg: true })
    .toFile(outputPath);

  return {
    layout: { ...layout, warnings, updatedAt: new Date().toISOString() },
  };
}
