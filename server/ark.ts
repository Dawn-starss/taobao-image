// 火山方舟 /api/v3/images/generations（Seedream）调用约束的纯函数集合。
// 依据：《图片生成 API》《图片生成教程》（用户 2026-11-27 提供）。
// 完整笔记见 docs/image-generation-api.md 与 docs/image-creation-tutorial.md。
// 本文件不放任何网络请求，方便在不实际出图、不消耗额度的前提下做静态校验。

export const ARK_MIN_PIXELS = 921_600;
export const ARK_MAX_PIXELS = 16_777_216;
export const ARK_MIN_RATIO = 1 / 16;
export const ARK_MAX_RATIO = 16;
export const ARK_PROMPT_CHAR_LIMIT = 300;

// 输入参考图的硬限制（教程《使用限制》章节），在发请求前本地校验，避免浪费额度。
export const ARK_INPUT_MIN_PIXELS = 196;
export const ARK_INPUT_MAX_PIXELS = 36_000_000;
export const ARK_INPUT_MIN_EDGE = 14;
export const ARK_INPUT_MAX_BYTES = 30 * 1024 * 1024;

export interface ArkCapabilities {
  family: "4.0" | "5.5" | "5.0-pro" | "5.0-flash" | "unknown";
  tiers: string[];
  maxPixels: number;
  maxReferences: number;
  groupImages: boolean;
  stream: boolean;
  fastPrompt: boolean;
  outputFormat: boolean;
  transparentBackground: boolean;
  layerDecomposition: boolean;
  nativeRgba: boolean;
  arkExtras: boolean;
}

const TIERS_4 = ["1K", "2K", "4K"];
const TIERS_5 = ["1K", "1.5K", "2K"];

// 教程《图像输出尺寸》方式 1：用自然语言在 prompt 里描述宽高比，size 只给档位。
export const ASPECT_RATIOS = [
  { value: "1:1", label: "1:1 方形", hint: "正方形构图" },
  { value: "4:3", label: "4:3 横版", hint: "横向 4:3 构图" },
  { value: "3:4", label: "3:4 竖版", hint: "竖向 3:4 构图" },
  { value: "16:9", label: "16:9 宽屏", hint: "宽屏横向构图" },
  { value: "9:16", label: "9:16 竖屏", hint: "手机竖屏构图" },
  { value: "3:2", label: "3:2 横版", hint: "横向 3:2 构图" },
  { value: "2:3", label: "2:3 竖版", hint: "竖向 2:3 构图" },
  { value: "21:9", label: "21:9 超宽", hint: "超宽横向构图" },
];

const round8 = (n: number) => Math.max(8, Math.round(n / 8) * 8);
const ceil8 = (n: number) => Math.max(8, Math.ceil(n / 8) * 8);

/**
 * 把目标素材尺寸换算成方舟可接受的「宽x高」字符串。
 * 800x800 = 640000、750x1000 = 750000 都低于下限，需等比放大后请求，
 * 再由 Sharp 缩回精确规格。maxPixels 按模型能力传入（4.0 最高，5.x 更低）。
 */
export function requestImageSize(width: number, height: number, maxPixels: number = ARK_MAX_PIXELS): string {
  let w = round8(Math.max(16, width));
  let h = round8(Math.max(16, height));
  if (w / h > ARK_MAX_RATIO) h = ceil8(w / ARK_MAX_RATIO);
  else if (w / h < ARK_MIN_RATIO) w = ceil8(h * ARK_MIN_RATIO);
  if (w * h < ARK_MIN_PIXELS) {
    const scale = Math.sqrt(ARK_MIN_PIXELS / (w * h)) * 1.06;
    w = round8(w * scale);
    h = round8(h * scale);
    while (w * h < ARK_MIN_PIXELS) { w += 8; h += 8; }
  }
  if (w * h > maxPixels) {
    const scale = Math.sqrt(maxPixels / (w * h)) * 0.98;
    w = round8(w * scale);
    h = round8(h * scale);
    while (w * h > maxPixels) { w = Math.max(8, w - 8); h = Math.max(8, h - 8); }
  }
  return `${w}x${h}`;
}

export function isSeedream4(model: string): boolean {
  return /seedream[-_.]?4(?:[-_.]0)?/i.test(model);
}

function detectFamily(model: string): ArkCapabilities["family"] {
  const value = model.toLowerCase();
  if (/seedream[-_.]?5[-_.]?5/.test(value)) return "5.5";
  if (/seedream[-_.]?5[-_.]?0/.test(value)) return value.includes("flash") ? "5.0-flash" : "5.0-pro";
  if (isSeedream4(model)) return "4.0";
  return "unknown";
}

