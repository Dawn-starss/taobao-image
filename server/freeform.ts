import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { responseError } from "./ai.ts";
import { BadRequestError } from "./errors.ts";
import type { RuntimeConfig } from "./config.ts";
import type { FreeformRequest } from "./schemas.ts";
import {
  ARK_INPUT_MIMES, ARK_INPUT_MAX_BYTES, ARK_INPUT_MAX_PIXELS, ARK_PROMPT_CHAR_LIMIT,
  appendAspectRatio, arkRequestExtras, maxGroupImages, modelCapabilities, normalizeTier,
  referenceImageMime, referenceMimeFromContentType, requestImageSize, validateReferenceImage,
  type ArkCapabilities,
} from "./ark.ts";

export interface ReferenceFile {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
  size: number;
}

export interface FreeformImage {
  url: string;
  width: number;
  height: number;
  bytes: number;
}

export interface FreeformUsage {
  generatedImages?: number;
  inputImages?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export interface FreeformResult {
  id: string;
  createdAt: string;
  model: string;
  size: string;
  prompt: string;
  request: Record<string, unknown>;
  images: FreeformImage[];
  usage: FreeformUsage | null;
  warnings: string[];
}

export interface BuiltRequest {
  body: Record<string, unknown>;
  size: string;
  prompt: string;
  maxImages: number;
  capabilities: ArkCapabilities;
  warnings: string[];
}

interface ArkImageItem {
  b64_json?: string;
  url?: string;
  error?: { code?: string; message?: string };
}
interface ArkImageResponse {
  data?: ArkImageItem[];
  error?: { code?: string; message?: string };
  usage?: { generated_images?: number; input_images?: number; output_tokens?: number; total_tokens?: number };
}

/**
 * 纯函数：把表单参数 + 若干参考图 data URL 组装成方舟请求体。
 * 不含任何网络调用，可在零额度消耗的前提下做静态断言（tests/freeform-static.ts）。
 */
export function buildFreeformRequest(input: FreeformRequest, model: string, references: string[]): BuiltRequest {
  const capabilities = modelCapabilities(model);
  const warnings: string[] = [];
  if (!capabilities.arkExtras) warnings.push("未识别为 Seedream 模型，已只发送基础参数");
  const size = input.sizeMode === "tier"
    ? normalizeTier(input.tier ?? "1K", model)
    : requestImageSize(input.exactWidth ?? 1024, input.exactHeight ?? 1024, capabilities.maxPixels);
  const base = input.prompt.trim();
  const prompt = input.sizeMode === "tier" ? appendAspectRatio(base, input.aspectRatio ?? "1:1") : base;
  if (prompt.length > ARK_PROMPT_CHAR_LIMIT) {
    warnings.push(`提示词 ${prompt.length} 字，超过 ${ARK_PROMPT_CHAR_LIMIT} 字建议上限，复杂描述可能被截断`);
  }
  const group = capabilities.groupImages && input.groupImages;
  if (input.groupImages && !capabilities.groupImages) warnings.push("当前模型不支持组图，已按单图处理");
  if (input.optimizeMode === "fast" && !capabilities.fastPrompt) {
    warnings.push("当前模型不支持极速提示词优化，已按标准模式处理");
  }
  const maxImages = group ? maxGroupImages(model, references.length, input.maxImages) : 1;
  if (group && maxImages < input.maxImages) {
    warnings.push(`4.0 要求参考图数量 + 生成张数 <= 15，本次最多生成 ${maxImages} 张`);
  }
  if (group) warnings.push(`组图模式开启，本次最多生成 ${maxImages} 张图片，将消耗对应张数的额度`);
  const body: Record<string, unknown> = {
    prompt,
    model,
    size,
    response_format: "b64_json",
    ...(references.length === 1
      ? { image: references[0] }
      : references.length > 1 ? { image: references } : {}),
    ...arkRequestExtras(model, {
      watermark: input.watermark,
      groupImages: group,
      maxImages,
      optimizeMode: input.optimizeMode,
    }),
  };
  return { body, size, prompt, maxImages, capabilities, warnings };
}

/** 展示用请求摘要：把巨大的 base64 参考图替换成文字，避免写进历史记录。 */
export function summarizeRequest(body: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...body };
  const value = copy.image;
  if (Array.isArray(value)) copy.image = `${value.length} 张参考图（内容已省略）`;
  else if (typeof value === "string" && value.startsWith("data:")) copy.image = "1 张参考图（内容已省略）";
  return copy;
}

/**
 * 真正发起一次通用创作。没有离线回退、没有自动重试——每次调用都会消耗额度，
 * 所以所有能本地校验的限制都在发请求之前完成。
 */
