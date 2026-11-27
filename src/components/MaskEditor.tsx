import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import type { Project, Sku } from '../types'
import { Icon } from './Icon'

const MAX_STAGE_WIDTH = 520

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('图片加载失败'))
    image.src = src
  })
}

function maskStatusText(status: Sku['maskStatus']): string {
  if (status === 'confirmed') return '商品层已确认'
  if (status === 'needs-review') return '蒙版待确认'
  return '尚未创建蒙版'
}

function blankCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

export function MaskEditor({ project, sku, onSaved, onClose, notify }: {
  project: Project; sku: Sku
  onSaved: (project: Project) => void; onClose: () => void; notify: (message: string) => void
}) {
  const displayRef = useRef<HTMLCanvasElement | null>(null)
  const alphaRef = useRef<HTMLCanvasElement | null>(null)
  const imageRef = useRef<HTMLImageElement | null>(null)
  const paintingRef = useRef(false)
  const [stage, setStage] = useState({ width: 0, height: 0 })
  const [brush, setBrush] = useState(56)
  const [mode, setMode] = useState<'keep' | 'erase'>('keep')
  const [kindLabel, setKindLabel] = useState('自动分割')
  const [coverage, setCoverage] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<Sku['maskStatus']>(sku.maskStatus)
  const cover = project.sourceImages.find(image => image.id === sku.coverImageId) ?? project.sourceImages[0]

  useEffect(() => { setStatus(sku.maskStatus) }, [sku.maskStatus])

  const paintDisplay = () => {
    const canvas = displayRef.current
    const alpha = alphaRef.current
    const image = imageRef.current
    if (!canvas || !alpha || !image) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    ctx.globalCompositeOperation = 'destination-in'
    ctx.drawImage(alpha, 0, 0, canvas.width, canvas.height)
    ctx.globalCompositeOperation = 'source-over'
  }

  /** 服务端蒙版是灰度图（白=保留，黑=透明），显示与绘制需要的是 Alpha。 */
  const showMaskImage = (maskImage: HTMLImageElement) => {
    const alpha = alphaRef.current
    if (!alpha) return
    const ctx = alpha.getContext('2d')
    if (!ctx) return
    const temp = blankCanvas(alpha.width, alpha.height)
    const tempCtx = temp.getContext('2d')
    if (!tempCtx) return
    tempCtx.drawImage(maskImage, 0, 0, alpha.width, alpha.height)
    const pixels = tempCtx.getImageData(0, 0, alpha.width, alpha.height)
    const data = pixels.data
    for (let index = 0; index < data.length; index += 4) {
      const value = data[index]
      data[index] = 255
      data[index + 1] = 255
      data[index + 2] = 255
      data[index + 3] = value
    }
    ctx.globalCompositeOperation = 'source-over'
    ctx.putImageData(pixels, 0, 0)
    paintDisplay()
  }

  const resetAlpha = () => {
    const alpha = alphaRef.current
    const ctx = alpha?.getContext('2d')
    if (!alpha || !ctx) return
    ctx.globalCompositeOperation = 'source-over'
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, alpha.width, alpha.height)
  }

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    void (async () => {
      try {
        const image = await loadImage(cover.url)
        if (cancelled) return
        imageRef.current = image
        const naturalWidth = image.naturalWidth || 1
        const naturalHeight = image.naturalHeight || 1
        const displayWidth = Math.min(MAX_STAGE_WIDTH, naturalWidth)
        const displayHeight = Math.max(1, Math.round((naturalHeight / naturalWidth) * displayWidth))
        setStage({ width: displayWidth, height: displayHeight })
        alphaRef.current = blankCanvas(naturalWidth, naturalHeight)
        resetAlpha()
        if (sku.maskPath) {
          const saved = await loadImage(sku.maskPath + '?v=' + Date.now())
          if (cancelled) return
          showMaskImage(saved)
          setKindLabel('已保存蒙版')
          setCoverage(null)
        } else {
          const auto = await api.autoMask(project.id, sku.id)
          if (cancelled) return
          const autoImage = await loadImage(auto.dataUrl)
          if (cancelled) return
          showMaskImage(autoImage)
          setKindLabel(auto.kind === 'alpha' ? '透明通道' : '白底阈值')
          setCoverage(auto.coverage)
        }
      } catch (error) {
        if (!cancelled) notify(error instanceof Error ? error.message : '蒙版加载失败')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, sku.id])

  useEffect(() => { requestAnimationFrame(paintDisplay) }, [stage.width, stage.height])

  const paintAt = (clientX: number, clientY: number) => {
    const canvas = displayRef.current
    const alpha = alphaRef.current
    if (!canvas || !alpha) return
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const x = (clientX - rect.left) * (alpha.width / rect.width)
    const y = (clientY - rect.top) * (alpha.height / rect.height)
    const ctx = alpha.getContext('2d')
    if (!ctx) return
    const radius = Math.max(2, (brush / 2) * (alpha.width / rect.width))
    ctx.globalCompositeOperation = mode === 'keep' ? 'source-over' : 'destination-out'
    const gradient = ctx.createRadialGradient(x, y, radius * 0.35, x, y, radius)
    const color = mode === 'keep' ? '255,255,255' : '0,0,0'
    gradient.addColorStop(0, 'rgba(' + color + ',1)')
    gradient.addColorStop(1, 'rgba(' + color + ',0)')
    ctx.fillStyle = gradient
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, Math.PI * 2)
    ctx.fill()
    if (coverage !== null) { setCoverage(null); setKindLabel('手工调整') }
    paintDisplay()
  }

  const runAuto = async () => {
    if (loading) return
    if (sku.maskStatus === 'confirmed' && !window.confirm('重新自动分割会覆盖当前商品层，确认后需要重新确认。继续？')) return
    setLoading(true)
    try {
      const auto = await api.autoMask(project.id, sku.id)
      const autoImage = await loadImage(auto.dataUrl)
      showMaskImage(autoImage)
      setKindLabel(auto.kind === 'alpha' ? '透明通道' : '白底阈值')
      setCoverage(auto.coverage)
      setStatus('pending')
      notify('已重新生成蒙版草稿，满意后请保存并确认')
    } catch (error) {
      notify(error instanceof Error ? error.message : '自动分割失败')
    } finally { setLoading(false) }
  }

  const saveMask = async () => {
    const alpha = alphaRef.current
    if (!alpha || saving) return
    setSaving(true)
    try {
      const source = alpha.getContext('2d')?.getImageData(0, 0, alpha.width, alpha.height)
      if (!source) throw new Error('蒙版导出失败')
      const data = source.data
      for (let index = 0; index < data.length; index += 4) {
        const value = data[index + 3]
        data[index] = value
        data[index + 1] = value
        data[index + 2] = value
        data[index + 3] = 255
      }
      const output = blankCanvas(alpha.width, alpha.height)
      output.getContext('2d')?.putImageData(source, 0, 0)
      const blob = await new Promise<Blob>((resolve, reject) => {
        output.toBlob(candidate => candidate ? resolve(candidate) : reject(new Error('蒙版导出失败')), 'image/png')
      })
      const updated = await api.saveMask(project.id, sku.id, blob)
      onSaved(updated)
      setStatus('needs-review')
      notify('蒙版已保存，确认后才会生成不可变商品层')
    } catch (error) {
      notify(error instanceof Error ? error.message : '蒙版保存失败')
    } finally { setSaving(false) }
  }

  const confirmLayer = async () => {
    if (saving) return
    setSaving(true)
    try {
      const updated = await api.confirmMask(project.id, sku.id)
      onSaved(updated)
      setStatus('confirmed')
      notify('商品层已确认：只保留原图 RGB，AI 不会再修改商品像素')
    } catch (error) {
      notify(error instanceof Error ? error.message : '商品层确认失败')
    } finally { setSaving(false) }
  }

  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <section className="mask-modal">
      <header className="mask-modal-head">
        <div><span>蒙版与商品层</span><h2>{sku.name}</h2></div>
        <button className="icon-button" onClick={onClose} aria-label="关闭蒙版编辑器"><Icon name="close"/></button>
      </header>
      <div className="mask-modal-body">
        <div className="mask-stage">
          <div className="mask-canvas-wrap" style={{ width: stage.width || undefined, height: stage.height || undefined }}>
            <canvas ref={displayRef} width={stage.width} height={stage.height} className="mask-canvas"
              onPointerDown={event => { if (loading) return; paintingRef.current = true; event.currentTarget.setPointerCapture(event.pointerId); paintAt(event.clientX, event.clientY) }}
              onPointerMove={event => { if (paintingRef.current) paintAt(event.clientX, event.clientY) }}
              onPointerUp={() => { paintingRef.current = false }}
              onPointerLeave={() => { paintingRef.current = false }}
              onPointerCancel={() => { paintingRef.current = false }}
            />
            {loading && <div className="mask-stage-loading"><span className="spinner dark"/>正在准备蒙版…</div>}
          </div>
          <div className="mask-toolbar">
            <div className="mask-mode"><button type="button" className={mode === 'keep' ? 'active' : ''} onClick={() => setMode('keep')}>保留</button><button type="button" className={mode === 'erase' ? 'active' : ''} onClick={() => setMode('erase')}>擦除</button></div>
            <label className="mask-brush">笔刷<input type="range" min="8" max="140" step="2" value={brush} onChange={event => setBrush(Number(event.target.value))}/><em>{brush}px</em></label>
            <button type="button" className="secondary" onClick={() => void runAuto()} disabled={loading || saving}>重新自动分割</button>
          </div>
        </div>
        <aside className="mask-side">
          <div className={'mask-status ' + status}><strong>{maskStatusText(status)}</strong><span>{kindLabel}{coverage !== null ? ' · 保留约 ' + Math.round(coverage * 100) + '%' : ''}</span></div>
          <p className="mask-note">白色保留商品，黑色擦成透明。确认后生成只含原图 RGB 的商品层，后续背景与文字都由本地模板合成，不会重绘商品。</p>
          {sku.productLayerPath && <div className="mask-layer-preview"><img src={sku.productLayerPath + '?v=' + encodeURIComponent(sku.productLayerHash ?? '')} alt="已确认商品层"/><span>已确认商品层</span></div>}
          <dl className="mask-meta">{sku.maskHash && <><dt>蒙版哈希</dt><dd>{sku.maskHash.slice(0, 12)}…</dd></>}{sku.productLayerHash && <><dt>商品层哈希</dt><dd>{sku.productLayerHash.slice(0, 12)}…</dd></>}</dl>
          <div className="mask-actions">
            <button className="secondary full-width" onClick={() => void saveMask()} disabled={saving || loading}>{saving ? <><span className="spinner dark"/>处理中…</> : <><Icon name="check" size={16}/> 保存蒙版草稿</>}</button>
            <button className="primary full-width" onClick={() => void confirmLayer()} disabled={saving || loading || status === 'pending'}><Icon name="layers" size={16}/> 确认并锁定商品层</button>
          </div>
          <p className="mask-hint">保存草稿不会影响已生成素材；确认后再点「本地重排」即可用新商品层重新合成。</p>
        </aside>
      </div>
    </section>
  </div>
}
