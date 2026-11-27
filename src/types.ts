export type GenerationMode = 'auto' | 'offline' | 'ai'
export type AssetKind = 'main' | 'detail' | 'sku'
export type AssetStatus = 'pending' | 'generating' | 'completed' | 'failed'
export type AutomationMode = 'one-click' | 'guided' | 'advanced'
export type ConsistencyMode = 'strict' | 'ai-creative'
export type AssetStrategy = 'strict' | 'ai-creative'
export type LockedField = 'copy' | 'name' | 'brief' | 'title' | 'subline' | 'layout' | 'palette' | 'font' | 'layers' | 'analysis' | 'storyboard'
export type AspectRatio = '1:1' | '4:5' | '3:4' | '16:9' | '9:16'
export type FontId = 'sans' | 'serif' | 'rounded' | 'mono'
export type LayerName = 'background' | 'decoration' | 'product' | 'shadow' | 'text'
export interface ProductPixelAnalysis {
  sourceImageId: string; sourceHash: string; width: number; height: number; dominantColors: string[]
  background: { type: 'white' | 'light' | 'dark' | 'color' | 'transparent'; hex: string; ratio: number }
  occupancy: number; brightness: number; saturation: number; contrast: number; analyzedAt: string; note: string
}
export interface CustomStoryboardInput {
  id?: string; kind: AssetKind; role: string; skuId?: string
  templateId?: LayoutTemplateId; headline?: string; subline?: string
}
export interface EditHistoryEntry {
  id: string; at: string; action: string; summary: string
  snapshot: { assets: Asset[]; copy: ListingCopy | null; creativePlan?: CreativePlan; analysis?: Project['analysis']; customStoryboards?: CustomStoryboardInput[]; removedAssetIds?: string[]; sizes?: Project['sizes']; lockedFields?: LockedField[]; skus?: Sku[]; brief?: Brief; name?: string; heroSkuId?: string; automationMode?: AutomationMode; consistencyMode?: ConsistencyMode }
}
export interface AssetUsage { generatedImages?: number; inputImages?: number; outputTokens?: number; totalTokens?: number }
export type ReviewStatus = 'passed' | 'failed' | 'needs-human'
export type ReviewSeverity = 'info' | 'warning' | 'error'
export interface ReviewIssue { code: string; severity: ReviewSeverity; message: string }
export interface AssetReview {
  status: ReviewStatus; score: number; summary: string; issues: ReviewIssue[]
  source: 'local-check' | 'vision-ai'; model?: string; at: string; usage?: AssetUsage; imageHash?: string
}
export interface ProjectReview {
  at: string; model?: string; checked: number; passed: number; failed: number
  needsHuman: number; skipped: number; warnings: string[]
}
export interface ProjectUsage { imageCalls: number; successfulImages: number; visionCalls: number; totalTokens: number }
export interface HeroAnchor { assetId: string; url: string; skuId: string; at: string }
export type MaskStatus = 'pending' | 'needs-review' | 'confirmed'
export type SkuMaskKind = 'alpha' | 'white-background' | 'auto-edge' | 'local-rembg' | 'local-birefnet' | 'local-sam'
export type SkuMaskSource = 'auto' | 'manual' | 'local-model'
export interface MaskPreparationItem {
  skuId: string; skuName: string; status: 'confirmed' | 'needs-review'
  kind?: 'alpha' | 'white-background' | 'auto-edge'; coverage?: number
  sourceImageId?: string; maskHash?: string; productLayerHash?: string; reason?: string
}
export interface PrepareResult { project: Project; masks: MaskPreparationItem[] }
export type LayoutTemplateId = 'clean' | 'editorial' | 'poster'
export interface AssetLayout {
  templateId: LayoutTemplateId; headline: string; subline: string
  productScale: number; offsetX: number; offsetY: number
  productRotation: number; showShadow: boolean; showText: boolean; showFooter: boolean
  fontId: FontId; palette?: [string, string, string, string]; accentColor?: string; textColor?: string
  decoration?: 'none' | 'dots' | 'lines' | 'frame'; layerOrder?: LayerName[]; textBehindProduct?: boolean
  updatedAt: string; warnings: string[]
}
export interface LayoutOverride {
  templateId?: LayoutTemplateId; headline?: string; subline?: string
  productScale?: number; offsetX?: number; offsetY?: number
  productRotation?: number; showShadow?: boolean; showText?: boolean; showFooter?: boolean
  fontId?: FontId; palette?: [string, string, string, string]; accentColor?: string; textColor?: string
  decoration?: 'none' | 'dots' | 'lines' | 'frame'; layerOrder?: LayerName[]; textBehindProduct?: boolean
}

