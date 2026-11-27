import type { AssetPlan, AssetStrategy, AspectRatio, AutomationMode, CustomStoryboardInput, Brief, CompositeItem, CompositeLayout, ConsistencyMode, GenerationMode, LayoutOverride, LayoutTemplateId, ListingCopy, LockedField, PlanCapabilities, Project, PromptGroup, SkuInput } from '../types'

export interface CompositeInput {
  name?: string; skuIds: string[]; layout: CompositeLayout
  width: number; height: number; templateId: LayoutTemplateId
  headline?: string; subline?: string; items?: CompositeItem[]
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options)
  const type = response.headers.get('content-type') ?? ''
  const body = type.includes('application/json') ? await response.json() : null
  if (!response.ok) throw new Error(body?.error ?? `请求失败（${response.status}）`)
  return body as T
}

export const api = {
  health: () => request<import('../types').Health>('/api/health'),
  projects: () => request<Project[]>('/api/projects'),
  project: (id: string) => request<Project>(`/api/projects/${id}`),
  create(files: File[], brief: Brief, generationMode: GenerationMode, assetPlan: AssetPlan, automationMode: AutomationMode = 'one-click', consistencyMode: ConsistencyMode = 'strict') {
    const data = new FormData()
    files.forEach(file => data.append('images', file))
    data.append('brief', JSON.stringify(brief))
    data.append('generationMode', generationMode)
    data.append('assetPlan', JSON.stringify(assetPlan))
    data.append('automationMode', automationMode)
    data.append('consistencyMode', consistencyMode)
    return request<Project>('/api/projects', { method: 'POST', body: data })
  },
  update(id: string, patch: { name?: string; brief?: Brief; copy?: ListingCopy; skus?: SkuInput[]; heroSkuId?: string; assetPlan?: AssetPlan; sizes?: Record<'main' | 'detail' | 'sku', AspectRatio>; automationMode?: AutomationMode; consistencyMode?: ConsistencyMode; lockedFields?: LockedField[] }) {
    return request<Project>(`/api/projects/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) })
  },
  generate(id: string) { return request<Project>(`/api/projects/${id}/generate`, { method: 'POST' }) },
  addStoryboard(id: string, input: CustomStoryboardInput) { return request<Project>(`/api/projects/${id}/storyboards`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }) },
  deleteStoryboard(id: string, storyboardId: string) { return request<Project>(`/api/projects/${id}/storyboards/${encodeURIComponent(storyboardId)}`, { method: 'DELETE' }) },
  restoreHistory(id: string, historyId: string) { return request<Project>(`/api/projects/${id}/history/${encodeURIComponent(historyId)}/restore`, { method: 'POST' }) },
  analyzeSources(id: string) { return request<Project>(`/api/projects/${id}/analysis`, { method: 'POST' }) },
  prepare(id: string) { return request<import('../types').PrepareResult>(`/api/projects/${id}/prepare`, { method: 'POST' }) },
  promptGroups(id: string) { return request<PromptGroup[]>(`/api/projects/${id}/prompt-groups`) },
  savePromptGroup(id: string, groupId: string, prompts: Record<string, string>) {
    return request<Project>(`/api/projects/${id}/prompt-groups/${encodeURIComponent(groupId)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompts }) })
  },
  history(id: string) { return request<Project['history']>(`/api/projects/${id}/history`) },
  regenerateAsset(id: string, assetId: string, prompt?: string) {
    return request<Project>(`/api/projects/${id}/assets/${assetId}/regenerate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
  },
  regenerateCopy(id: string) { return request<Project>(`/api/projects/${id}/copy/regenerate`, { method: 'POST' }) },
  creativeCapabilities(id: string) { return request<PlanCapabilities>(`/api/projects/${id}/creative/capabilities`) },
  createPlan(id: string, requestText?: string, useTextAi?: boolean) {
    return request<Project>(`/api/projects/${id}/creative/plan`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ request: requestText, useTextAi }) })
  },
  applyPlan(id: string) { return request<Project>(`/api/projects/${id}/creative/apply`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) }) },
  review(id: string, assetIds?: string[]) {
    return request<Project>(`/api/projects/${id}/review`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ assetIds }) })
  },
  autoMask(id: string, skuId: string) {
    return request<{ dataUrl: string; width: number; height: number; coverage: number; kind: 'alpha' | 'white-background' | 'auto-edge' }>(`/api/projects/${id}/skus/${skuId}/mask/auto`, { method: 'POST' })
  },
  localSegment(id: string, skuId: string, body: { method: 'rembg' | 'birefnet' | 'sam'; points?: { x: number; y: number; label?: 0 | 1 }[]; box?: [number, number, number, number]; mergeExisting?: boolean }) {
    return request<{ dataUrl: string; width: number; height: number; coverage: number; kind: 'local-rembg' | 'local-birefnet' | 'local-sam' }>(`/api/projects/${id}/skus/${skuId}/mask/local-segment`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  },

  saveMask(id: string, skuId: string, png: Blob, metadata?: { source?: 'auto' | 'manual' | 'local-model'; kind?: 'alpha' | 'white-background' | 'auto-edge' | 'local-rembg' | 'local-birefnet' | 'local-sam' }) {
    return request<Project>(`/api/projects/${id}/skus/${skuId}/mask`, { method: 'PUT', headers: { 'Content-Type': 'image/png', ...(metadata?.source ? { 'X-Mask-Source': metadata.source } : {}), ...(metadata?.kind ? { 'X-Mask-Kind': metadata.kind } : {}) }, body: png })
  },
  confirmMask(id: string, skuId: string) {
    return request<Project>(`/api/projects/${id}/skus/${skuId}/mask/confirm`, { method: 'POST' })
  },
  setAssetLock(id: string, assetId: string, locked: boolean) {
    return request<Project>(`/api/projects/${id}/assets/${assetId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ locked }) })
  },
  setAssetStrategy(id: string, assetId: string, strategy: AssetStrategy | null) {
    return request<Project>(`/api/projects/${id}/assets/${assetId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ strategy }) })
  },
  relayout(id: string, assetId: string, override: LayoutOverride) {
    return request<Project>(`/api/projects/${id}/assets/${assetId}/relayout`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(override) })
  },
  uploadBackground(id: string, assetId: string, file: File) {
    return request<Project>(`/api/projects/${id}/assets/${assetId}/background`, { method: 'POST', headers: { 'Content-Type': file.type || 'image/jpeg' }, body: file })
  },
  removeBackground(id: string, assetId: string) {
    return request<Project>(`/api/projects/${id}/assets/${assetId}/background`, { method: 'DELETE' })
  },
  createComposite(id: string, input: CompositeInput) {
    return request<Project>(`/api/projects/${id}/composites`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })
  },
  updateComposite(id: string, compositeId: string, patch: Partial<CompositeInput>) {
    return request<Project>(`/api/projects/${id}/composites/${compositeId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) })
  },
  async removeComposite(id: string, compositeId: string) {
    const response = await fetch(`/api/projects/${id}/composites/${compositeId}`, { method: 'DELETE' })
    if (!response.ok) {
      const body = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null
      throw new Error(body?.error ?? `请求失败（${response.status}）`)
    }
  },
  remove(id: string) { return request<{ ok: boolean }>(`/api/projects/${id}`, { method: 'DELETE' }) },
  probeMagpie(baseUrl?: string) {
    const query = baseUrl ? `?baseUrl=${encodeURIComponent(baseUrl)}` : ''
    return request<import('../types').MagpieProbe>(`/api/magpie/probe${query}`)
  },
  getSettings() { return request<import('../types').AppSettings>('/api/settings') },
  saveSettings(settings: import('../types').AppSettings) {
    return request<import('../types').AppSettings>('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settings) })
  },
  freeformCapabilities() { return request<import('../types').FreeformCapabilities>('/api/freeform/capabilities') },
  freeformGenerate(data: FormData) { return request<import('../types').FreeformResult>('/api/freeform/generate', { method: 'POST', body: data }) },
  freeformHistory() { return request<import('../types').FreeformResult[]>('/api/freeform/history') },
  freeformRemove(id: string) { return request<{ ok: boolean }>('/api/freeform/' + id, { method: 'DELETE' }) },
}
