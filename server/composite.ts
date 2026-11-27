import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { BadRequestError, ConflictError } from './errors.ts';
import { buildFrame, checkText, textSvg, type TemplateId } from './layout.ts';
import type { ProjectStore } from './store.ts';
import { NotFoundError } from './store.ts';
import type { Composite, CompositeItem, CompositeLayout, Project } from './types.ts';

export interface CompositeItemInput { skuId: string; scale: number; offsetX: number; offsetY: number }

export interface CompositeInput {
  name?: string;
  skuIds: string[];
  layout: CompositeLayout;
  width: number;
  height: number;
  templateId: TemplateId;
  headline?: string;
  subline?: string;
  items?: CompositeItemInput[];
}

interface Placed { input: Buffer; left: number; top: number; width: number; height: number }

interface Visible extends Placed { cropLeft: number; cropTop: number }

function shadowSvg(width: number, height: number, items: Array<{ cx: number; cy: number; rx: number; ry: number }>) {
  return Buffer.from('<svg width="' + width + '" height="' + height + '" xmlns="http://www.w3.org/2000/svg">'
    + items.map((item) => '<ellipse cx="' + item.cx + '" cy="' + item.cy + '" rx="' + item.rx + '" ry="' + item.ry + '" fill="#000000" opacity="0.14"/>').join('')
    + '</svg>');
}

async function placeProduct(layerPath: string, maxWidth: number, maxHeight: number, centerX: number, centerY: number): Promise<Placed> {
  const { data, info } = await sharp(layerPath).ensureAlpha().resize(maxWidth, maxHeight, { fit: 'inside', withoutEnlargement: true }).png().toBuffer({ resolveWithObject: true });
  return { input: data, left: Math.round(centerX - info.width / 2), top: Math.round(centerY - info.height / 2), width: info.width, height: info.height };
}

function clip(source: Placed, canvasWidth: number, canvasHeight: number): Visible | null {
  const cropLeft = Math.max(0, -source.left);
  const cropTop = Math.max(0, -source.top);
  const left = Math.max(0, source.left);
  const top = Math.max(0, source.top);
  const right = Math.min(canvasWidth, source.left + source.width);
  const bottom = Math.min(canvasHeight, source.top + source.height);
  if (right <= left || bottom <= top) return null;
  return { input: source.input, left, top, width: right - left, height: bottom - top, cropLeft, cropTop };
}

async function extract(source: Visible): Promise<Buffer> {
  const meta = await sharp(source.input).metadata();
  if (source.cropLeft === 0 && source.cropTop === 0 && source.width === meta.width && source.height === meta.height) return source.input;
  return sharp(source.input).extract({ left: source.cropLeft, top: source.cropTop, width: source.width, height: source.height }).png().toBuffer();
}

function assertCompositeEditable(project: Project): void {
  if (project.status === 'generating') throw new ConflictError('项目正在生成，请稍后再编辑合体图');
}

function confirmedSkus(project: Project, skuIds: string[]) {
  if (skuIds.length < 2) throw new BadRequestError('合体至少需要选择 2 个已确认商品层的 SKU');
  if (skuIds.length > 6) throw new BadRequestError('一次最多选择 6 个 SKU 进行合体');
  if (new Set(skuIds).size !== skuIds.length) throw new BadRequestError('同一个 SKU 不能重复加入合体');
  return skuIds.map((skuId) => {
    const sku = project.skus.find((item) => item.id === skuId);
    if (!sku) throw new NotFoundError('SKU 不存在');
    if (sku.maskStatus !== 'confirmed' || !sku.productLayerPath || !sku.productLayerHash) {
      throw new BadRequestError('SKU「' + sku.name + '」尚未确认商品层；合体只使用已确认商品层，绝不复用原图。');
    }
    return sku;
  });
}

function defaultItems(project: Project, skuIds: string[], provided?: CompositeItemInput[]): CompositeItem[] {
  const skus = confirmedSkus(project, skuIds);
  const bySku = new Map((provided ?? []).map((item) => [item.skuId, item]));
  for (const item of provided ?? []) {
    if (!skuIds.includes(item.skuId)) throw new BadRequestError('合体参数包含未选择的 SKU');
  }
  return skus.map((sku) => {
    const item = bySku.get(sku.id);
    return {
      skuId: sku.id,
      productLayerHash: sku.productLayerHash!,
      scale: item?.scale ?? 1,
      offsetX: item?.offsetX ?? 0,
      offsetY: item?.offsetY ?? 0,
    };
  });
}

