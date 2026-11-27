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

export interface Sku extends SkuInput {
  order: number;
  maskStatus: MaskStatus;
  maskPath?: string;
  productLayerPath?: string;
  sourceHash?: string;
  maskHash?: string;
  productLayerHash?: string;
  maskUpdatedAt?: string;
}

export interface AssetPlan {
  main: number;
  detail: number;
  skuPerSku: number;
}

export type AssetKind = 'main' | 'detail' | 'sku';
export type AssetStatus = 'pending' | 'generating' | 'completed' | 'failed';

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
  layout?: AssetLayout;
  locked?: boolean;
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
  brief: Brief;
  creativePlan?: CreativePlan;
  copy: ListingCopy | null;
  assets: Asset[];
  generationMode: GenerationMode;
  progress: number;
  error?: string;
}
