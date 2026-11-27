import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { RuntimeConfig } from './config.ts';
import { ConflictError } from './errors.ts';
import { resolveAssetSource } from './project.ts';
import { ProjectStore } from './store.ts';
import type { Asset, AssetReview, AssetUsage, Project, ReviewIssue, ReviewStatus, Sku } from './types.ts';

const reviewIssueSchema = z.object({
  code: z.string().trim().min(1).max(50),
  severity: z.enum(['info', 'warning', 'error']),
  message: z.string().trim().min(1).max(220),
}).strict();

const reviewPayloadSchema = z.object({
  verdict: z.enum(['pass', 'fail', 'needs-human']),
  score: z.number().min(0).max(100),
  summary: z.string().trim().min(1).max(320),
  issues: z.array(reviewIssueSchema).max(12).default([]),
}).strict();

const SYSTEM_PROMPT = [
  '你是淘宝商品素材审稿员，只依据提供的最终图和商品参考图判断。',
  '不得编造材质、尺寸、品牌、价格、功效或认证；看不清或不确认时必须给出 needs-human。',
  '严格一致图：商品像素应来自参考图，检查商品是否同款、外形/颜色/装饰/配件是否缺失或多出、是否混入其他款、文字是否明显遮挡商品。',
  'AI 创意图：允许重绘，但必须指出与参考图的差异和发布风险，不能当作严格一致图。',
  '只输出 JSON，不要 Markdown。JSON 结构：{"verdict":"pass|fail|needs-human","score":0-100,"summary":"一句话结论","issues":[{"code":"IDENTITY_MISMATCH","severity":"info|warning|error","message":"具体问题"}]}。',
].join('\n');

interface VisionReview {
  review: AssetReview;
  usage: AssetUsage;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '审稿过程中发生未知错误';
}

function skuFor(project: Project, asset: Asset): Sku | undefined {
  const skuId = asset.skuIds?.[0] ?? project.heroSkuId;
  return project.skus.find((sku) => sku.id === skuId)
    ?? project.skus.find((sku) => sku.id === project.heroSkuId)
    ?? project.skus[0];
}

function sourcePath(store: ProjectStore, project: Project, asset: Asset): string {
  return store.sourcePath(project, resolveAssetSource(project, asset));
}

async function hashFile(filePath: string): Promise<string | undefined> {
  try {
    return createHash('sha256').update(await readFile(filePath)).digest('hex');
  } catch {
    return undefined;
  }
}

function layoutIssues(asset: Asset): ReviewIssue[] {
  return (asset.layout?.warnings ?? []).map((message, index) => ({
    code: 'LAYOUT_WARNING_' + (index + 1),
    severity: 'warning' as const,
    message,
  }));
}

/** 本地检查只验证结构，不假装看过像素；AI 创意图无视觉模型时一律待人工。 */
export async function localReview(store: ProjectStore, project: Project, asset: Asset): Promise<AssetReview> {
  const finalPath = store.assetPath(project.id, asset.id);
  const imageHash = await hashFile(finalPath);
  const at = new Date().toISOString();
  const issues = layoutIssues(asset);
  if (asset.status !== 'completed' || !imageHash) {
    return {
      status: 'needs-human', score: 0,
      summary: '尚未生成完成，无法审稿',
      issues: [{ code: 'NOT_READY', severity: 'error', message: '素材未完成或图片文件缺失' }],
      source: 'local-check', model: 'local-check', at,
      ...(imageHash ? { imageHash } : {}),
    };
  }
  if (asset.aiCreative) {
    return {
      status: 'needs-human', score: 40,
      summary: 'AI 创意图已生成；未启用视觉审稿，必须人工核对商品外形与配件',
      issues: [{ code: 'AI_CREATIVE_MANUAL_CHECK', severity: 'warning', message: '商品像素由模型参与重绘，不能当作严格一致图' }, ...issues],
      source: 'local-check', model: 'local-check', at, imageHash,
    };
  }
  const sku = skuFor(project, asset);
  if (sku && sku.maskStatus !== 'confirmed') {
    issues.push({ code: 'MASK_UNCONFIRMED', severity: 'info', message: '该 SKU 商品层未确认，当前使用原图整图合成' });
  }
  if (asset.background) {
    issues.push({ code: 'AI_BACKGROUND_ONLY', severity: 'info', message: '只有背景由模型生成，商品与文字本地合成' });
  }
  return {
    status: 'passed', score: issues.some((issue) => issue.severity === 'warning') ? 85 : 92,
    summary: asset.background
      ? '商品像素来自原图/已确认商品层，AI 只生成空背景；结构检查通过'
      : '本地合成；商品像素与文字均未经过图像模型',
    issues,
    source: 'local-check', model: 'local-check', at, imageHash,
  };
}

function parseVisionPayload(text: string) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('视觉模型未返回 JSON');
  return reviewPayloadSchema.parse(JSON.parse(text.slice(start, end + 1)));
}

function statusFromVerdict(verdict: 'pass' | 'fail' | 'needs-human'): ReviewStatus {
  if (verdict === 'pass') return 'passed';
  if (verdict === 'fail') return 'failed';
  return 'needs-human';
}

