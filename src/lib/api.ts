import type { AssetPlan, AutomationMode, Brief, ConsistencyMode, GenerationMode, LayoutOverride, ListingCopy, PlanCapabilities, Project, SkuInput } from '../types'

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
  update(id: string, patch: { name?: string; brief?: Brief; copy?: ListingCopy; skus?: SkuInput[]; heroSkuId?: string; assetPlan?: AssetPlan; automationMode?: AutomationMode; consistencyMode?: ConsistencyMode }) {
    return request<Project>(`/api/projects/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) })
  },
  generate(id: string) { return request<Project>(`/api/projects/${id}/generate`, { method: 'POST' }) },
  regenerateAsset(id: string, assetId: string, prompt?: string) {
    return request<Project>(`/api/projects/${id}/assets/${assetId}/regenerate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
  },
  regenerateCopy(id: string) { return request<Project>(`/api/projects/${id}/copy/regenerate`, { method: 'POST' }) },
  creativeCapabilities(id: string) { return request<PlanCapabilities>(`/api/projects/${id}/creative/capabilities`) },
  createPlan(id: string, requestText?: string, useTextAi?: boolean) {
    return request<Project>(`/api/projects/${id}/creative/plan`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ request: requestText, useTextAi }) })
  },
  applyPlan(id: string) { return request<Project>(`/api/projects/${id}/creative/apply`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) }) },
  autoMask(id: string, skuId: string) {
    return request<{ dataUrl: string; width: number; height: number; coverage: number; kind: 'alpha' | 'white-background' }>(`/api/projects/${id}/skus/${skuId}/mask/auto`, { method: 'POST' })
  },
  saveMask(id: string, skuId: string, png: Blob) {
    return request<Project>(`/api/projects/${id}/skus/${skuId}/mask`, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: png })
  },
  confirmMask(id: string, skuId: string) {
    return request<Project>(`/api/projects/${id}/skus/${skuId}/mask/confirm`, { method: 'POST' })
  },
  setAssetLock(id: string, assetId: string, locked: boolean) {
    return request<Project>(`/api/projects/${id}/assets/${assetId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ locked }) })
  },
  relayout(id: string, assetId: string, override: LayoutOverride) {
    return request<Project>(`/api/projects/${id}/assets/${assetId}/relayout`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(override) })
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