export interface UploadedImage { id: string; name: string; url: string; size: number; mimeType: string }
export interface Brief { category: string; brand: string; style: string; audience: string; extraInfo: string; request?: string }
export interface SellingPoint { title: string; description: string }
export interface DetailSection { heading: string; body: string }
export interface ListingCopy {
  titles: string[]; selectedTitle: string; sellingPoints: SellingPoint[]
  detailSections: DetailSection[]; keywords: string[]; skuSuggestions: string[]
}
export interface SkuFacts { color: string; material: string; size: string; notes: string }
export interface SkuInput {
  id: string; name: string; sourceImageIds: string[]; coverImageId: string
  facts: SkuFacts; unconfirmedFields: string[]; price?: string; stock?: string; code?: string
}
export interface Sku extends SkuInput {
  order: number; maskStatus: MaskStatus; maskPath?: string; productLayerPath?: string
  sourceHash?: string; maskHash?: string; productLayerHash?: string; maskUpdatedAt?: string
  maskKind?: SkuMaskKind; maskCoverage?: number; maskSource?: SkuMaskSource
}
export interface AssetPlan { main: number; detail: number; skuPerSku: number }
export type AssetRequestMode = 'local' | 'empty-background' | 'creative'
export type AssetBatch = 'main' | 'detail' | 'sku' | 'single'
export type AssetPromptKind = 'product' | 'background' | 'creative'
export interface PromptGroupAsset { assetId: string; name: string; role: string; prompt: string; promptKind: AssetPromptKind; locked: boolean }
export interface PromptGroup { id: string; name: string; kind: AssetKind; assets: PromptGroupAsset[] }
export interface AssetBackground {
  url: string; model: string; prompt: string; size: string; generatedAt: string; usage?: AssetUsage
}
export interface AssetRequestLog {
  mode: AssetRequestMode; batch: AssetBatch; model?: string; size?: string
  referenceCount: number; referenceSkuIds: string[]; extras: string[]; promptChars: number
  at: string; fallback?: string
}
export interface AssetCustomBackground { url: string; width: number; height: number; uploadedAt: string }
export interface Asset {
  id: string; kind: AssetKind; name: string; role: string; width: number; height: number
  url: string; status: AssetStatus; prompt: string; provider: string; skuIds: string[]; error?: string
  layout?: AssetLayout; locked?: boolean; strategy?: AssetStrategy; aiCreative?: boolean; model?: string; usage?: AssetUsage
  background?: AssetBackground; customBackground?: AssetCustomBackground
  request?: AssetRequestLog; promptKind?: AssetPromptKind
  review?: AssetReview; customStoryboardId?: string
}
export type CompositeLayout = 'row' | 'stack' | 'overlap'
export interface CompositeItem { skuId: string; productLayerHash: string; scale: number; offsetX: number; offsetY: number }
export interface Composite {
  id: string; name: string; skuIds: string[]; layout: CompositeLayout
  width: number; height: number; templateId: LayoutTemplateId
  headline: string; subline: string; items: CompositeItem[]; url: string
  createdAt: string; updatedAt: string; warnings: string[]; stale?: boolean
}
export interface DesignDna {
  name: string; concept: string; palette: string[]; lighting: string; scene: string
  composition: string; props: string; typography: string; density: '克制' | '均衡' | '丰富'; copyAngle: string
}
export type PlanSource = 'local' | 'text-ai' | 'vision-ai'
export interface PlanStoryboardItem {
  assetId: string; kind: AssetKind; role: string; skuId?: string; purpose: string
  templateId: LayoutTemplateId; headline: string; subline: string; prompt: string
}
export interface PlanOmission { field: string; reason: string }
export interface PlanCapabilities { textAi: boolean; visionAi: boolean; imageAi: boolean }
export interface CreativePlan {
  version: 1; createdAt: string; source: PlanSource; seed: string; analysisNote: string
  automationMode: AutomationMode; consistencyMode: ConsistencyMode
  designDna: DesignDna; heroSkuId: string; heroReason: string; assetPlan: AssetPlan
  storyboard: PlanStoryboardItem[]; copy: ListingCopy; omissions: PlanOmission[]
  warnings: string[]; capabilities: PlanCapabilities; appliedAt?: string
}
export interface Project {
  schemaVersion: number; id: string; name: string; createdAt: string; updatedAt: string
  status: 'draft' | 'generating' | 'completed' | 'failed'
  sourceImages: UploadedImage[]; skus: Sku[]; heroSkuId: string; assetPlan: AssetPlan
  automationMode: AutomationMode; consistencyMode: ConsistencyMode; lockedFields: LockedField[]
  brief: Brief; copy: ListingCopy | null; creativePlan?: CreativePlan
  assets: Asset[]; composites: Composite[]; generationMode: GenerationMode; progress: number; error?: string
  usage?: ProjectUsage; review?: ProjectReview; heroAnchor?: HeroAnchor
  sizes?: Record<AssetKind, AspectRatio>; analysis?: Record<string, ProductPixelAnalysis>
  customStoryboards?: CustomStoryboardInput[]; history?: EditHistoryEntry[]
}
export interface Health { ok: boolean; aiConfigured: boolean; textConfigured: boolean; visionConfigured?: boolean; imageBudget?: number; mode: string }

export interface MagpieProbe {
  online: boolean
  version?: string
  baseUrl: string
  chatModels: string[]
  imageModels: string[]
  error?: string
}

export interface AppSettings {
  imageApiBaseUrl: string
  imageApiKey: string
  imageModel: string
  textApiBaseUrl: string
  textApiKey: string
  textModel: string
  visionModel: string
  generationMode: GenerationMode
}
export interface ArkAspectRatio { value: string; label: string; hint: string }
export interface ArkCapabilities {
  family: string
  tiers: string[]
  maxPixels: number
  maxReferences: number
  groupImages: boolean
  stream: boolean
  fastPrompt: boolean
  outputFormat: boolean
  transparentBackground: boolean
  layerDecomposition: boolean
  nativeRgba: boolean
  arkExtras: boolean
}
export interface FreeformCapabilities {
  model: string
  configured: boolean
  capabilities: ArkCapabilities
  aspectRatios: ArkAspectRatio[]
  promptCharLimit: number
  inputLimits: { maxReferenceBytes: number; maxInputPixels: number; promptCharLimit: number }
  supportedMimes: string[]
}
export interface FreeformImage { url: string; width: number; height: number; bytes: number }
export interface FreeformUsage { generatedImages?: number; inputImages?: number; outputTokens?: number; totalTokens?: number }
export interface FreeformResult {
  id: string; createdAt: string; model: string; size: string; prompt: string
  request: Record<string, unknown>; images: FreeformImage[]
  usage: FreeformUsage | null; warnings: string[]
}