async function visionReview(store: ProjectStore, project: Project, asset: Asset, config: RuntimeConfig): Promise<VisionReview> {
  if (!config.apiKey || !config.visionModel) throw new Error('视觉模型未配置');
  const finalPath = store.assetPath(project.id, asset.id);
  const referencePath = sourcePath(store, project, asset);
  if (!existsSync(finalPath) || !existsSync(referencePath)) throw new Error('审稿所需的图片文件不存在');
  const [finalBytes, referenceBytes] = await Promise.all([readFile(finalPath), readFile(referencePath)]);
  const sku = skuFor(project, asset);
  const facts = {
    project: project.name,
    category: project.brief.category,
    brand: project.brief.brand,
    style: project.brief.style,
    sku: sku?.name,
    facts: sku?.facts,
    unconfirmedFields: sku?.unconfirmedFields ?? [],
    assetRole: asset.role,
    aiCreative: Boolean(asset.aiCreative),
    backgroundGeneratedByAi: Boolean(asset.background),
  };
  const userText = [
    '最终图是第 1 张，商品参考图是第 2 张。',
    '请判断这张素材能否用于淘宝发布，并说明具体原因。',
    '商品事实 JSON（未确认字段不得当作事实）：',
    JSON.stringify(facts),
  ].join('\n');
  const response = await fetch(config.baseUrl + '/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + config.apiKey,
    },
    body: JSON.stringify({
      model: config.visionModel,
      temperature: 0.1,
      max_tokens: 900,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        {
          role: 'user',
          content: [
            { type: 'text', text: userText },
            { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + finalBytes.toString('base64') } },
            { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + referenceBytes.toString('base64') } },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(Math.min(config.requestTimeoutMs, 90_000)),
  });
  const payload = await response.json().catch(() => null) as {
    choices?: Array<{ message?: { content?: unknown } }>;
    usage?: { completion_tokens?: number; total_tokens?: number };
    error?: { message?: string };
  } | null;
  if (!response.ok) throw new Error(payload?.error?.message || '视觉模型返回 ' + response.status);
  const content = payload?.choices?.[0]?.message?.content;
  const text = typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((part) => typeof part === 'object' && part && 'text' in part ? String((part as { text: unknown }).text) : '').join('')
      : '';
  if (!text.trim()) throw new Error('视觉模型没有返回内容');
  const parsed = parseVisionPayload(text);
  const usage: AssetUsage = {
    inputImages: 2,
    outputTokens: payload?.usage?.completion_tokens,
    totalTokens: payload?.usage?.total_tokens,
  };
  return {
    review: {
      status: statusFromVerdict(parsed.verdict),
      score: Math.round(parsed.score),
      summary: parsed.summary,
      issues: parsed.issues,
      source: 'vision-ai',
      model: config.visionModel,
      at: new Date().toISOString(),
      usage,
      imageHash: await hashFile(finalPath),
    },
    usage,
  };
}

export interface ReviewOptions {
  assetIds?: string[];
  /** 生成结束后的自动审稿；失败只用本地检查，不阻断生成结果。 */
  auto?: boolean;
}

export async function reviewProject(
  store: ProjectStore,
  config: RuntimeConfig,
  projectId: string,
  options: ReviewOptions = {},
): Promise<Project> {
  const project = await store.get(projectId);
  if (project.status === 'generating' && !options.auto) throw new ConflictError('项目正在生成，请完成后再审稿');
  const wanted = options.assetIds?.length ? new Set(options.assetIds) : null;
  const candidates = project.assets.filter((asset) => !wanted || wanted.has(asset.id));
  const targetIds = candidates.filter((asset) => asset.status === 'completed').map((asset) => asset.id);
  const reviews = new Map<string, AssetReview>();
  const warnings: string[] = [];
  let visionCalls = 0;
  let totalTokens = 0;

  for (const assetId of targetIds) {
    const asset = project.assets.find((item) => item.id === assetId)!;
    if (config.visionConfigured && config.apiKey) {
      try {
        const result = await visionReview(store, project, asset, config);
        reviews.set(assetId, result.review);
        visionCalls += 1;
        totalTokens += result.usage.totalTokens ?? 0;
        continue;
      } catch (error) {
        const reason = errorMessage(error);
        warnings.push('素材「' + asset.name + '」视觉审稿失败：' + reason + '；已使用本地结构检查');
        console.warn('[review] 视觉审稿失败，已回退本地检查：', reason);
      }
    }
    reviews.set(assetId, await localReview(store, project, asset));
  }

  return store.update(projectId, (latest) => {
    for (const [assetId, review] of reviews) {
      const target = latest.assets.find((asset) => asset.id === assetId);
      if (target) target.review = review;
    }
    latest.usage ??= { imageCalls: 0, successfulImages: 0, visionCalls: 0, totalTokens: 0 };
    latest.usage.successfulImages ??= latest.assets.filter((asset) => asset.status === 'completed').length;
    latest.usage.visionCalls += visionCalls;
    latest.usage.totalTokens += totalTokens;
    // 单张复审只更新该素材，但项目审稿汇总始终覆盖全部已审素材，避免顶部看起来像未审。
    const reviewed = latest.assets.map((asset) => asset.review).filter((review): review is AssetReview => Boolean(review));
    latest.review = {
      at: new Date().toISOString(),
      ...(config.visionConfigured && config.visionModel ? { model: config.visionModel } : { model: 'local-check' }),
      checked: reviewed.length,
      passed: reviewed.filter((review) => review.status === 'passed').length,
      failed: reviewed.filter((review) => review.status === 'failed').length,
      needsHuman: reviewed.filter((review) => review.status === 'needs-human').length,
      skipped: latest.assets.length - reviewed.length,
      warnings,
    };
  });
}
