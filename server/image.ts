import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { Asset, Brief } from './types.ts';

interface OfflineRenderInput {
  sourcePath: string;
  outputPath: string;
  asset: Asset;
  brief: Brief;
}

const palettes = [
  { bg: '#f6f1e8', primary: '#8b5e3c', accent: '#d9b98f', ink: '#2d2926', soft: '#fffdf8' },
  { bg: '#edf4f2', primary: '#276c63', accent: '#9bc8bb', ink: '#183d38', soft: '#f9fffd' },
  { bg: '#f5eff6', primary: '#78527f', accent: '#d2b4d8', ink: '#3c2942', soft: '#fff9ff' },
  { bg: '#eef2f8', primary: '#355e8c', accent: '#afc8e5', ink: '#1f3651', soft: '#fbfdff' },
  { bg: '#f8f1ee', primary: '#9a554b', accent: '#e0b4a9', ink: '#4c2d29', soft: '#fffaf8' },
  { bg: '#f2f3ed', primary: '#5e6d42', accent: '#bdc9a4', ink: '#323b25', soft: '#fdfff8' },
];

function xml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function wrap(value: string, maxUnits: number, maxLines: number): string[] {
  const lines: string[] = [];
  let line = '';
  let units = 0;
  for (const char of value.replace(/\s+/g, ' ').trim()) {
    const width = /[\x00-\xff]/.test(char) ? 0.55 : 1;
    if (units + width > maxUnits && line) {
      lines.push(line);
      line = '';
      units = 0;
      if (lines.length === maxLines) break;
    }
    line += char;
    units += width;
  }
  if (lines.length < maxLines && line) lines.push(line);
  return lines;
}

function text(value: string, x: number, y: number, size: number, color: string,
  maxUnits = 20, maxLines = 2, lineHeight = Math.round(size * 1.45), weight = 400,
  anchor: 'start' | 'middle' | 'end' = 'start'): string {
  const lines = wrap(value, maxUnits, maxLines);
  return `<text x="${x}" y="${y}" fill="${color}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif">${lines.map((line, index) => `<tspan x="${x}" dy="${index === 0 ? 0 : lineHeight}">${xml(line)}</tspan>`).join('')}</text>`;
}

