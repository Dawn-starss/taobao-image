import { z } from "zod";

export const MAX_TITLE_LENGTH = 30;

export const briefSchema = z.object({
  // 类目可以为空：零输入时由创意方案使用「商品」等中性称呼，不阻塞创建。
  category: z.string().trim().max(40),
  brand: z.string().trim().max(40),
  style: z.string().trim().max(60),
  audience: z.string().trim().max(60),
  extraInfo: z.string().trim().max(1000),
  // 一句话需求只影响创意方向，不作为商品事实参与文案。
  request: z.string().trim().max(200).optional().default(""),
}).strict();

const titleSchema = z.string().trim().min(1).max(MAX_TITLE_LENGTH);

export const listingCopySchema = z.object({
  titles: z.array(titleSchema).min(1).max(5),
  selectedTitle: titleSchema,
  sellingPoints: z.array(z.object({
    title: z.string().trim().min(1).max(20),
    description: z.string().trim().min(1).max(160),
  }).strict()).min(1).max(6),
  detailSections: z.array(z.object({
    heading: z.string().trim().min(1).max(30),
    body: z.string().trim().min(1).max(600),
  }).strict()).min(1).max(8),
  keywords: z.array(z.string().trim().min(1).max(20)).max(12),
  skuSuggestions: z.array(z.string().trim().min(1).max(50)).max(8),
}).strict();

export const generationModeSchema = z.enum(["auto", "offline", "ai"]);
export const automationModeSchema = z.enum(["one-click", "guided", "advanced"]);
export const consistencyModeSchema = z.enum(["strict", "ai-creative"]);

export const assetPlanSchema = z.object({
  main: z.number().int().min(0).max(10),
  detail: z.number().int().min(0).max(30),
  skuPerSku: z.number().int().min(0).max(5),
}).strict();

export const skuInputSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,79}$/),
  name: z.string().trim().min(1, "请填写 SKU 名称").max(60),
  sourceImageIds: z.array(z.string().min(1)).min(1).max(8),
  coverImageId: z.string().min(1),
  facts: z.object({
    color: z.string().trim().max(100),
    material: z.string().trim().max(100),
    size: z.string().trim().max(100),
    notes: z.string().trim().max(500),
  }).strict(),
  unconfirmedFields: z.array(z.string().trim().min(1).max(30)).max(20),
  price: z.string().trim().max(60).optional(),
  stock: z.string().trim().max(60).optional(),
  code: z.string().trim().max(120).optional(),
}).strict();

export const createBriefSchema = briefSchema;

export const patchProjectSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  brief: briefSchema.optional(),
  copy: listingCopySchema.optional(),
  skus: z.array(skuInputSchema).min(1).max(8).optional(),
  heroSkuId: z.string().min(1).optional(),
  assetPlan: assetPlanSchema.optional(),
  automationMode: automationModeSchema.optional(),
  consistencyMode: consistencyModeSchema.optional(),
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: "至少提供一个需要更新的字段",
});

export const layoutTemplateSchema = z.enum(["clean", "editorial", "poster"]);

export const layoutOverrideSchema = z.object({
  templateId: layoutTemplateSchema.optional(),
  headline: z.string().trim().max(60).optional(),
  subline: z.string().trim().max(80).optional(),
  productScale: z.number().min(0.5).max(1.4).optional(),
  offsetX: z.number().int().min(-220).max(220).optional(),
  offsetY: z.number().int().min(-220).max(220).optional(),
}).strict();

export const assetPatchSchema = z.object({
  locked: z.boolean(),
}).strict();

export const regenerateAssetSchema = z.object({
  prompt: z.string().trim().min(1).max(4000).optional(),
}).strict();

export const planRequestSchema = z.object({
  request: z.string().trim().max(200).optional(),
  useTextAi: z.boolean().optional(),
}).strict();

export const planApplySchema = z.object({
  reusePlan: z.boolean().optional(),
}).strict();

// 「自由创作」栏目的请求参数。multipart 表单值都是字符串，由 app.ts 转换后交给本 schema。
export const freeformRequestSchema = z.object({
  prompt: z.string().trim().min(1, "请填写画面描述").max(2000),
  model: z.string().trim().max(120).optional(),
  sizeMode: z.enum(["tier", "exact"]),
  tier: z.string().trim().max(20).optional(),
  aspectRatio: z.string().trim().max(20).optional(),
  exactWidth: z.number().int().min(16).max(8192).optional(),
  exactHeight: z.number().int().min(16).max(8192).optional(),
  optimizeMode: z.enum(["standard", "fast"]),
  groupImages: z.boolean(),
  maxImages: z.number().int().min(1).max(15),
  watermark: z.boolean(),
}).strict();
export type FreeformRequest = z.infer<typeof freeformRequestSchema>;

export function firstValidationMessage(error: z.ZodError): string {
  return error.issues[0]?.message ?? "请求数据校验失败";
}