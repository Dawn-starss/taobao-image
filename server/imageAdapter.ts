import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { arkRequestExtras, modelCapabilities, referenceImageMime, requestImageSize, type ArkCapabilities } from './ark.ts';
import type { RuntimeConfig } from './config.ts';
import type { AssetUsage } from './types.ts';

/** 一张参考图。skuId 用于阻止 AI 创意图跨 SKU 混参考。 */
export interface ImageReference {
  path: string;
  skuId?: string;
  sourceId?: string;
}

export type ImagePurpose = 'creative' | 'empty-background';

export interface ImageGenerationResult {
  bytes: Buffer;
  model: string;
  size: string;
  usage?: AssetUsage;
  request: ImageRequestRecord;
}

export interface ImageRequestRecord {
  mode: ImagePurpose;
  model: string;
  size: string;
  referenceCount: number;
  referenceSkuIds: string[];
  extras: string[];
  promptChars: number;
}

export interface ImageRoute {
  model: string;
  capabilities: ArkCapabilities;
  maxReferences: number;
  /** 空背景只需要文字提示词，任何图像模型都可执行；商品参考图必须遵守上限。 */
  supportsEmptyBackground: boolean;
}

export function resolveImageRoute(model: string): ImageRoute {
  const capabilities = modelCapabilities(model);
  return {
    model,
    capabilities,
    maxReferences: Math.max(1, capabilities.maxReferences),
    supportsEmptyBackground: true,
  };
}

async function referenceDataUrl(reference: ImageReference): Promise<string> {
  const buffer = await readFile(reference.path);
  const mime = referenceImageMime(path.extname(reference.path));
  return 'data:' + mime + ';base64,' + buffer.toString('base64');
}

async function responseError(response: Response, action: string): Promise<never> {
  let detail = '';
  try { detail = (await response.text()).replace(/\s+/g, ' ').slice(0, 400); } catch { /* body unreadable */ }
  throw new Error(action + '失败（HTTP ' + response.status + '）' + (detail ? '：' + detail : ''));
}

interface ArkImageItem { b64_json?: string; url?: string; error?: { code?: string; message?: string } }
interface ArkImageResponse {
  data?: ArkImageItem[];
  error?: { code?: string; message?: string };
  usage?: { generated_images?: number; input_images?: number; output_tokens?: number; total_tokens?: number };
}

/**
 * 统一模型路由：严格一致只发空背景提示词（完全不带 image 字段）；
 * AI 自主才发送当前 SKU 的参考图。未知模型按 1 张参考图处理，不发送任何未验证扩展字段。
 */
export async function requestImageGeneration(input: {
  prompt: string;
  width: number;
  height: number;
  purpose: ImagePurpose;
  references: ImageReference[];
  config: RuntimeConfig;
}): Promise<ImageGenerationResult> {
  const { config, purpose } = input;
  if (!config.apiKey) throw new Error('AI 图片生成未配置，请设置 AI_API_KEY 与 AI_IMAGE_MODEL');
  const route = resolveImageRoute(config.imageModel);
  const creative = purpose === 'creative';
  const references = creative ? input.references : [];
  if (creative && references.length === 0) {
    throw new Error('AI 自主生成需要至少一张当前 SKU 的参考图');
  }
  const skuIds = Array.from(new Set(references.map((item) => item.skuId).filter((value): value is string => Boolean(value))));
  if (skuIds.length > 1) {
    throw new Error('参考图来自多个 SKU，已阻止跨款混参考；请按 SKU 分别生成');
  }
  const selected = references.slice(0, route.maxReferences);
  const dataUrls: string[] = [];
  for (const reference of selected) dataUrls.push(await referenceDataUrl(reference));
  const size = requestImageSize(input.width, input.height, route.capabilities.maxPixels);
  const extras = arkRequestExtras(config.imageModel, { watermark: false });
  const body: Record<string, unknown> = {
    prompt: input.prompt,
    model: config.imageModel,
    size,
    response_format: 'b64_json',
    ...extras,
  };
  if (dataUrls.length) body.image = dataUrls.length === 1 ? dataUrls[0] : dataUrls;
  const response = await fetch(config.baseUrl + '/images/generations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.apiKey },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(config.requestTimeoutMs),
  });
  if (!response.ok) return responseError(response, 'AI 图片生成');
  const payload = await response.json() as ArkImageResponse;
  if (payload.error) {
    throw new Error(('AI 图片接口返回错误：' + (payload.error.code ?? '') + ' ' + (payload.error.message ?? '')).trim());
  }
  const items = payload.data ?? [];
  if (!items.length) throw new Error('AI 图片接口未返回图片数据');
  if (items.length > 1) console.warn('[ark] 接口返回 ' + items.length + ' 张图，本应用按单图处理，只取第 1 张');
  const first = items[0];
  if (first.error) {
    throw new Error(('AI 图片生成失败：' + (first.error.code ?? '') + ' ' + (first.error.message ?? '')).trim());
  }
  let bytes: Buffer;
  if (first.b64_json) {
    bytes = Buffer.from(first.b64_json, 'base64');
  } else if (first.url) {
    const download = await fetch(first.url, { signal: AbortSignal.timeout(config.requestTimeoutMs) });
    if (!download.ok) return responseError(download, 'AI 图片下载');
    bytes = Buffer.from(await download.arrayBuffer());
  } else {
    throw new Error('AI 图片接口未返回图片数据');
  }
  const usage = payload.usage ? {
    generatedImages: payload.usage.generated_images,
    inputImages: payload.usage.input_images,
    outputTokens: payload.usage.output_tokens,
    totalTokens: payload.usage.total_tokens,
  } : undefined;
  return {
    bytes,
    model: config.imageModel,
    size,
    usage,
    request: {
      mode: purpose,
      model: config.imageModel,
      size,
      referenceCount: dataUrls.length,
      referenceSkuIds: skuIds,
      extras: Object.keys(extras),
      promptChars: input.prompt.length,
    },
  };
}
