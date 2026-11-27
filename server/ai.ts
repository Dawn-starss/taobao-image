import { readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { RuntimeConfig } from './config.ts';
import { listingCopySchema } from './schemas.ts';
import type { Asset, ListingCopy, Project } from './types.ts';
import { ARK_PROMPT_CHAR_LIMIT, arkRequestExtras, referenceImageMime, requestImageSize } from './ark.ts';

async function sourceDataUrl(sourcePath: string): Promise<string> {
  const buffer = await readFile(sourcePath);
  const mime = referenceImageMime(path.extname(sourcePath));
  return `data:${mime};base64,${buffer.toString('base64')}`;
}

export async function responseError(response: Response, action: string): Promise<never> {
  let detail = '';
  try { detail = (await response.text()).replace(/\s+/g, ' ').slice(0, 400); } catch { /* body unreadable */ }
  throw new Error(`${action}失败（HTTP ${response.status}）${detail ? `：${detail}` : ''}`);
}

interface ArkImageItem {
  b64_json?: string;
  url?: string;
  size?: string;
  error?: { code?: string; message?: string };
}
interface ArkImageResponse {
  data?: ArkImageItem[];
  error?: { code?: string; message?: string };
  usage?: { generated_images?: number; input_images?: number; output_tokens?: number; total_tokens?: number };
}

export async function generateAiImage(sourcePath: string, outputPath: string, asset: Asset,
  config: RuntimeConfig): Promise<void> {
  if (!config.apiKey) throw new Error('AI 图片生成未配置，请设置 AI_API_KEY 与 AI_IMAGE_MODEL');
  if (asset.prompt.length > ARK_PROMPT_CHAR_LIMIT) {
    console.warn(`[ark] 提示词 ${asset.prompt.length} 字，超过 ${ARK_PROMPT_CHAR_LIMIT} 字建议上限，可能丢失细节`);
  }
  const response = await fetch(`${config.baseUrl}/images/generations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
    body: JSON.stringify({
      prompt: asset.prompt,
      model: config.imageModel,
      size: requestImageSize(asset.width, asset.height),
      response_format: 'b64_json',
      image: await sourceDataUrl(sourcePath),
      ...arkRequestExtras(config.imageModel),
    }),
    signal: AbortSignal.timeout(config.requestTimeoutMs),
  });
  if (!response.ok) return responseError(response, 'AI 图片生成');
  const payload = await response.json() as ArkImageResponse;
  if (payload.error) {
    throw new Error(`AI 图片接口返回错误：${payload.error.code ?? ''} ${payload.error.message ?? ''}`.trim());
  }
  const items = payload.data ?? [];
  if (!items.length) throw new Error('AI 图片接口未返回图片数据');
  if (items.length > 1) {
    console.warn(`[ark] 接口返回 ${items.length} 张图，本应用按单图处理，只取第 1 张`);
  }
  const result = items[0];
  if (result.error) {
    throw new Error(`AI 图片生成失败：${result.error.code ?? ''} ${result.error.message ?? ''}`.trim());
  }
  if (payload.usage) {
    console.info(`[ark] 用量 generated_images=${payload.usage.generated_images ?? '?'} output_tokens=${payload.usage.output_tokens ?? '?'}`);
  }
  let bytes: Buffer;
  if (result.b64_json) {
    bytes = Buffer.from(result.b64_json, 'base64');
  } else if (result.url) {
    // url 模式返回的链接 24 小时后失效，须立即下载；我们默认请求 b64_json，此处仅作兼容。
    const download = await fetch(result.url, { signal: AbortSignal.timeout(config.requestTimeoutMs) });
    if (!download.ok) return responseError(download, 'AI 图片下载');
    bytes = Buffer.from(await download.arrayBuffer());
  } else {
    throw new Error('AI 图片接口未返回图片数据');
  }
  await sharp(bytes, { limitInputPixels: 80_000_000 }).rotate()
    .resize(asset.width, asset.height, { fit: 'cover' })
    .jpeg({ quality: 92, mozjpeg: true }).toFile(outputPath);
}

function parseJsonContent(content: string): unknown {
  const stripped = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  return JSON.parse(stripped);
}

// Chat models often return list fields as a single comma-separated string.
// Normalize them so a slightly loose model reply still validates.
function normalizeCopyPayload(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const raw = value as Record<string, unknown>;
  const normalized: Record<string, unknown> = { ...raw };
  for (const key of ['titles', 'sellingPoints', 'detailSections', 'keywords', 'skuSuggestions']) {
    const field = normalized[key];
    if (typeof field === 'string') {
      normalized[key] = field.split(/[,，、\/\n]+/).map(part => part.trim()).filter(Boolean);
    }
  }
  return normalized;
}

function postChat(config: RuntimeConfig, messages: unknown[], jsonMode: boolean): Promise<Response> {
  return fetch(`${config.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
    body: JSON.stringify({
      model: config.textModel,
      temperature: 0.7,
      ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
      messages,
    }),
    signal: AbortSignal.timeout(config.requestTimeoutMs),
  });
}

export async function generateAiCopy(project: Project, sourcePath: string,
  config: RuntimeConfig): Promise<ListingCopy> {
  if (!config.apiKey || !config.textModel) throw new Error('AI 文案生成未配置');
  const image = await sourceDataUrl(sourcePath);
  const messages = [
    {
      role: 'system',
      content: '你是电商文案编辑。只输出符合要求的 JSON，不要输出 Markdown。不能虚构材质、功效、认证、销量或服务承诺。每个标题最多30个字符。输出字段必须为 titles(3条), selectedTitle, sellingPoints({title,description}数组，3条), detailSections({heading,body}数组，3段), keywords, skuSuggestions。',
    },
    {
      role: 'user',
      content: [
        { type: 'text', text: `请根据商品图和资料撰写上架文案。商品资料：${JSON.stringify(project.brief)}。未确认的信息请用选购提示表达。` },
        { type: 'image_url', image_url: { url: image } },
      ],
    },
  ];
  let response = await postChat(config, messages, true);
  // Some OpenAI-compatible gateways do not accept response_format; retry once without it.
  if (!response.ok && response.status === 400) response = await postChat(config, messages, false);
  if (!response.ok) return responseError(response, 'AI 文案生成');
  const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
  const content = payload.choices?.[0]?.message?.content;
  if (!content) throw new Error('AI 文案接口未返回内容');
  return listingCopySchema.parse(normalizeCopyPayload(parseJsonContent(content)));
}