/** 模型能力矩阵（教程《模型能力》表）。前端据此禁用当前模型不支持的功能。 */
export function modelCapabilities(model: string): ArkCapabilities {
  const family = detectFamily(model);
  if (family === "4.0") return { family, tiers: TIERS_4, maxPixels: 16_777_216, maxReferences: 14,
    groupImages: true, stream: true, fastPrompt: true, outputFormat: false,
    transparentBackground: false, layerDecomposition: false, nativeRgba: false, arkExtras: true };
  if (family === "5.5") return { family, tiers: TIERS_5, maxPixels: 8_294_400, maxReferences: 10,
    groupImages: false, stream: false, fastPrompt: false, outputFormat: true,
    transparentBackground: true, layerDecomposition: true, nativeRgba: true, arkExtras: true };
  if (family === "5.0-pro") return { family, tiers: TIERS_5, maxPixels: 4_624_220, maxReferences: 10,
    groupImages: false, stream: false, fastPrompt: true, outputFormat: true,
    transparentBackground: true, layerDecomposition: true, nativeRgba: false, arkExtras: true };
  if (family === "5.0-flash") return { family, tiers: TIERS_5, maxPixels: 4_624_220, maxReferences: 10,
    groupImages: false, stream: false, fastPrompt: false, outputFormat: true,
    transparentBackground: true, layerDecomposition: true, nativeRgba: false, arkExtras: true };
  return { family, tiers: [], maxPixels: ARK_MAX_PIXELS, maxReferences: 1,
    groupImages: false, stream: false, fastPrompt: false, outputFormat: false,
    transparentBackground: false, layerDecomposition: false, nativeRgba: false, arkExtras: false };
}

export interface ArkExtraOptions {
  watermark?: boolean;
  groupImages?: boolean;
  maxImages?: number;
  optimizeMode?: "standard" | "fast";
}

/**
 * 附加到请求体的方舟扩展字段。
 * magpie 的 /v1/images/generations 会原样透传非标准字段（已由 image 图生图生效验证）。
 * - watermark 默认 true，会在右下角加「AI 生成」水印，必须显式设为 false。
 * - 4.0 的 sequential_image_generation 默认虽为 disabled，但提示词一旦带组图语义
 *   仍可能返回多图；单图模式显式关闭可避免 payload.data 只取第一张时静默丢图。
 * - optimize_prompt_options.mode=fast 仅 4.0 与 5.0 pro 支持，可显著提速、略降质量。
 */
export function arkRequestExtras(model: string, options: ArkExtraOptions = {}): Record<string, unknown> {
  const caps = modelCapabilities(model);
  if (!caps.arkExtras) return {};
  const extras: Record<string, unknown> = { watermark: Boolean(options.watermark) };
  if (caps.family === "4.0") {
    const group = Boolean(options.groupImages);
    extras.sequential_image_generation = group ? "auto" : "disabled";
    if (group) extras.sequential_image_generation_options = { max_images: Math.max(1, Math.min(15, options.maxImages ?? 4)) };
  }
  if (caps.fastPrompt && options.optimizeMode === "fast") {
    extras.optimize_prompt_options = { mode: "fast" };
  }
  return extras;
}

/** 参考图 data URL 的 MIME 必须小写且属于方舟允许列表。 */
export function referenceImageMime(extension: string): string {
  const ext = extension.toLowerCase().replace(/^[.]/, "");
  const map: Record<string, string> = {
    jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
    bmp: "image/bmp", tiff: "image/tiff", tif: "image/tiff", gif: "image/gif",
    heic: "image/heic", heif: "image/heif",
  };
  return map[ext] ?? "image/jpeg";
}

export const ARK_INPUT_MIMES = ["image/jpeg", "image/png", "image/webp", "image/bmp", "image/tiff", "image/gif", "image/heic", "image/heif"];

export function referenceMimeFromContentType(contentType: string): string | null {
  const value = contentType.toLowerCase();
  return ARK_INPUT_MIMES.includes(value) ? value : null;
}

/** 发请求前校验参考图，任何一条不满足都会在服务端被拦下。 */
export function validateReferenceImage(width: number, height: number, bytes: number): string | null {
  if (bytes > ARK_INPUT_MAX_BYTES) return "单张参考图不能超过 30MB";
  if (width <= ARK_INPUT_MIN_EDGE || height <= ARK_INPUT_MIN_EDGE) return "参考图宽高必须大于 14 像素";
  const pixels = width * height;
  if (pixels < ARK_INPUT_MIN_PIXELS) return "参考图总像素过小";
  if (pixels > ARK_INPUT_MAX_PIXELS) return "参考图总像素不能超过 3600 万";
  const ratio = width / height;
  if (ratio < ARK_MIN_RATIO || ratio > ARK_MAX_RATIO) return "参考图宽高比需在 1:16 到 16:1 之间";
  return null;
}

export function aspectRatioHint(ratio: string): string {
  const hit = ASPECT_RATIOS.find(item => item.value === ratio);
  return hit ? `画面采用${hit.hint}，宽高比为${ratio}。` : "";
}

export function appendAspectRatio(prompt: string, ratio: string): string {
  const hint = aspectRatioHint(ratio);
  if (!hint || prompt.includes("宽高比") || prompt.includes("比例")) return prompt;
  return `${prompt.trim()} ${hint}`;
}

/** 4.0 组图约束：输入参考图数量 + 生成图片数量 <= 15。 */
export function maxGroupImages(model: string, references: number, requested: number): number {
  const caps = modelCapabilities(model);
  if (!caps.groupImages) return 1;
  return Math.max(1, Math.min(requested, Math.max(1, 15 - references)));
}

export function normalizeTier(tier: string, model: string): string {
  const caps = modelCapabilities(model);
  if (caps.tiers.includes(tier)) return tier;
  return caps.tiers[0] ?? "1K";
}