import type { AssetPlan, Brief, GenerationMode, ListingCopy, Project, SkuInput } from '../types'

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
  create(files: File[], brief: Brief, generationMode: GenerationMode, assetPlan: AssetPlan) {
    const data = new FormData()
    files.forEach(file => data.append('images', file))
    data.append('brief', JSON.stringify(brief))
    data.append('generationMode', generationMode)
    data.append('assetPlan', JSON.stringify(assetPlan))
    return request<Project>('/api/projects', { method: 'POST', body: data })
  },
  update(id: string, patch: { name?: string; brief?: Brief; copy?: ListingCopy; skus?: SkuInput[]; heroSkuId?: string; assetPlan?: AssetPlan }) {
    return request<Project>(`/api/projects/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) })
  },
  generate(id: string) { return request<Project>(`/api/projects/${id}/generate`, { method: 'POST' }) },
  regenerateAsset(id: string, assetId: string, prompt?: string) {
    return request<Project>(`/api/projects/${id}/assets/${assetId}/regenerate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }) })
  },
  regenerateCopy(id: string) { return request<Project>(`/api/projects/${id}/copy/regenerate`, { method: 'POST' }) },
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