export async function generateFreeform(
  input: FreeformRequest,
  config: RuntimeConfig,
  freeformDir: string,
  files: ReferenceFile[],
): Promise<FreeformResult> {
  if (!config.aiConfigured) {
    throw new BadRequestError("请先在设置里选择图像模型并保存，再使用自由创作");
  }
  const model = input.model?.trim() || config.imageModel;
  const capabilities = modelCapabilities(model);
  if (files.length > capabilities.maxReferences) {
    throw new BadRequestError(`当前模型最多支持 ${capabilities.maxReferences} 张参考图`);
  }
  const references: string[] = [];
  for (const file of files) {
    if (!ARK_INPUT_MIMES.includes(file.mimetype.toLowerCase())) {
      throw new BadRequestError(`不支持的参考图格式：${file.mimetype}`);
    }
    let width = 0;
    let height = 0;
    try {
      const meta = await sharp(file.buffer).metadata();
      width = meta.width ?? 0;
      height = meta.height ?? 0;
    } catch {
      throw new BadRequestError("无法读取参考图，请换成 JPG、PNG 或 WebP 再试");
    }
    const bytes = file.size || file.buffer.length;
    if (bytes > ARK_INPUT_MAX_BYTES) throw new BadRequestError("单张参考图不能超过 30MB");
    const problem = validateReferenceImage(width, height, bytes);
    if (problem) throw new BadRequestError(`${file.originalname}：${problem}`);
    const mime = referenceMimeFromContentType(file.mimetype) ?? referenceImageMime(path.extname(file.originalname));
    references.push(`data:${mime};base64,${file.buffer.toString("base64")}`);
  }
  const built = buildFreeformRequest(input, model, references);
  const response = await fetch(`${config.baseUrl}/images/generations`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.apiKey}` },
    body: JSON.stringify(built.body),
    signal: AbortSignal.timeout(config.requestTimeoutMs),
  });
  if (!response.ok) return responseError(response, "自由创作图片生成");
  const payload = await response.json() as ArkImageResponse;
  if (payload.error) {
    throw new Error(`图片接口返回错误：${payload.error.code ?? ""} ${payload.error.message ?? ""}`.trim());
  }
  const items = payload.data ?? [];
  if (!items.length) throw new Error("图片接口未返回图片数据");
  const id = randomUUID();
  const dir = path.join(freeformDir, id);
  await mkdir(dir, { recursive: true });
  const images: FreeformImage[] = [];
  const warnings = [...built.warnings];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item.error) {
      warnings.push(`第 ${i + 1} 张生成失败：${item.error.message ?? item.error.code ?? "未知错误"}`);
      continue;
    }
    let buffer: Buffer | null = null;
    if (item.b64_json) buffer = Buffer.from(item.b64_json, "base64");
    else if (item.url) {
      try {
        const downloaded = await fetch(item.url, { signal: AbortSignal.timeout(30_000) });
        if (downloaded.ok) buffer = Buffer.from(await downloaded.arrayBuffer());
      } catch { /* url 可能已失效，按失败处理 */ }
    }
    if (!buffer) {
      warnings.push(`第 ${i + 1} 张没有可保存的图片数据，已跳过`);
      continue;
    }
    const name = `${String(images.length + 1).padStart(2, "0")}.jpg`;
    const output = path.join(dir, name);
    const info = await sharp(buffer).jpeg({ quality: 92 }).toFile(output);
    images.push({ url: `/data/freeform/${id}/${name}`, width: info.width, height: info.height, bytes: info.size });
  }
  if (!images.length) throw new Error("图片接口返回的数据无法保存，请稍后重试");
  const usage: FreeformUsage | null = payload.usage ? {
    generatedImages: payload.usage.generated_images,
    inputImages: payload.usage.input_images,
    outputTokens: payload.usage.output_tokens,
    totalTokens: payload.usage.total_tokens,
  } : null;
  const result: FreeformResult = {
    id,
    createdAt: new Date().toISOString(),
    model,
    size: built.size,
    prompt: built.prompt,
    request: summarizeRequest(built.body),
    images,
    usage,
    warnings,
  };
  await writeFile(path.join(dir, "meta.json"), JSON.stringify(result, null, 2), "utf-8");
  return result;
}

export async function listFreeformHistory(freeformDir: string, limit = 30): Promise<FreeformResult[]> {
  let entries: string[] = [];
  try { entries = await readdir(freeformDir); } catch { return []; }
  const items: FreeformResult[] = [];
  for (const name of entries) {
    try {
      const raw = await readFile(path.join(freeformDir, name, "meta.json"), "utf-8");
      items.push(JSON.parse(raw) as FreeformResult);
    } catch { /* 跳过不完整记录 */ }
  }
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
}

export async function removeFreeform(freeformDir: string, id: string): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new BadRequestError("无效的记录编号");
  await rm(path.join(freeformDir, id), { recursive: true, force: true });
}

export const FREEFORM_INPUT_LIMITS = {
  maxReferenceBytes: ARK_INPUT_MAX_BYTES,
  maxInputPixels: ARK_INPUT_MAX_PIXELS,
  promptCharLimit: ARK_PROMPT_CHAR_LIMIT,
};