import test from 'node:test'
import assert from 'node:assert/strict'
import { addStoryboard, removeStoryboard, restoreHistory } from '../server/editing.ts'
import { applyProjectStructure, migrateProject, PROJECT_SCHEMA_VERSION, rebuildAssets } from '../server/project.ts'
import type { Project, SkuInput } from '../server/types.ts'

const brief = { category: '发饰', brand: '', style: '简约', audience: '日常', extraInfo: '' }

function skuInput(id: string, imageIds: string[]): SkuInput {
  return { id, name: id, sourceImageIds: imageIds, coverImageId: imageIds[0], facts: { color: '', material: '', size: '', notes: '' }, unconfirmedFields: ['材质'] }
}

function makeProject(): Project {
  const project = {
    schemaVersion: PROJECT_SCHEMA_VERSION, id: 'editing-project', name: '编辑测试', createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString(), status: 'draft',
    sourceImages: [
      { id: 'image-a', name: 'A.png', url: '/a.png', size: 1, mimeType: 'image/png' },
      { id: 'image-b', name: 'B.png', url: '/b.png', size: 1, mimeType: 'image/png' },
    ],
    skus: [], heroSkuId: '', assetPlan: { main: 1, detail: 1, skuPerSku: 0 }, automationMode: 'guided', consistencyMode: 'strict', lockedFields: [],
    brief, copy: null, assets: [], composites: [], generationMode: 'offline', progress: 0,
    sizes: { main: '4:5', detail: '3:4', sku: '1:1' }, customStoryboards: [], removedAssetIds: [], history: [],
  } as Project
  applyProjectStructure(project, { skus: [skuInput('sku-a', ['image-a']), skuInput('sku-b', ['image-b'])], heroSkuId: 'sku-a' })
  return project
}

test('迁移补齐比例、自定义分镜、删除记录与编辑历史', () => {
  const legacy = makeProject() as unknown as Record<string, unknown>
  delete legacy.sizes
  delete legacy.customStoryboards
  delete legacy.removedAssetIds
  delete legacy.history
  const { project, changed } = migrateProject(legacy as unknown as Project)
  assert.equal(changed, true)
  assert.deepEqual(project.sizes, { main: '1:1', detail: '3:4', sku: '1:1' })
  assert.deepEqual(project.customStoryboards, [])
  assert.deepEqual(project.removedAssetIds, [])
  assert.deepEqual(project.history, [])
})

test('项目比例用于标准与自定义素材尺寸', () => {
  const project = makeProject()
  project.sizes = { main: '16:9', detail: '9:16', sku: '4:5' }
  rebuildAssets(project)
  assert.ok(project.assets.filter((asset) => asset.kind === 'main').every((asset) => asset.width === 1000 && asset.height === 563))
  assert.ok(project.assets.filter((asset) => asset.kind === 'detail').every((asset) => asset.width === 563 && asset.height === 1000))
  const custom = addStoryboard(project, { kind: 'main', role: '自定义横幅', headline: '标题', subline: '副标题' })
  const customAsset = project.assets.find((asset) => asset.customStoryboardId === custom.id)!
  assert.equal(customAsset.width, 1000)
  assert.equal(customAsset.height, 563)
})

test('删除分镜后重建不复活，编辑历史可恢复', () => {
  const project = makeProject()
  const custom = addStoryboard(project, { kind: 'detail', role: '自定义详情', headline: '细节', subline: '说明' })
  const customId = custom.id!
  assert.equal(project.customStoryboards?.length, 1)
  assert.ok(project.assets.some((asset) => asset.customStoryboardId === customId))
  removeStoryboard(project, customId)
  const beforeDelete = project.history![0]
  assert.equal(project.customStoryboards?.length, 0)
  assert.ok(!project.assets.some((asset) => asset.customStoryboardId === customId))
  rebuildAssets(project)
  assert.ok(!project.assets.some((asset) => asset.customStoryboardId === customId))
  restoreHistory(project, beforeDelete.id)
  assert.equal(project.customStoryboards?.length, 1)
  assert.ok(project.assets.some((asset) => asset.customStoryboardId === customId))
})