function baseSvg(width: number, height: number, body: string): Buffer {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`);
}

async function sourceLayer(sourcePath: string, width: number, height: number,
  fit: 'contain' | 'cover'): Promise<Buffer> {
  return sharp(sourcePath, { limitInputPixels: 40_000_000 }).rotate()
    .resize(width, height, { fit, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png().toBuffer();
}

function commonFooter(width: number, height: number, color: string): string {
  return text('图片为商品展示与搭配参考｜规格以实际商品为准', width / 2, height - 34, 20, color, 42, 1, 26, 400, 'middle');
}

export async function renderOfflineAsset(input: OfflineRenderInput): Promise<void> {
  const { asset, brief, sourcePath, outputPath } = input;
  const index = Math.max(0, ['白底主图', '场景主图', '卖点主图', '细节主图', '信任主图', '首屏海报', '核心卖点', '细节展示', '场景搭配', '规格说明', '购买保障'].indexOf(asset.role));
  const p = palettes[index % palettes.length];
  const w = asset.width;
  const h = asset.height;
  const product = [brief.brand, brief.category].filter(Boolean).join(' ') || '商品展示';
  const style = brief.style || '简洁设计';
  const audience = brief.audience || '日常搭配';
  let base = '';
  let overlay = '';
  let image: { input: Buffer; left: number; top: number };

  if (asset.kind === 'sku') {
    base = `<rect width="800" height="800" fill="#ffffff"/><rect x="36" y="36" width="728" height="728" rx="24" fill="#faf9f7" stroke="#e8e4de"/>`;
    image = { input: await sourceLayer(sourcePath, 650, 550, 'contain'), left: 75, top: 62 };
    overlay = text(asset.name, 400, 674, 32, '#34312e', 24, 1, 44, 600, 'middle') +
      text('单款独立展示｜颜色与规格以下单选项为准', 400, 720, 20, '#77736e', 30, 1, 28, 400, 'middle');
  } else if (asset.role === '白底主图') {
    base = `<rect width="800" height="800" fill="#ffffff"/><rect x="36" y="36" width="728" height="728" rx="24" fill="none" stroke="#eceae6"/>`;
    image = { input: await sourceLayer(sourcePath, 650, 550, 'contain'), left: 75, top: 72 };
    overlay = text(product, 400, 674, 34, '#272727', 24, 1, 44, 600, 'middle') +
      text('商品全貌｜清晰展示', 400, 720, 21, '#77736e', 30, 1, 28, 400, 'middle');
  } else if (asset.role === '场景主图' || asset.role === '场景搭配') {
    base = `<defs><linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0.45" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.82"/></linearGradient></defs>`;
    image = { input: await sourceLayer(sourcePath, w, h, 'cover'), left: 0, top: 0 };
    overlay = `<rect x="0" y="${Math.round(h * 0.46)}" width="${w}" height="${Math.round(h * 0.54)}" fill="url(#shade)"/>` +
      text(asset.role, 52, h - 218, 25, '#f2d5ae', 20, 1) +
      text(product, 52, h - 154, 42, '#ffffff', 18, 2, 56, 600) +
      text(`${style}｜${audience}`, 52, h - 70, 23, '#ffffff', 30, 1) +
      text('场景仅作搭配参考', w - 40, 48, 18, '#ffffff', 18, 1, 24, 400, 'end');
    await mkdir(path.dirname(outputPath), { recursive: true });
    await sharp(image.input)
      .composite([{ input: baseSvg(w, h, base + overlay), left: 0, top: 0 }])
      .jpeg({ quality: 92, mozjpeg: true }).toFile(outputPath);
    return;
  } else if (asset.role === '卖点主图') {
    base = `<rect width="800" height="800" fill="${p.bg}"/><circle cx="120" cy="90" r="210" fill="${p.accent}" opacity="0.36"/><rect x="486" y="70" width="270" height="660" rx="30" fill="${p.soft}"/>`;
    image = { input: await sourceLayer(sourcePath, 430, 570, 'contain'), left: 28, top: 125 };
    overlay = text('DESIGN NOTES', 528, 132, 17, p.primary, 16, 1, 24, 700) +
      text(product, 528, 200, 35, p.ink, 10, 3, 50, 600) +
      `<rect x="528" y="350" width="54" height="5" rx="2" fill="${p.primary}"/>` +
      text('外观设计', 528, 410, 25, p.primary, 10, 1, 34, 600) +
      text('从整体到局部，清晰呈现商品可见细节。', 528, 456, 21, p.ink, 11, 5, 34) +
      text(style, 528, 650, 20, p.primary, 11, 2, 30) + commonFooter(800, 800, '#746d66');
  } else if (asset.role === '细节主图' || asset.role === '细节展示') {
    base = `<rect width="${w}" height="${h}" fill="${p.bg}"/><rect x="32" y="32" width="${w - 64}" height="${h - 64}" rx="30" fill="${p.soft}"/><rect x="50" y="166" width="${w - 100}" height="${Math.round(h * 0.56)}" rx="22" fill="${p.accent}" opacity="0.34"/>`;
    const imageHeight = Math.round(h * 0.54);
    image = { input: await sourceLayer(sourcePath, w - 110, imageHeight, 'cover'), left: 55, top: 176 };
    overlay = text('DETAIL / 细节呈现', 60, 104, 25, p.primary, 28, 1, 34, 600) +
      text(product, 60, h - (asset.kind === 'main' ? 174 : 300), asset.kind === 'main' ? 32 : 38, p.ink, asset.kind === 'main' ? 24 : 20, 1, 48, 600) +
      text('聚焦真实可见的外观与局部细节，不作夸大描述。', 60, h - (asset.kind === 'main' ? 118 : 236), 21, p.primary, asset.kind === 'main' ? 30 : 28, 2, 34) +
      commonFooter(w, h, p.primary);
  } else if (asset.role === '信任主图') {
    base = `<rect width="800" height="800" fill="#faf8f3"/><rect x="70" y="66" width="660" height="544" rx="26" fill="#ffffff" stroke="#e3ddd1"/><path d="M70 110 Q400 20 730 110" fill="none" stroke="#c5a86e" stroke-width="2"/>`;
    image = { input: await sourceLayer(sourcePath, 560, 440, 'contain'), left: 120, top: 110 };
    overlay = text('选购信息，清楚再下单', 400, 662, 34, '#514a3c', 24, 1, 44, 600, 'middle') +
      text('外观展示  ·  细节参考  ·  规格确认', 400, 712, 22, '#8b7a5c', 32, 1, 30, 400, 'middle') +
      commonFooter(800, 800, '#8b7a5c');
  } else if (asset.role === '首屏海报') {
    base = `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${p.soft}"/><stop offset="1" stop-color="${p.accent}"/></linearGradient></defs><rect width="750" height="1000" fill="url(#bg)"/><circle cx="680" cy="170" r="190" fill="#ffffff" opacity="0.32"/><rect x="42" y="310" width="666" height="510" rx="36" fill="#ffffff" opacity="0.7"/>`;
    image = { input: await sourceLayer(sourcePath, 610, 470, 'contain'), left: 70, top: 320 };
    overlay = text('NEW PERSPECTIVE', 56, 86, 18, p.primary, 26, 1, 24, 700) +
      text(product, 56, 166, 48, p.ink, 18, 2, 64, 600) +
      text(style, 58, 278, 24, p.primary, 28, 1) +
      text('商品展示｜细节一览｜搭配参考', 375, 886, 24, p.ink, 30, 1, 34, 400, 'middle') + commonFooter(750, 1000, p.primary);
  } else if (asset.role === '核心卖点') {
    base = `<rect width="750" height="1000" fill="${p.bg}"/><rect x="38" y="42" width="674" height="916" rx="32" fill="${p.soft}"/><circle cx="164" cy="450" r="220" fill="${p.accent}" opacity="0.38"/>`;
    image = { input: await sourceLayer(sourcePath, 430, 530, 'contain'), left: 20, top: 246 };
    overlay = text('核心看点', 58, 118, 42, p.ink, 18, 1, 54, 600) +
      text('外观与设计，一眼了解', 58, 166, 23, p.primary, 26, 1) +
      text('01  整体外观', 474, 310, 25, p.primary, 12, 1, 34, 600) +
      text('完整展示商品轮廓与视觉特点。', 474, 358, 20, p.ink, 11, 4, 32) +
      text('02  搭配灵感', 474, 522, 25, p.primary, 12, 1, 34, 600) +
      text(`以${style}为方向，提供日常搭配参考。`, 474, 570, 20, p.ink, 11, 5, 32) +
      text('03  选购确认', 474, 738, 25, p.primary, 12, 1, 34, 600) +
      text('下单前请确认实际规格。', 474, 786, 20, p.ink, 11, 3, 32) + commonFooter(750, 1000, p.primary);
  } else if (asset.role === '规格说明') {
    base = `<rect width="750" height="1000" fill="${p.bg}"/><rect x="48" y="164" width="654" height="474" rx="30" fill="${p.soft}"/><rect x="48" y="676" width="654" height="210" rx="30" fill="${p.ink}"/>`;
    image = { input: await sourceLayer(sourcePath, 570, 410, 'contain'), left: 90, top: 184 };
    overlay = text('规格信息确认', 52, 102, 40, p.ink, 20, 1, 52, 600) +
      text('SPECIFICATION', 704, 98, 16, p.primary, 20, 1, 22, 700, 'end') +
      text('颜色 / 尺寸 / 数量', 84, 738, 28, '#ffffff', 24, 1, 38, 600) +
      text('请以实际商品规格与包装清单为准，下单前请仔细确认。', 84, 792, 21, '#ffffff', 29, 2, 34) +
      commonFooter(750, 1000, p.primary);
  } else {
    base = `<rect width="750" height="1000" fill="${p.bg}"/><rect x="54" y="54" width="642" height="892" rx="38" fill="${p.soft}" stroke="${p.accent}"/><circle cx="375" cy="370" r="246" fill="${p.accent}" opacity="0.25"/>`;
    image = { input: await sourceLayer(sourcePath, 520, 400, 'contain'), left: 115, top: 190 };
    overlay = text('安心选购，从清楚沟通开始', 375, 116, 35, p.ink, 24, 1, 46, 600, 'middle') +
      text('购买保障', 375, 672, 40, p.primary, 20, 1, 52, 600, 'middle') +
      text('订单问题请通过平台联系商家', 375, 738, 24, p.ink, 28, 1, 34, 400, 'middle') +
      text('具体服务范围以店铺公示与平台规则为准', 375, 790, 21, p.primary, 30, 1, 32, 400, 'middle') + commonFooter(750, 1000, p.primary);
  }

  await mkdir(path.dirname(outputPath), { recursive: true });
  await sharp(baseSvg(w, h, base))
    .composite([{ input: image.input, left: image.left, top: image.top }, { input: baseSvg(w, h, overlay), left: 0, top: 0 }])
    .flatten({ background: p.bg }).jpeg({ quality: 92, mozjpeg: true }).toFile(outputPath);
}
