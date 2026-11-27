export type GenerationMode = 'auto' | 'offline' | 'ai'
export type AssetKind = 'main' | 'detail' | 'sku'
export type AssetStatus = 'pending' | 'generating' | 'completed' | 'failed'
export type AutomationMode = 'one-click' | 'guided' | 'advanced'
export type ConsistencyMode = 'strict' | 'ai-creative'
export type MaskStatus = 'pending' | 'needs-review' | 'confirmed'
export type LayoutTemplateId = 'clean' | 'editorial' | 'poster'
export interface AssetLayout {
  templateId: LayoutTemplateId; headline: string; subline: string
  productScale: number; offsetX: number; offsetY: number; updatedAt: string; warnings: string[]
}
export interface LayoutOverride {
  templateId?: LayoutTemplateId; headline?: string; subline?: string
  productScale?: number; offsetX?: number; offsetY?: number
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
}
export interface AssetPlan { main: number; detail: number; skuPerSku: number }
export interface Asset {
  id: string; kind: AssetKind; name: string; role: string; width: number; height: number
  url: string; status: AssetStatus; prompt: string; provider: string; skuIds: string[]; error?: string
  layout?: AssetLayout; locked?: boolean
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
  automationMode: AutomationMode; consistencyMode: ConsistencyMode
  brief: Brief; copy: ListingCopy | null; creativePlan?: CreativePlan
  assets: Asset[]; generationMode: GenerationMode; progress: number; error?: string
}
export interface Health { ok: boolean; aiConfigured: boolean; textConfigured: boolean; visionConfigured?: boolean; mode: string }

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
