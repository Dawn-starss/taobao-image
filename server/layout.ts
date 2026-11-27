import type { Asset } from './types.ts';

export type TemplateId = 'clean' | 'editorial' | 'poster';

export interface LayoutTemplateInfo { id: TemplateId; label: string; hint: string }

export const LAYOUT_TEMPLATES: LayoutTemplateInfo[] = [
  { id: 'clean', label: '净白主图', hint: '白底居中，商品完整清晰' },
  { id: 'editorial', label: '杂志分栏', hint: '左图右文，信息密度更高' },
  { id: 'poster', label: '氛围海报', hint: '渐变背景，适合首屏与场景' },
];

export interface AssetLayout {
  templateId: TemplateId;
  headline: string;
  subline: string;
  productScale: number;
  offsetX: number;
  offsetY: number;
  updatedAt: string;
  warnings: string[];
}

export interface LayoutOverride {
  templateId?: TemplateId;
  headline?: string;
  subline?: string;
  productScale?: number;
  offsetX?: number;
  offsetY?: number;
}

interface Palette { bg: string; primary: string; accent: string; ink: string; soft: string }

const palettes: Palette[] = [
  { bg: '#f6f1e8', primary: '#8b5e3c', accent: '#d9b98f', ink: '#2d2926', soft: '#fffdf8' },
  { bg: '#edf4f2', primary: '#276c63', accent: '#9bc8bb', ink: '#183d38', soft: '#f9fffd' },
  { bg: '#f5eff6', primary: '#78527f', accent: '#d2b4d8', ink: '#3c2942', soft: '#fff9ff' },
  { bg: '#eef2f8', primary: '#355e8c', accent: '#afc8e5', ink: '#1f3651', soft: '#fbfdff' },
  { bg: '#f8f1ee', primary: '#9a554b', accent: '#e0b4a9', ink: '#4c2d29', soft: '#fffaf8' },
  { bg: '#f2f3ed', primary: '#5e6d42', accent: '#bdc9a4', ink: '#323b25', soft: '#fdfff8' },
];

export function paletteFor(index: number): Palette {
  return palettes[Math.abs(index) % palettes.length];
}

export function xml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

export interface WrappedText { lines: string[]; truncated: boolean; units: number }

export function wrapText(value: string, maxUnits: number, maxLines: number): WrappedText {
  const clean = value.replace(/\s+/g, ' ').trim();
  const lines: string[] = [];
  let line = '';
  let units = 0;
  let consumed = 0;
  let truncated = false;
  for (const char of clean) {
    const width = /[\x00-\xff]/.test(char) ? 0.55 : 1;
    if (units + width > maxUnits && line) {
      lines.push(line);
      line = '';
      units = 0;
      if (lines.length === maxLines) { truncated = true; break; }
    }
    line += char;
    units += width;
    consumed += 1;
  }
  if (!truncated && lines.length < maxLines && line) lines.push(line);
  if (!truncated && consumed < clean.length) truncated = true;
  return { lines, truncated, units: lines.reduce((sum, item) => sum + [...item].reduce((u, c) => u + (/[\x00-\xff]/.test(c) ? 0.55 : 1), 0), 0) };
}

/** 文字安全区检测：按字号估算每行可容纳字符数，超出行数返回警告。 */
export function checkText(value: string, regionUnits: number, size: number, maxLines: number): WrappedText {
  const maxUnits = Math.max(4, Math.floor(regionUnits / size));
  return wrapText(value, maxUnits, maxLines);
}

export function textSvg(lines: string[], x: number, y: number, size: number, color: string,
  lineHeight = Math.round(size * 1.42), weight = 400, anchor: 'start' | 'middle' | 'end' = 'start'): string {
  return '<text x="' + x + '" y="' + y + '" fill="' + color + '" font-size="' + size + '" font-weight="' + weight
    + '" text-anchor="' + anchor + '" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif">'
    + lines.map((line, index) => '<tspan x="' + x + '" dy="' + (index === 0 ? 0 : lineHeight) + '">' + xml(line) + '</tspan>').join('')
    + '</text>';
}

export interface FrameGeometry {
  templateId: TemplateId;
  background: string;
  bgColor: string;
  productBox: { x: number; y: number; w: number; h: number };
  headline: { x: number; y: number; size: number; weight: number; anchor: 'start' | 'middle' | 'end'; units: number; lines: number };
  subline: { x: number; y: number; size: number; anchor: 'start' | 'middle' | 'end'; units: number; lines: number };
  footer: { x: number; y: number; anchor: 'start' | 'middle' | 'end' };
  ink: string;
  primary: string;
  muted: string;
  accent: string;
}

export interface FrameInput {
  templateId: TemplateId;
  width: number;
  height: number;
  paletteIndex: number;
}

function roundedFrame(width: number, height: number, p: Palette): string {
  return '<rect width="' + width + '" height="' + height + '" fill="' + p.bg + '"/>'
    + '<rect x="30" y="30" width="' + (width - 60) + '" height="' + (height - 60) + '" rx="26" fill="' + p.soft + '" stroke="' + p.accent + '" stroke-opacity="0.5"/>';
}

