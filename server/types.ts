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
}

export interface ListingCopy {
  titles: string[];
  selectedTitle: string;
  sellingPoints: { title: string; description: string }[];
  detailSections: { heading: string; body: string }[];
  keywords: string[];
  skuSuggestions: string[];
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
  copy: ListingCopy | null;
  assets: Asset[];
  generationMode: GenerationMode;
  progress: number;
  error?: string;
}
