import type { AssetLayout } from './layout.ts';

export interface UploadedImage {
  id: string;
  name: string;
  url: string;
  size: number;
  mimeType: string;
}

export interface Brief {
  category: string;
  brand: string;
  style: string;
  audience: string;
  extraInfo: string;
  /** 轻量定制/高级编辑时用户的一句话需求，只影响创意方向，不作为商品事实。 */
  request?: string;
}

export interface ListingCopy {
  titles: string[];
  selectedTitle: string;
  sellingPoints: { title: string; description: string }[];
  detailSections: { heading: string; body: string }[];
  keywords: string[];
  skuSuggestions: string[];
}

export interface DesignDna {
  name: string;
  concept: string;
  palette: string[];
  lighting: string;
  scene: string;
  composition: string;
  props: string;
  typography: string;
  density: '克制' | '均衡' | '丰富';
  copyAngle: string;
}

export type PlanSource = 'local' | 'text-ai' | 'vision-ai';

export interface PlanStoryboardItem {
  assetId: string;
  kind: AssetKind;
  role: string;
  skuId?: string;
  purpose: string;
  templateId: 'clean' | 'editorial' | 'poster';
  headline: string;
  subline: string;
  prompt: string;
}

export interface PlanOmission {
  field: string;
  reason: string;
}

export interface PlanCapabilities {
  textAi: boolean;
  visionAi: boolean;
  imageAi: boolean;
}

/** 创意方案只描述方向、分镜与文案；应用前不写文案、不改排版。 */
export interface CreativePlan {
  version: 1;
  createdAt: string;
  source: PlanSource;
  seed: string;
  analysisNote: string;
  automationMode: AutomationMode;
  consistencyMode: ConsistencyMode;
  designDna: DesignDna;
  heroSkuId: string;
  heroReason: string;
  assetPlan: AssetPlan;
  storyboard: PlanStoryboardItem[];
  copy: ListingCopy;
  omissions: PlanOmission[];
  warnings: string[];
  capabilities: PlanCapabilities;
  appliedAt?: string;
}

export type AutomationMode = 'one-click' | 'guided' | 'advanced';
export type ConsistencyMode = 'strict' | 'ai-creative';
export type MaskStatus = 'pending' | 'needs-review' | 'confirmed';

export interface SkuFacts {
  color: string;
  material: string;
  size: string;
  notes: string;
}

export interface SkuInput {
  id: string;
  name: string;
  sourceImageIds: string[];
  coverImageId: string;
  facts: SkuFacts;
  unconfirmedFields: string[];
  price?: string;
  stock?: string;
  code?: string;
}

export type SkuMaskKind = 'alpha' | 'white-background' | 'auto-edge' | 'local-rembg' | 'local-birefnet' | 'local-sam';
export type SkuMaskSource = 'auto' | 'manual' | 'local-model';

export interface Sku extends SkuInput {
  order: number;
  maskStatus: MaskStatus;
  maskPath?: string;
  productLayerPath?: string;
  sourceHash?: string;
  maskSourceHash?: string;
  maskHash?: string;
  productLayerHash?: string;
  maskUpdatedAt?: string;
  maskKind?: SkuMaskKind;
  maskCoverage?: number;
  maskSource?: SkuMaskSource;
}

export interface AssetPlan {
  main: number;
  detail: number;
  skuPerSku: number;
}

export type AssetKind = 'main' | 'detail' | 'sku';
export type AssetStatus = 'pending' | 'generating' | 'completed' | 'failed';
/** strict 只用原图/已确认商品层本地合成；ai-creative 才允许把商品交给生成模型重画。 */
export type AssetStrategy = 'strict' | 'ai-creative';
export type LockedField = 'copy' | 'name' | 'brief' | 'title' | 'subline' | 'layout' | 'palette' | 'font' | 'layers' | 'analysis' | 'storyboard';

export type LayerName = 'background' | 'decoration' | 'product' | 'shadow' | 'text';
export type FontId = 'sans' | 'serif' | 'rounded' | 'mono';
export type AspectRatio = '1:1' | '4:5' | '3:4' | '16:9' | '9:16';

export interface ProductPixelAnalysis {
  sourceImageId: string;
  sourceHash: string;
  width: number;
  height: number;
  dominantColors: string[];
  background: { type: 'white' | 'light' | 'dark' | 'color' | 'transparent'; hex: string; ratio: number };
  occupancy: number;
  brightness: number;
  saturation: number;
  contrast: number;
  analyzedAt: string;
  note: string;
}

export interface EditHistorySnapshot {
  assets: Asset[];
  copy: ListingCopy | null;
  creativePlan?: CreativePlan;
  analysis?: Project['analysis'];
  customStoryboards?: CustomStoryboardInput[];
  removedAssetIds?: string[];
  sizes?: Project['sizes'];
  lockedFields?: Project['lockedFields'];
  skus?: Sku[];
  brief?: Brief;
  name?: string;
  heroSkuId?: string;
  automationMode?: AutomationMode;
  consistencyMode?: ConsistencyMode;
}

export interface EditHistoryEntry {
  id: string;
  at: string;
  action: string;
  summary: string;
  snapshot: EditHistorySnapshot;
}

export interface CustomStoryboardInput {
  id?: string
  kind: AssetKind;
  role: string;
  skuId?: string;
  templateId?: 'clean' | 'editorial' | 'poster';
  headline?: string;
  subline?: string;
}

export interface AssetUsage {
  generatedImages?: number;
  inputImages?: number;
  outputTokens?: number;
  totalTokens?: number;
}

/** 严格一致下由图像模型生成的只有空背景；商品层与文字始终本地合成。 */
export interface AssetBackground {
  url: string;
  model: string;
  prompt: string;
  size: string;
  generatedAt: string;
  usage?: AssetUsage;
}