export function buildFrame(input: FrameInput): FrameGeometry {
  const { templateId, width, height } = input;
  const p = paletteFor(input.paletteIndex);
  const landscape = width / height > 0.9;
  if (templateId === 'editorial') {
    const columnX = Math.round(width * (landscape ? 0.58 : 0.62));
    const columnW = width - columnX - Math.round(width * 0.06);
    const background = '<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="' + p.soft + '"/><stop offset="1" stop-color="' + p.bg + '"/></linearGradient></defs>'
      + '<rect width="' + width + '" height="' + height + '" fill="url(#bg)"/>'
      + '<rect x="' + Math.round(columnX - 18) + '" y="' + Math.round(height * 0.12) + '" width="4" height="' + Math.round(height * 0.5) + '" fill="' + p.primary + '"/>'
      + '<circle cx="' + Math.round(width * 0.2) + '" cy="' + Math.round(height * 0.82) + '" r="' + Math.round(width * 0.16) + '" fill="' + p.accent + '" opacity="0.28"/>';
    return {
      templateId, background, bgColor: p.bg,
      productBox: { x: Math.round(width * 0.05), y: Math.round(height * (landscape ? 0.16 : 0.2)), w: Math.round(width * 0.5), h: Math.round(height * (landscape ? 0.64 : 0.52)) },
      headline: { x: columnX, y: Math.round(height * (landscape ? 0.24 : 0.28)), size: landscape ? 32 : 36, weight: 600, anchor: 'start', units: columnW, lines: 3 },
      subline: { x: columnX, y: Math.round(height * (landscape ? 0.5 : 0.56)), size: landscape ? 20 : 22, anchor: 'start', units: columnW, lines: 4 },
      footer: { x: Math.round(width * 0.06), y: height - 42, anchor: 'start' },
      ink: p.ink, primary: p.primary, muted: '#77736e', accent: p.accent,
    };
  }
  if (templateId === 'poster') {
    const background = '<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="' + p.primary + '"/><stop offset="1" stop-color="' + p.ink + '"/></linearGradient>'
      + '<radialGradient id="glow" cx="0.3" cy="0.2" r="0.7"><stop stop-color="' + p.accent + '" stop-opacity="0.55"/><stop offset="1" stop-color="' + p.accent + '" stop-opacity="0"/></radialGradient></defs>'
      + '<rect width="' + width + '" height="' + height + '" fill="url(#bg)"/>'
      + '<rect width="' + width + '" height="' + height + '" fill="url(#glow)"/>'
      + '<circle cx="' + Math.round(width * 0.84) + '" cy="' + Math.round(height * 0.16) + '" r="' + Math.round(width * 0.1) + '" fill="' + p.soft + '" opacity="0.18"/>';
    return {
      templateId, background, bgColor: p.ink,
      productBox: { x: Math.round(width * 0.12), y: Math.round(height * (landscape ? 0.3 : 0.34)), w: Math.round(width * 0.76), h: Math.round(height * (landscape ? 0.5 : 0.48)) },
      headline: { x: Math.round(width * 0.08), y: Math.round(height * (landscape ? 0.13 : 0.11)), size: landscape ? 38 : 44, weight: 600, anchor: 'start', units: Math.round(width * 0.8), lines: 2 },
      subline: { x: Math.round(width * 0.08), y: Math.round(height * (landscape ? 0.22 : 0.19)), size: 20, anchor: 'start', units: Math.round(width * 0.72), lines: 3 },
      footer: { x: Math.round(width / 2), y: height - 40, anchor: 'middle' },
      ink: '#ffffff', primary: p.accent, muted: '#f2ece4', accent: p.accent,
    };
  }
  const background = roundedFrame(width, height, p)
    + '<circle cx="' + Math.round(width * 0.78) + '" cy="' + Math.round(height * 0.2) + '" r="' + Math.round(width * 0.16) + '" fill="' + p.accent + '" opacity="0.22"/>';
  return {
    templateId, background, bgColor: p.soft,
    productBox: { x: Math.round(width * 0.1), y: Math.round(height * (landscape ? 0.1 : 0.14)), w: Math.round(width * 0.8), h: Math.round(height * (landscape ? 0.56 : 0.54)) },
    headline: { x: Math.round(width / 2), y: Math.round(height * (landscape ? 0.75 : 0.77)), size: landscape ? 34 : 38, weight: 600, anchor: 'middle', units: Math.round(width * 0.82), lines: 2 },
    subline: { x: Math.round(width / 2), y: Math.round(height * (landscape ? 0.82 : 0.83)), size: 21, anchor: 'middle', units: Math.round(width * 0.8), lines: 2 },
    footer: { x: Math.round(width / 2), y: height - 34, anchor: 'middle' },
    ink: p.ink, primary: p.primary, muted: '#77736e', accent: p.accent,
  };
}

export function defaultTemplateFor(asset: Asset): TemplateId {
  if (asset.kind === 'sku') return 'clean';
  if (asset.kind === 'detail') return asset.role.includes('首屏') || asset.role.includes('场景') ? 'poster' : 'editorial';
  if (asset.role.includes('白底')) return 'clean';
  if (asset.role.includes('场景') || asset.role.includes('海报')) return 'poster';
  return 'editorial';
}

export const DEFAULT_LANE = { productScale: 1, offsetX: 0, offsetY: 0 };

export function normalizeLayout(value: Partial<AssetLayout> | undefined, fallbackTemplate: TemplateId, fallbackHeadline: string, fallbackSubline: string): AssetLayout {
  return {
    templateId: value?.templateId ?? fallbackTemplate,
    headline: value?.headline ?? fallbackHeadline,
    subline: value?.subline ?? fallbackSubline,
    productScale: Math.min(1.4, Math.max(0.5, value?.productScale ?? DEFAULT_LANE.productScale)),
    offsetX: Math.min(220, Math.max(-220, value?.offsetX ?? 0)),
    offsetY: Math.min(220, Math.max(-220, value?.offsetY ?? 0)),
    updatedAt: value?.updatedAt ?? new Date().toISOString(),
    warnings: value?.warnings ?? [],
  };
}
