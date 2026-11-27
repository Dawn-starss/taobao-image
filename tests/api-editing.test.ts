import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { createApp } from '../server/app.ts'
import type { RuntimeConfig } from '../server/config.ts'
import { ProjectStore } from '../server/store.ts'
import type { Project } from '../server/types.ts'

const config: RuntimeConfig = { baseUrl: 'http://127.0.0.1:1', imageModel: 'unused', aiConfigured: false, textConfigured: false, visionConfigured: false, imageBudget: 60, requestTimeoutMs: 100 }
const brief = { category: '发饰', brand: '', style: '简约', audience: '日常', extraInfo: '' }

test('编辑 API 支持像素分析、比例、分镜增删与历史恢复', { timeout: 30_000 }, async (t) => {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'listing-editing-api-'))
  const app = createApp({ dataRoot, runtimeConfig: () => config })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => { server.close(); await rm(dataRoot, { recursive: true, force: true }) })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const base = `http://127.0.0.1:${address.port}`
  const request = (pathname: string, init?: RequestInit) => fetch(base + pathname, init)

  const image = await sharp({ create: { width: 120, height: 120, channels: 3, background: '#b65b50' } }).png().toBuffer()
  const form = new FormData()
  form.append('images', new Blob([new Uint8Array(image).buffer], { type: 'image/png' }), '商品.png')
  form.append('brief', JSON.stringify(brief))
  form.append('generationMode', 'offline')
  form.append('assetPlan', JSON.stringify({ main: 1, detail: 0, skuPerSku: 0 }))
  const created = await request('/api/projects', { method: 'POST', body: form })
  assert.equal(created.status, 201)
  let project = await created.json() as Project

  const analysisResponse = await request(`/api/projects/${project.id}/analysis`, { method: 'POST' })
  assert.equal(analysisResponse.status, 200)
  project = await analysisResponse.json() as Project
  assert.ok(project.analysis?.[project.sourceImages[0].id])
  assert.equal(project.analysis![project.sourceImages[0].id].sourceHash.length, 64)

  const patchResponse = await request(`/api/projects/${project.id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sizes: { main: '16:9', detail: '9:16', sku: '4:5' }, lockedFields: ['layout', 'font', 'palette', 'layers'] }),
  })
  assert.equal(patchResponse.status, 200)
  project = await patchResponse.json() as Project
  assert.equal(project.sizes?.main, '16:9')
  assert.deepEqual(project.lockedFields, ['layout', 'font', 'palette', 'layers'])
  assert.ok(project.assets.filter((asset) => asset.kind === 'main').every((asset) => asset.width === 1000 && asset.height === 563))
  assert.ok(project.history?.length)

  const storyboardResponse = await request(`/api/projects/${project.id}/storyboards`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'detail', role: '自定义细节', headline: '细节标题', subline: '细节说明' }),
  })
  assert.equal(storyboardResponse.status, 201)
  project = await storyboardResponse.json() as Project
  const storyboard = project.customStoryboards![0]
  assert.ok(project.assets.some((asset) => asset.customStoryboardId === storyboard.id))

  const deleteResponse = await request(`/api/projects/${project.id}/storyboards/${storyboard.id}`, { method: 'DELETE' })
  assert.equal(deleteResponse.status, 200)
  project = await deleteResponse.json() as Project
  assert.ok(!project.assets.some((asset) => asset.customStoryboardId === storyboard.id))
  const historyId = project.history![0].id
  const restoreResponse = await request(`/api/projects/${project.id}/history/${historyId}/restore`, { method: 'POST' })
  assert.equal(restoreResponse.status, 200)
  project = await restoreResponse.json() as Project
  assert.ok(project.assets.some((asset) => asset.customStoryboardId === storyboard.id))
})

test('生成中拒绝像素分析、分镜变更与历史恢复', { timeout: 30_000 }, async (t) => {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'listing-editing-guard-'))
  const app = createApp({ dataRoot, runtimeConfig: () => config })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => { server.close(); await rm(dataRoot, { recursive: true, force: true }) })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const base = `http://127.0.0.1:${address.port}`
  const request = (pathname: string, init?: RequestInit) => fetch(base + pathname, init)

  const image = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#3c6f8f' } }).png().toBuffer()
  const form = new FormData()
  form.append('images', new Blob([new Uint8Array(image).buffer], { type: 'image/png' }), '商品.png')
  form.append('brief', JSON.stringify(brief))
  form.append('generationMode', 'offline')
  form.append('assetPlan', JSON.stringify({ main: 1, detail: 0, skuPerSku: 0 }))
  const created = await request('/api/projects', { method: 'POST', body: form })
  assert.equal(created.status, 201)
  let project = await created.json() as Project

  const patchResponse = await request(`/api/projects/${project.id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sizes: { main: '4:5', detail: '3:4', sku: '1:1' } }),
  })
  assert.equal(patchResponse.status, 200)
  project = await patchResponse.json() as Project
  const historyId = project.history![0].id

  const store = new ProjectStore(dataRoot)
  await store.update(project.id, (latest) => { latest.status = 'generating' })

  const analysisResponse = await request(`/api/projects/${project.id}/analysis`, { method: 'POST' })
  assert.equal(analysisResponse.status, 409)
  const storyboardResponse = await request(`/api/projects/${project.id}/storyboards`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'detail', role: '自定义细节', headline: '细节标题', subline: '细节说明' }),
  })
  assert.equal(storyboardResponse.status, 409)
  const restoreResponse = await request(`/api/projects/${project.id}/history/${historyId}/restore`, { method: 'POST' })
  assert.equal(restoreResponse.status, 409)
})