export type AssetRequestMode = 'local' | 'empty-background' | 'creative';
export type AssetBatch = 'main' | 'detail' | 'sku' | 'single';

/** 每个素材最近一次出图请求的可核对记录，不含原始参考图与密钥。 */
export interface AssetRequestLog {
  mode: AssetRequestMode;
  batch: AssetBatch;
  model?: string;
  size?: string;
  referenceCount: number;
  referenceSkuIds: string[];
  extras: string[];
  promptChars: number;
  at: string;
  fallback?: string;
}

/** 用户上传并本地裁切的背景；优先于 AI 空背景，不请求图像模型。 */
export interface AssetCustomBackground {
  url: string;
  width: number;
  height: number;
  uploadedAt: string;
}

export type CompositeLayout = 'row' | 'stack' | 'overlap';

export interface CompositeItem {
  skuId: string;
  productLayerHash: string;
  scale: number;
  offsetX: number;
  offsetY: number;
}

/** 仅在用户显式选择多个已确认 SKU 后生成，只进入公共素材库，不替换任何上架素材。 */
export interface Composite {
  id: string;
  name: string;
  skuIds: string[];
  layout: CompositeLayout;
  width: number;
  height: number;
  templateId: 'clean' | 'editorial' | 'poster';
  headline: string;
  subline: string;
  items: CompositeItem[];
  url: string;
  createdAt: string;
  updatedAt: string;
  warnings: string[];
  stale?: boolean;
}

export type AssetPromptKind = 'product' | 'background' | 'creative';
export interface PromptGroupAsset { assetId: string; name: string; role: string; prompt: string; promptKind: AssetPromptKind; locked: boolean }
export interface PromptGroup { id: string; name: string; kind: AssetKind; assets: PromptGroupAsset[] }

export type ReviewStatus = 'passed' | 'failed' | 'needs-human';
export type ReviewSeverity = 'info' | 'warning' | 'error';

export interface ReviewIssue {
  code: string;
  severity: ReviewSeverity;
  message: string;
}

/** 审稿只评价当前图片；重新生成或本地重排会作废旧结果。 */
export interface AssetReview {
  status: ReviewStatus;
  score: number;
  summary: string;
  issues: ReviewIssue[];
  source: 'local-check' | 'vision-ai';
  model?: string;
  at: string;
  usage?: AssetUsage;
  imageHash?: string;
}

export interface ProjectReview {
  at: string;
  model?: string;
  checked: number;
  passed: number;
  failed: number;
  needsHuman: number;
  skipped: number;
  warnings: string[];
}

export interface ProjectUsage {
  /** 图像模型尝试次数；失败也计入，避免预算被无限重试绕过。 */
  imageCalls: number;
  /** 实际成功产出并落盘的图片数量（含离线合成与本地重排）。 */
  successfulImages: number;
  visionCalls: number;
  totalTokens: number;
}

/** 主推 SKU 的第一张 AI 图作为视觉基准，供后续素材对照。 */
export interface HeroAnchor {
  assetId: string;
  url: string;
  skuId: string;
  at: string;
}

export interface Asset {
  id: string;
  kind: AssetKind;
  name: string;
  role: string;
  width: number;
  height: number;
  url: string;
  status: AssetStatus;
  prompt: string;
  provider: string;
  skuIds: string[];
  /** 用户自定义分镜的稳定标识；删除后不会因重排重新出现。 */
  customStoryboardId?: string;
  layout?: AssetLayout;
  locked?: boolean;
  /** 素材级覆盖；缺省跟随项目 consistencyMode。 */
  strategy?: AssetStrategy;
  aiCreative?: boolean;
  model?: string;
  usage?: AssetUsage;
  /** 严格一致时本地合成所用的 AI 空背景；不含商品像素。 */
  background?: AssetBackground;
  /** 用户上传的本地背景，优先于 AI 空背景，不产生模型调用。 */
  customBackground?: AssetCustomBackground;
  /** 最近一次出图请求的参数快照，便于核对模型切换与计费。 */
  request?: AssetRequestLog;
  /** 当前提示词对应商品图、空背景还是 AI 创意图。 */
  promptKind?: AssetPromptKind;
  /** 最近一次审稿结果；图片变化后由生成/重排清除。 */
  review?: AssetReview;
  error?: string;
}

export type GenerationMode = 'auto' | 'offline' | 'ai';

export interface Project {
  schemaVersion: number;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  status: 'draft' | 'generating' | 'completed' | 'failed';
  sourceImages: UploadedImage[];
  skus: Sku[];
  heroSkuId: string;
  assetPlan: AssetPlan;
  automationMode: AutomationMode;
  consistencyMode: ConsistencyMode;
  /** 被锁定的字段不会被方案/文案 AI 覆盖，手动编辑不受影响。 */
  lockedFields: LockedField[];
  brief: Brief;
  creativePlan?: CreativePlan;
  copy: ListingCopy | null;
  assets: Asset[];
  composites: Composite[];
  generationMode: GenerationMode;
  progress: number;
  /** 项目级用量；用于图像次数上限与审稿记录。 */
  usage?: ProjectUsage;
  /** 最近一次批量/手动审稿汇总。 */
  review?: ProjectReview;
  /** 主推 SKU 的视觉基准，仅 AI 自主主推图完成后写入。 */
  heroAnchor?: HeroAnchor;
  analysis?: Record<string, ProductPixelAnalysis>;
  sizes?: Record<AssetKind, AspectRatio>;
  customStoryboards?: CustomStoryboardInput[];
  removedAssetIds?: string[];
  history?: EditHistoryEntry[];
  error?: string;
}