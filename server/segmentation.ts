import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { BadRequestError } from './errors.ts'
import type { SkuMaskKind } from './types.ts'

export type LocalSegmentationMethod = 'rembg' | 'birefnet' | 'sam'

export interface LocalSegmentationPoint {
  x: number
  y: number
  label?: 0 | 1
}

export interface LocalSegmentationOptions {
  method: LocalSegmentationMethod
  points?: LocalSegmentationPoint[]
  box?: [number, number, number, number]
  mergeExisting?: boolean
  existingMaskPath?: string
}

export interface LocalSegmentationResult {
  dataUrl: string
  width: number
  height: number
  coverage: number
  kind: Extract<SkuMaskKind, 'local-rembg' | 'local-birefnet' | 'local-sam'>
}

const SCRIPT_PATH = fileURLToPath(new URL('./local_segmentation.py', import.meta.url))

function methodKind(method: LocalSegmentationMethod): LocalSegmentationResult['kind'] {
  return method === 'rembg' ? 'local-rembg' : method === 'birefnet' ? 'local-birefnet' : 'local-sam'
}

export async function prepareOrientedSegmentationSource(sourcePath: string, workDir: string): Promise<{ path: string; width: number; height: number }> {
  const png = await sharp(sourcePath, { limitInputPixels: 40_000_000 }).rotate().png().toBuffer()
  const meta = await sharp(png).metadata()
  if (!meta.width || !meta.height) throw new BadRequestError('无法读取来源图片尺寸')
  const orientedPath = path.join(workDir, 'source-oriented.png')
  await writeFile(orientedPath, png)
  return { path: orientedPath, width: meta.width, height: meta.height }
}

async function readMaskGrayscale(input: string | Buffer): Promise<{ data: Buffer; width: number; height: number }> {
  const { data, info } = await sharp(input).removeAlpha().toColourspace('b-w').raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

/** 合并两张蒙版：任意通道数先归一为单通道灰度，再逐像素取最大值。 */
export async function mergeMaskBuffers(existing: Buffer, next: Buffer): Promise<Buffer> {
  const [left, right] = await Promise.all([readMaskGrayscale(existing), readMaskGrayscale(next)])
  if (left.width !== right.width || left.height !== right.height) {
    throw new BadRequestError('已有蒙版尺寸与来源图片不一致，无法合并')
  }
  const merged = Buffer.alloc(left.data.length)
  for (let index = 0; index < merged.length; index += 1) merged[index] = Math.max(left.data[index], right.data[index])
  return sharp(merged, { raw: { width: left.width, height: left.height, channels: 1 } }).png().toBuffer()
}

async function runPython(payload: Record<string, unknown>): Promise<{ width: number; height: number }> {
  const python = process.env.LOCAL_SEGMENTATION_PYTHON?.trim() || (process.platform === 'win32' ? 'python' : 'python3')
  return await new Promise((resolve, reject) => {
    const child = spawn(python, [SCRIPT_PATH], {
      shell: false,
      windowsHide: true,
      env: {
        ...process.env,
        HF_HUB_OFFLINE: '1',
        TRANSFORMERS_OFFLINE: '1',
        HF_DATASETS_OFFLINE: '1',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      reject(new BadRequestError('本地模型分割超时（5 分钟）。请检查本机模型与 CPU 资源。'))
    }, 5 * 60 * 1000)
    child.stdout.on('data', chunk => { stdout += chunk.toString() })
    child.stderr.on('data', chunk => { stderr += chunk.toString() })
    child.on('error', error => {
      clearTimeout(timer)
      reject(new BadRequestError('无法启动本地 Python 分割器：' + error.message))
    })
    child.on('close', code => {
      clearTimeout(timer)
      if (code !== 0) {
        reject(new BadRequestError(stderr.trim().slice(-1200) || '本地模型分割失败'))
        return
      }
      try {
        const parsed = JSON.parse(stdout.trim()) as { width: number; height: number }
        if (!parsed.width || !parsed.height) throw new Error('missing dimensions')
        resolve(parsed)
      } catch {
        reject(new BadRequestError('本地分割器返回了无法识别的结果'))
      }
    })
    child.stdin.on('error', () => { /* child close reports the actionable error */ })
    child.stdin.end(JSON.stringify(payload))
  })
}

export async function segmentProductLocally(
  sourcePath: string,
  options: LocalSegmentationOptions,
): Promise<LocalSegmentationResult> {
  if (options.method === 'sam' && !options.points?.length && !options.box) {
    throw new BadRequestError('SAM 分割至少需要一个点选或框选区域')
  }
  const workDir = await mkdtemp(path.join(tmpdir(), 'listing-local-seg-'))
  const outputPath = path.join(workDir, 'mask.png')
  try {
    const source = await prepareOrientedSegmentationSource(sourcePath, workDir)
    const result = await runPython({
      sourcePath: source.path,
      outputPath,
      method: options.method,
      points: options.points ?? [],
      box: options.box ?? null,
    })
    if (result.width !== source.width || result.height !== source.height) {
      throw new BadRequestError('本地分割器返回的蒙版尺寸与来源图片不一致')
    }
    const nextMask = await sharp(outputPath).png().toBuffer()
    const png = options.mergeExisting && options.existingMaskPath
      ? await mergeMaskBuffers(await sharp(options.existingMaskPath).png().toBuffer(), nextMask)
      : nextMask
    const stats = await sharp(png).removeAlpha().stats()
    const coverage = Math.max(0, Math.min(1, (stats.channels[0]?.mean ?? 0) / 255))
    return {
      dataUrl: 'data:image/png;base64,' + png.toString('base64'),
      width: source.width,
      height: source.height,
      coverage,
      kind: methodKind(options.method),
    }
  } finally {
    await rm(workDir, { recursive: true, force: true })
  }
}
