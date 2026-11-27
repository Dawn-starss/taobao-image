import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { buildFrame, checkText, defaultTemplateFor, normalizeLayout, textSvg } from './layout.ts';
import type { AssetLayout, LayoutOverride } from './layout.ts';
import type { Asset, Brief, DesignDna, LayerName } from './types.ts';

const ROLE_ORDER = ['白底主图', '场景主图', '卖点主图', '细节主图', '信任主图', '首屏海报', '核心卖点', '细节展示', '场景搭配', '规格说明', '购买保障'];

interface OfflineRenderInput {
  productPath: string;
  outputPath: string;
  asset: Asset;
  brief: Brief;
  headline: string;
  subline: string;
  layoutOverride?: LayoutOverride & Partial<AssetLayout>;
  /** 设计 DNA 只决定背景/装饰/字体，绝不参与商品层着色。 */
  designDna?: DesignDna;
  /** 严格一致模式下模型只产出这张空背景；商品与文字仍由本地合成。 */
  backgroundPath?: string;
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

/** 只做用户明确要求的轻微旋转，旋转后仍使用原商品像素。 */
async function rotateProduct(product: { input: Buffer; width: number; height: number }, degrees: number) {
  if (!degrees) return product;
  const { data, info } = await sharp(product.input)
    .rotate(degrees, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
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
 * 严格一致的本地分层合成：背景 → 独立装饰 → 阴影 → 锁定商品层（原图 RGB + Alpha）→ SVG 文字。
 * 商品层只做缩放/平移/必要旋转，不重新着色或重绘；layerOrder 可调整装饰/商品/阴影/文字。
 */
export async function renderOfflineAsset(input: OfflineRenderInput): Promise<OfflineRenderResult> {
  const { asset, productPath, outputPath } = input;
  const layout = normalizeLayout(
    { ...asset.layout, ...input.layoutOverride },
    defaultTemplateFor(asset),
    input.headline,
    input.subline,
  );
  const whiteMain = asset.kind === 'main' && asset.role.includes('白底');
  const frame = buildFrame({
    templateId: layout.templateId,
    width: asset.width,
    height: asset.height,
    paletteIndex: Math.max(0, ROLE_ORDER.indexOf(asset.role)),
    // 白底主图保持语义上的白底；显式 palette 仍可手动覆盖，其他素材使用 DNA 主色。
    palette: layout.palette ?? (!whiteMain && input.designDna?.palette?.length === 4 ? input.designDna.palette : undefined),
    fontId: layout.fontId,
    accentColor: layout.accentColor,
    textColor: layout.textColor,
    decoration: layout.decoration,
  });

  const headline = checkText(layout.headline, frame.headline.units, frame.headline.size, frame.headline.lines);
  const subline = checkText(layout.subline, frame.subline.units, frame.subline.size, frame.subline.lines);
  const warnings: string[] = [];
  if (headline.truncated) warnings.push('标题超出文字安全区，已截断，请缩短后再重排');
  if (subline.truncated) warnings.push('副标题超出文字安全区，已截断，请缩短后再重排');

  const scale = layout.productScale;
  const boxWidth = Math.max(80, Math.round(frame.productBox.w * scale));
  const boxHeight = Math.max(80, Math.round(frame.productBox.h * scale));
  const placedProduct = await placeProduct(productPath, boxWidth, boxHeight);
  const product = await rotateProduct(placedProduct, layout.productRotation);
  const left = Math.round(frame.productBox.x + (frame.productBox.w - product.width) / 2 + layout.offsetX);
  const top = Math.round(frame.productBox.y + (frame.productBox.h - product.height) / 2 + layout.offsetY);

  const rx = Math.max(24, Math.round(product.width * 0.4));
  const ry = Math.max(10, Math.round(product.height * 0.05));
  const shadowCx = Math.round(left + product.width / 2);
  const shadowCy = Math.round(top + product.height - ry * 0.6);
  const shadow = layout.showShadow ? shadowSvg(asset.width, asset.height, shadowCx, shadowCy, rx, ry) : null;
  const clipping = left < 0 || top < 0 || left + product.width > asset.width || top + product.height > asset.height;
  if (clipping) warnings.push('商品超出画布，已按可视范围裁剪');
  const placed = await cropToCanvas(product.input, product.width, product.height, left, top, asset.width, asset.height);

  let background: Buffer | null = null;
  if (input.backgroundPath) {
    try {
      background = await sharp(input.backgroundPath, { limitInputPixels: 40_000_000 }).rotate()
        .resize(asset.width, asset.height, { fit: 'cover' })
        .jpeg({ quality: 92, mozjpeg: true }).toBuffer();
    } catch {
      warnings.push('背景读取失败，已回退本地模板背景');
    }
  }

  const textBody = (layout.showText
    ? (headline.lines.length ? textSvg(headline.lines, frame.headline.x, frame.headline.y, frame.headline.size,
      frame.ink, Math.round(frame.headline.size * 1.4), frame.headline.weight, frame.headline.anchor, layout.fontId) : '')
      + (subline.lines.length ? textSvg(subline.lines, frame.subline.x, frame.subline.y, frame.subline.size,
        frame.primary, Math.round(frame.subline.size * 1.5), 400, frame.subline.anchor, layout.fontId) : '')
    : '')
    + (layout.showFooter ? textSvg(['图片为商品展示与搭配参考｜规格以实际商品为准'], frame.footer.x, frame.footer.y,
      asset.width >= 800 ? 18 : 19, frame.muted, 24, 400, frame.footer.anchor, layout.fontId) : '');
  const text = svg(asset.width, asset.height, textBody);
  const decoration = svg(asset.width, asset.height, frame.decoration);
  const layers: Partial<Record<LayerName, Array<{ input: Buffer; left: number; top: number }>>> = {
    background: [{ input: background ?? svg(asset.width, asset.height, frame.background), left: 0, top: 0 }],
    decoration: frame.decoration ? [{ input: decoration, left: 0, top: 0 }] : [],
    shadow: shadow ? [{ input: shadow, left: 0, top: 0 }] : [],
    product: placed ? [{ input: placed.input, left: placed.left, top: placed.top }] : [],
    text: textBody ? [{ input: text, left: 0, top: 0 }] : [],
  };
  const order = layout.layerOrder ?? ['background', 'decoration', 'shadow', 'product', 'text'];

  await mkdir(path.dirname(outputPath), { recursive: true });
  await sharp({ create: { width: asset.width, height: asset.height, channels: 4, background: frame.bgColor } })
    .composite(order.flatMap((name) => layers[name] ?? []))
    .flatten({ background: frame.bgColor })
    .jpeg({ quality: 92, mozjpeg: true })
    .toFile(outputPath);

  return {
    layout: { ...layout, warnings, updatedAt: new Date().toISOString() },
  };
}
