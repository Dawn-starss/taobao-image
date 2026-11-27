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
export const assetStrategySchema = z.enum(["strict", "ai-creative"]);
export const lockedFieldSchema = z.enum(["copy", "name", "brief", "title", "subline", "layout", "palette", "font", "layers", "analysis", "storyboard"]);
export const aspectRatioSchema = z.enum(["1:1", "4:5", "3:4", "16:9", "9:16"]);
export const sizesSchema = z.object({ main: aspectRatioSchema, detail: aspectRatioSchema, sku: aspectRatioSchema }).strict();
export const layerNameSchema = z.enum(["background", "decoration", "product", "shadow", "text"]);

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

const storyboardFieldsSchema = z.object({
  kind: z.enum(["main", "detail", "sku"]),
  role: z.string().trim().min(1).max(60),
  skuId: z.string().min(1).optional(),
  templateId: z.enum(["clean", "editorial", "poster"]).optional(),
  headline: z.string().trim().max(120).optional(),
  subline: z.string().trim().max(200).optional(),
}).strict();

export const patchProjectSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  brief: briefSchema.optional(),
  copy: listingCopySchema.optional(),
  skus: z.array(skuInputSchema).min(1).max(8).optional(),
  heroSkuId: z.string().min(1).optional(),
  assetPlan: assetPlanSchema.optional(),
  sizes: sizesSchema.optional(),
  customStoryboards: z.array(storyboardFieldsSchema.extend({ id: z.string().min(1).max(120).optional() })).max(40).optional(),
  automationMode: automationModeSchema.optional(),
  consistencyMode: consistencyModeSchema.optional(),
  lockedFields: z.array(lockedFieldSchema).max(11).optional(),
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: "至少提供一个需要更新的字段",
});

export const layoutTemplateSchema = z.enum(["clean", "editorial", "poster"]);

export const layoutOverrideSchema = z.object({
  fontId: z.enum(["sans", "serif", "rounded", "mono"]).optional(),
  palette: z.array(z.string().regex(/^#[0-9a-fA-F]{6}$/)).length(4).optional(),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  textColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  decoration: z.enum(["none", "dots", "lines", "frame"]).optional(),
  layerOrder: z.array(layerNameSchema).length(5).optional(),
  textBehindProduct: z.boolean().optional(),
  templateId: layoutTemplateSchema.optional(),
  headline: z.string().trim().max(60).optional(),
  subline: z.string().trim().max(80).optional(),
  productScale: z.number().min(0.5).max(1.4).optional(),
  offsetX: z.number().int().min(-220).max(220).optional(),
  offsetY: z.number().int().min(-220).max(220).optional(),
  productRotation: z.number().min(-20).max(20).optional(),
  showShadow: z.boolean().optional(),
  showText: z.boolean().optional(),
  showFooter: z.boolean().optional(),
}).strict();

export const assetPatchSchema = z.object({
  locked: z.boolean().optional(),
  strategy: assetStrategySchema.nullable().optional(),
}).strict().refine((value) => value.locked !== undefined || value.strategy !== undefined, {
  message: "至少提供一个需要更新的字段",
});

export const regenerateAssetSchema = z.object({
  prompt: z.string().trim().min(1).max(4000).optional(),
}).strict();

export const storyboardCreateSchema = storyboardFieldsSchema;

export const planRequestSchema = z.object({
  request: z.string().trim().max(200).optional(),
  useTextAi: z.boolean().optional(),
}).strict();

export const promptGroupSaveSchema = z.object({
  prompts: z.record(z.string().min(1).max(80), z.string().trim().min(1).max(300)),
}).strict().refine((value) => Object.keys(value.prompts).length > 0, {
  message: "没有要保存的提示词",
});

export const planApplySchema = z.object({
  reusePlan: z.boolean().optional(),
}).strict();


export const compositeLayoutSchema = z.enum(["row", "stack", "overlap"]);

const compositeItemSchema = z.object({
  skuId: z.string().min(1).max(80),
  scale: z.number().min(0.4).max(1.5),
  offsetX: z.number().int().min(-400).max(400),
  offsetY: z.number().int().min(-400).max(400),
}).strict();

const compositeBase = {
  name: z.string().trim().min(1).max(60),
  skuIds: z.array(z.string().min(1).max(80)).min(2).max(6),
  layout: compositeLayoutSchema,
  width: z.number().int().min(600).max(1400),
  height: z.number().int().min(600).max(1400),
  templateId: layoutTemplateSchema,
  headline: z.string().trim().max(60),
  subline: z.string().trim().max(80),
  items: z.array(compositeItemSchema).max(6),
};

export const compositeCreateSchema = z.object({
  name: compositeBase.name.optional(),
  skuIds: compositeBase.skuIds,
  layout: compositeBase.layout.default("row"),
  width: compositeBase.width.default(1000),
  height: compositeBase.height.default(1000),
  templateId: compositeBase.templateId.default("clean"),
  headline: compositeBase.headline.optional(),
  subline: compositeBase.subline.optional(),
  items: compositeBase.items.optional(),
}).strict();

export const compositePatchSchema = z.object({
  name: compositeBase.name.optional(),
  skuIds: compositeBase.skuIds.optional(),
  layout: compositeBase.layout.optional(),
  width: compositeBase.width.optional(),
  height: compositeBase.height.optional(),
  templateId: compositeBase.templateId.optional(),
  headline: compositeBase.headline.optional(),
  subline: compositeBase.subline.optional(),
  items: compositeBase.items.optional(),
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: "至少提供一个需要更新的字段",
});

// 审稿：默认审全部已完成素材；也可只审指定素材，auto 供生成流程内部复用。
export const reviewRequestSchema = z.object({
  assetIds: z.array(z.string().trim().min(1).max(80)).max(60).optional(),
  auto: z.boolean().optional(),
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

const localSegmentationPointSchema = z.object({
  x: z.number().finite().min(0),
  y: z.number().finite().min(0),
  label: z.union([z.literal(0), z.literal(1)]).optional(),
}).strict()

export const localSegmentationSchema = z.object({
  method: z.enum(["rembg", "birefnet", "sam"]),
  points: z.array(localSegmentationPointSchema).max(64).optional(),
  box: z.tuple([
    z.number().finite().min(0),
    z.number().finite().min(0),
    z.number().finite().min(0),
    z.number().finite().min(0),
  ]).refine(value => value[2] > value[0] && value[3] > value[1], { message: "框选区域必须大于 0" }).optional(),
  mergeExisting: z.boolean().optional().default(false),
}).strict().refine(value => value.method !== "sam" || !!value.points?.length || !!value.box, {
  message: "SAM 分割至少需要一个点选或框选区域",
})

export function firstValidationMessage(error: z.ZodError): string {
  return error.issues[0]?.message ?? "请求数据校验失败";
}