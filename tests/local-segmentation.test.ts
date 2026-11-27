import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { localSegmentationSchema } from '../server/schemas.ts'
import { mergeMaskBuffers, prepareOrientedSegmentationSource, segmentProductLocally } from '../server/segmentation.ts'

test('本地分割 schema 接受 rembg、BiRefNet 与带标注的 SAM', () => {
  assert.equal(localSegmentationSchema.safeParse({ method: 'rembg' }).success, true)
  assert.equal(localSegmentationSchema.safeParse({ method: 'birefnet', mergeExisting: true }).success, true)
  assert.equal(localSegmentationSchema.safeParse({
    method: 'sam',
    points: [{ x: 10, y: 20, label: 1 }, { x: 30, y: 40, label: 0 }],
    box: [0, 0, 100, 100],
  }).success, true)
})

test('SAM 缺标注或无效框选会在读取图片前被拒绝', async () => {
  assert.equal(localSegmentationSchema.safeParse({ method: 'sam' }).success, false)
  assert.equal(localSegmentationSchema.safeParse({ method: 'sam', box: [0, 0, 0, 10] }).success, false)
  await assert.rejects(segmentProductLocally('does-not-exist.png', { method: 'sam' }), /至少需要一个点选或框选区域/)
})

test('本地分割先把 EXIF 旋转图片转正，蒙版坐标系与原图展示方向一致', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'listing-seg-orient-'))
  try {
    const sourcePath = path.join(dir, 'rotated.jpg')
    const jpeg = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#b65b50' } })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer()
    await writeFile(sourcePath, jpeg)
    const oriented = await prepareOrientedSegmentationSource(sourcePath, dir)
    assert.equal(oriented.width, 20)
    assert.equal(oriented.height, 40)
    const meta = await sharp(oriented.path).metadata()
    assert.equal(meta.width, 20)
    assert.equal(meta.height, 40)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('RGB 与 RGBA 蒙版合并前统一为单通道灰度，不按交错字节索引', async () => {
  const rgb = await sharp({ create: { width: 2, height: 1, channels: 3, background: '#ff0000' } }).png().toBuffer()
  const rgba = await sharp({ create: { width: 2, height: 1, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } } }).png().toBuffer()
  const merged = await mergeMaskBuffers(rgb, rgba)
  const { data, info } = await sharp(merged).removeAlpha().toColourspace('b-w').raw().toBuffer({ resolveWithObject: true })
  assert.equal(info.channels, 1)
  assert.equal(data.length, 2)
  assert.equal(data[0], data[1])
  assert.ok(data[0] > 0 && data[0] < 255)
})