function geometry(layout: CompositeLayout, width: number, height: number, count: number, item: CompositeItem, index: number) {
  const box = { x: Math.round(width * 0.06), y: Math.round(height * 0.2), w: Math.round(width * 0.88), h: Math.round(height * 0.7) };
  const gap = Math.round(width * 0.025);
  let slotW = box.w;
  let slotH = box.h;
  let cx = box.x + box.w / 2;
  let cy = box.y + box.h / 2;
  if (layout === 'row') {
    slotW = (box.w - gap * (count - 1)) / count;
    cx = box.x + slotW * (index + 0.5) + gap * index;
  } else if (layout === 'stack') {
    slotH = (box.h - gap * (count - 1)) / count;
    cy = box.y + slotH * (index + 0.5) + gap * index;
  } else {
    slotW = box.w * 0.55;
    slotH = box.h * 0.82;
    cx = box.x + box.w / 2 + (index - (count - 1) / 2) * slotW * 0.62;
    cy = box.y + box.h * 0.52;
  }
  return { slotW, slotH, cx: cx + item.offsetX, cy: cy + item.offsetY };
}

async function renderFile(store: ProjectStore, project: Project, composite: Composite): Promise<{ warnings: string[] }> {
  const skus = confirmedSkus(project, composite.skuIds);
  const frame = buildFrame({ templateId: composite.templateId, width: composite.width, height: composite.height, paletteIndex: 0 });
  const warnings: string[] = [];
  const headlineValue = composite.headline.trim() || '多款组合展示';
  const headline = checkText(headlineValue, composite.width * 0.86, Math.max(24, Math.round(38 * composite.width / 1000)), 2);
  if (headline.truncated) warnings.push('组合标题较长，已截断');
  const sublineValue = composite.subline.trim() || skus.map((sku) => sku.name).join(' · ');
  const subline = checkText(sublineValue, composite.width * 0.84, Math.max(15, Math.round(20 * composite.width / 1000)), 2);
  if (subline.truncated) warnings.push('组合副标题较长，已截断');
  const layers: sharp.OverlayOptions[] = [];
  const shadows: Array<{ cx: number; cy: number; rx: number; ry: number }> = [];
  for (const [index, item] of composite.items.entries()) {
    const sku = project.skus.find((candidate) => candidate.id === item.skuId);
    if (!sku || sku.productLayerHash !== item.productLayerHash) throw new ConflictError('合体图已过期：商品层发生变化，请重新合成');
    const layerPath = store.productLayerDiskPath(project.id, sku.id);
    if (!existsSync(layerPath)) throw new ConflictError('商品层文件缺失，请重新确认 SKU「' + sku.name + '」的蒙版');
    const spot = geometry(composite.layout, composite.width, composite.height, composite.items.length, item, index);
    const placed = await placeProduct(layerPath, Math.max(40, Math.round(spot.slotW * item.scale)), Math.max(40, Math.round(spot.slotH * item.scale)), spot.cx, spot.cy);
    const visible = clip(placed, composite.width, composite.height);
    if (!visible) { warnings.push('第 ' + (index + 1) + ' 款超出画布，已跳过'); continue; }
    if (visible.width !== placed.width || visible.height !== placed.height) warnings.push('第 ' + (index + 1) + ' 款超出画布，已按可视范围裁剪');
    layers.push({ input: await extract(visible), left: visible.left, top: visible.top });
    shadows.push({ cx: visible.left + visible.width / 2, cy: visible.top + visible.height - 8, rx: Math.max(16, visible.width * 0.36), ry: Math.max(7, visible.height * 0.035) });
  }
  if (!layers.length) throw new BadRequestError('合体图中没有可显示的商品，请调整缩放或位移');
  const textBody = textSvg(headline.lines, Math.round(composite.width / 2), Math.round(composite.height * 0.085), Math.max(24, Math.round(38 * composite.width / 1000)), frame.ink, Math.round(Math.max(24, composite.width / 1000 * 38) * 1.4), 600, 'middle')
    + textSvg(subline.lines, Math.round(composite.width / 2), Math.round(composite.height * 0.085 + Math.max(24, composite.width / 1000 * 38) * 1.55), Math.max(15, Math.round(20 * composite.width / 1000)), frame.primary, Math.round(Math.max(15, composite.width / 1000 * 20) * 1.45), 400, 'middle')
    + textSvg(['多款组合示意｜仅拼接已确认商品层，商品身份不混用'], Math.round(composite.width / 2), composite.height - Math.round(composite.height * 0.035), Math.max(12, Math.round(15 * composite.width / 1000)), frame.muted, 20, 400, 'middle');
  const output = store.compositeDiskPath(project.id, composite.id);
  await mkdir(path.dirname(output), { recursive: true });
  const composites: sharp.OverlayOptions[] = [
    { input: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="' + composite.width + '" height="' + composite.height + '">' + frame.background + '</svg>'), left: 0, top: 0 },
    ...(shadows.length ? [{ input: shadowSvg(composite.width, composite.height, shadows), left: 0, top: 0 }] : []),
    ...layers,
    { input: Buffer.from('<svg width="' + composite.width + '" height="' + composite.height + '" xmlns="http://www.w3.org/2000/svg">' + textBody + '</svg>'), left: 0, top: 0 },
  ];
  await sharp({ create: { width: composite.width, height: composite.height, channels: 3, background: frame.bgColor } })
    .composite(composites)
    .jpeg({ quality: 92, mozjpeg: true })
    .toFile(output);
  return { warnings };
}

export async function createComposite(store: ProjectStore, projectId: string, input: CompositeInput): Promise<Project> {
  const project = await store.get(projectId);
  assertCompositeEditable(project);
  const skus = confirmedSkus(project, input.skuIds);
  const now = new Date().toISOString();
  const compositeId = randomUUID();
  const composite: Composite = {
    id: compositeId,
    name: (input.name?.trim() || '多款组合 · ' + skus.map((sku) => sku.name).join(' + ')).slice(0, 60),
    skuIds: skus.map((sku) => sku.id),
    layout: input.layout,
    width: input.width,
    height: input.height,
    templateId: input.templateId,
    headline: input.headline?.trim() ?? '',
    subline: input.subline?.trim() ?? '',
    items: defaultItems(project, input.skuIds, input.items),
    url: '/data/projects/' + project.id + '/composites/' + compositeId + '.jpg',
    createdAt: now,
    updatedAt: now,
    warnings: [],
  };
  const rendered = await renderFile(store, project, composite);
  composite.warnings = rendered.warnings;
  return store.update(projectId, (latest) => { latest.composites.push(composite); });
}

export async function updateComposite(store: ProjectStore, projectId: string, compositeId: string, patch: Partial<CompositeInput>): Promise<Project> {
  const project = await store.get(projectId);
  assertCompositeEditable(project);
  const existing = project.composites.find((item) => item.id === compositeId);
  if (!existing) throw new NotFoundError('合体图不存在');
  const skuIds = patch.skuIds ?? existing.skuIds;
  const next: Composite = {
    ...existing,
    ...(patch.name !== undefined ? { name: patch.name.slice(0, 60) } : {}),
    ...(patch.skuIds !== undefined ? { skuIds } : {}),
    ...(patch.layout !== undefined ? { layout: patch.layout } : {}),
    ...(patch.width !== undefined ? { width: patch.width } : {}),
    ...(patch.height !== undefined ? { height: patch.height } : {}),
    ...(patch.templateId !== undefined ? { templateId: patch.templateId } : {}),
    ...(patch.headline !== undefined ? { headline: patch.headline } : {}),
    ...(patch.subline !== undefined ? { subline: patch.subline } : {}),
    items: defaultItems(project, skuIds, patch.items ?? existing.items),
    updatedAt: new Date().toISOString(),
    warnings: [],
    stale: false,
  };
  const rendered = await renderFile(store, project, next);
  next.warnings = rendered.warnings;
  delete next.stale;
  return store.update(projectId, (latest) => {
    const index = latest.composites.findIndex((item) => item.id === compositeId);
    if (index >= 0) latest.composites[index] = next;
  });
}

export async function removeComposite(store: ProjectStore, projectId: string, compositeId: string): Promise<Project> {
  const project = await store.get(projectId);
  assertCompositeEditable(project);
  if (!project.composites.some((item) => item.id === compositeId)) throw new NotFoundError('合体图不存在');
  await rm(store.compositeDiskPath(projectId, compositeId), { force: true });
  return store.update(projectId, (latest) => {
    latest.composites = latest.composites.filter((item) => item.id !== compositeId);
  });
}