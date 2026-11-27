import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import type { Project, Sku } from '../types'
import { Icon } from './Icon'

const MAX_STAGE_WIDTH = 520
type MaskView = 'result' | 'original' | 'mask'
type LocalMethod = 'rembg' | 'birefnet' | 'sam'
type SamTool = 'positive' | 'negative' | 'box'
type SamPoint = { x: number; y: number; label?: 0 | 1 }
type Box = [number, number, number, number]

function maskKindLabel(kind: Sku['maskKind']): string {
  if (kind === 'alpha') return '透明通道'
  if (kind === 'white-background') return '白底阈值'
  if (kind === 'auto-edge') return '自动边缘分割'
  if (kind === 'local-rembg') return '本地 rembg / U2NET'
  if (kind === 'local-birefnet') return '本地 BiRefNet'
  if (kind === 'local-sam') return '本地 SAM'
  return '自动分割'
}

function normalizeBox(start: { x: number; y: number }, end: { x: number; y: number }): Box {
  return [Math.min(start.x, end.x), Math.min(start.y, end.y), Math.max(start.x, end.x), Math.max(start.y, end.y)]
}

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
  const boxStartRef = useRef<{ x: number; y: number } | null>(null)
  const [stage, setStage] = useState({ width: 0, height: 0 })
  const [brush, setBrush] = useState(56)
  const [feather, setFeather] = useState(65)
  const [zoom, setZoom] = useState(1)
  const [view, setView] = useState<MaskView>('result')
  const [mode, setMode] = useState<'keep' | 'erase'>('keep')
  const [kindLabel, setKindLabel] = useState('自动分割')
  const [coverage, setCoverage] = useState<number | null>(null)
  const [localMethod, setLocalMethod] = useState<LocalMethod>('rembg')
  const [samTool, setSamTool] = useState<SamTool>('positive')
  const [samPoints, setSamPoints] = useState<SamPoint[]>([])
  const [samBox, setSamBox] = useState<Box | null>(null)
  const [boxDraft, setBoxDraft] = useState<Box | null>(null)
  const [mergeExisting, setMergeExisting] = useState(false)
  const [localBusy, setLocalBusy] = useState(false)
  const [maskKind, setMaskKind] = useState<Sku['maskKind']>(sku.maskKind)
  const [maskSource, setMaskSource] = useState<Sku['maskSource']>(sku.maskSource ?? 'manual')
  const [loading, setLoading] = useState(true)
  const [maskReady, setMaskReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<Sku['maskStatus']>(sku.maskStatus)
  const cover = project.sourceImages.find(image => image.id === sku.coverImageId) ?? project.sourceImages[0]

  useEffect(() => {
    setStatus(sku.maskStatus)
    setMaskKind(sku.maskKind)
    setMaskSource(sku.maskSource ?? 'manual')
  }, [sku.maskStatus, sku.maskKind, sku.maskSource])

  const paintDisplay = (forced?: MaskView) => {
    const canvas = displayRef.current
    const alpha = alphaRef.current
    const image = imageRef.current
    if (!canvas || !alpha || !image) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const active = forced ?? view
    ctx.globalCompositeOperation = 'source-over'
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    if (active === 'original') {
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
      return
    }
    if (active === 'mask') {
      ctx.fillStyle = '#000000'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(alpha, 0, 0, canvas.width, canvas.height)
      return
    }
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
    setMaskReady(true)
    paintDisplay('result')
  }

  const resetAlpha = () => {
    const alpha = alphaRef.current
    const ctx = alpha?.getContext('2d')
    if (!alpha || !ctx) return
    ctx.globalCompositeOperation = 'source-over'
    ctx.clearRect(0, 0, alpha.width, alpha.height)
    paintDisplay('result')
  }

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setMaskReady(false)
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
          setKindLabel(maskKindLabel(sku.maskKind))
          setMaskKind(sku.maskKind)
          setMaskSource(sku.maskSource ?? 'manual')
          setCoverage(null)
        } else {
          const auto = await api.autoMask(project.id, sku.id)
          if (cancelled) return
          const autoImage = await loadImage(auto.dataUrl)
          if (cancelled) return
          showMaskImage(autoImage)
          setKindLabel(maskKindLabel(auto.kind))
          setMaskKind(auto.kind)
          setMaskSource('auto')
          setCoverage(auto.coverage)
        }
      } catch (error) {
        if (!cancelled) {
          setMaskReady(false)
          notify(error instanceof Error ? error.message : '蒙版加载失败')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, sku.id])

  useEffect(() => { requestAnimationFrame(() => paintDisplay()) }, [stage.width, stage.height, view])

  const pointFromEvent = (clientX: number, clientY: number) => {
    const canvas = displayRef.current
    const alpha = alphaRef.current
    if (!canvas || !alpha) return null
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return null
    return {
      x: Math.max(0, Math.min(alpha.width, (clientX - rect.left) * (alpha.width / rect.width))),
      y: Math.max(0, Math.min(alpha.height, (clientY - rect.top) * (alpha.height / rect.height))),
    }
  }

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
    const color = mode === 'keep' ? '255,255,255' : '0,0,0'
    if (feather <= 0) {
      ctx.fillStyle = 'rgba(' + color + ',1)'
    } else {
      const inner = radius * (1 - feather / 100)
      const gradient = ctx.createRadialGradient(x, y, inner, x, y, radius)
      gradient.addColorStop(0, 'rgba(' + color + ',1)')
      gradient.addColorStop(1, 'rgba(' + color + ',0)')
      ctx.fillStyle = gradient
    }
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, Math.PI * 2)
    ctx.fill()
    setCoverage(null)
    setKindLabel('手工调整')
    setMaskKind(undefined)
    setMaskSource('manual')
    if (view !== 'result') setView('result')
    paintDisplay('result')
  }

  const runAuto = async () => {
    if (loading) return
    if (sku.maskStatus === 'confirmed' && !window.confirm('重新自动分割会覆盖当前商品层，确认后需要重新确认。继续？')) return
    setLoading(true)
    try {
      const auto = await api.autoMask(project.id, sku.id)
      const autoImage = await loadImage(auto.dataUrl)
      showMaskImage(autoImage)
      setView('result')
      setZoom(1)
      setKindLabel(maskKindLabel(auto.kind))
      setMaskKind(auto.kind)
      setMaskSource('auto')
      setCoverage(auto.coverage)
      setStatus('pending')
      notify('已重新生成蒙版草稿，满意后请保存并确认')
    } catch (error) {
      notify(error instanceof Error ? error.message : '自动分割失败')
    } finally { setLoading(false) }
  }

  const runLocal = async () => {
    if (loading || localBusy || saving) return
    if (sku.maskStatus === 'confirmed' && !window.confirm('重新分割会覆盖当前商品层，确认后需要重新确认。继续？')) return
    if (localMethod === 'sam' && samPoints.length === 0 && !samBox) {
      notify('请先在商品上添加正/负点，或拖出框选区域')
      return
    }
    setLocalBusy(true)
    try {
      const result = await api.localSegment(project.id, sku.id, {
        method: localMethod,
        points: localMethod === 'sam' ? samPoints : undefined,
        box: localMethod === 'sam' ? samBox ?? undefined : undefined,
        mergeExisting,
      })
      const maskImage = await loadImage(result.dataUrl)
      showMaskImage(maskImage)
      setView('result')
      setZoom(1)
      setKindLabel(maskKindLabel(result.kind))
      setMaskKind(result.kind)
      setMaskSource('local-model')
      setCoverage(result.coverage)
      setStatus('pending')
      notify('本地模型分割完成，检查边缘后可保存并确认商品层')
    } catch (error) {
      notify(error instanceof Error ? error.message : '本地模型分割失败')
    } finally { setLocalBusy(false) }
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
      const updated = await api.saveMask(project.id, sku.id, blob, { source: maskSource, kind: maskKind })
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
          <div className="mask-canvas-wrap">
            <div className="mask-canvas-stack" style={{ width: stage.width ? Math.round(stage.width * zoom) : undefined, height: stage.height ? Math.round(stage.height * zoom) : undefined }}>
              <canvas ref={displayRef} width={stage.width} height={stage.height} className="mask-canvas"
                style={{ width: '100%', height: '100%' }}
                onPointerDown={event => {
                  if (loading || localBusy) return
                  event.currentTarget.setPointerCapture(event.pointerId)
                  const point = pointFromEvent(event.clientX, event.clientY)
                  if (!point) return
                  if (localMethod === 'sam' && samTool === 'box') {
                    boxStartRef.current = point
                    setBoxDraft([point.x, point.y, point.x, point.y])
                    return
                  }
                  if (localMethod === 'sam') {
                    setSamPoints(previous => [...previous, { ...point, label: samTool === 'negative' ? 0 : 1 }])
                    setSamBox(null)
                    return
                  }
                  paintingRef.current = true
                  paintAt(event.clientX, event.clientY)
                }}
                onPointerMove={event => {
                  if (localMethod === 'sam' && boxStartRef.current) {
                    const point = pointFromEvent(event.clientX, event.clientY)
                    if (point) setBoxDraft(normalizeBox(boxStartRef.current, point))
                    return
                  }
                  if (paintingRef.current) paintAt(event.clientX, event.clientY)
                }}
                onPointerUp={event => {
                  if (boxStartRef.current) {
                    const point = pointFromEvent(event.clientX, event.clientY)
                    if (point) setSamBox(normalizeBox(boxStartRef.current, point))
                    boxStartRef.current = null
                    setBoxDraft(null)
                  }
                  paintingRef.current = false
                }}
                onPointerLeave={() => { paintingRef.current = false }}
                onPointerCancel={() => { paintingRef.current = false; boxStartRef.current = null; setBoxDraft(null) }}
              />
              {localMethod === 'sam' && <div className="mask-sam-overlay">
                {samPoints.map((point, index) => <span key={index} className={'mask-sam-point ' + (point.label === 0 ? 'negative' : 'positive')}
                  style={{ left: ((point.x / (alphaRef.current?.width || stage.width)) * 100) + '%', top: ((point.y / (alphaRef.current?.height || stage.height)) * 100) + '%' }}>
                  {point.label === 0 ? '−' : '+'}
                </span>)}
                {(boxDraft ?? samBox) && <span className="mask-sam-box" style={{
                  left: (((boxDraft ?? samBox)![0] / (alphaRef.current?.width || stage.width)) * 100) + '%',
                  top: (((boxDraft ?? samBox)![1] / (alphaRef.current?.height || stage.height)) * 100) + '%',
                  width: ((((boxDraft ?? samBox)![2] - (boxDraft ?? samBox)![0]) / (alphaRef.current?.width || stage.width)) * 100) + '%',
                  height: ((((boxDraft ?? samBox)![3] - (boxDraft ?? samBox)![1]) / (alphaRef.current?.height || stage.height)) * 100) + '%',
                }}/>}
              </div>}
            </div>
            {loading && <div className="mask-stage-loading"><span className="spinner dark"/>正在准备蒙版…</div>}
          </div>
          <div className="mask-toolbar">
            <div className="mask-mode"><button type="button" className={mode === 'keep' ? 'active' : ''} onClick={() => setMode('keep')}>保留</button><button type="button" className={mode === 'erase' ? 'active' : ''} onClick={() => setMode('erase')}>擦除</button></div>
            <div className="mask-view" role="group" aria-label="预览模式"><button type="button" className={view === 'result' ? 'active' : ''} onClick={() => setView('result')}>结果</button><button type="button" className={view === 'original' ? 'active' : ''} onClick={() => setView('original')}>原图</button><button type="button" className={view === 'mask' ? 'active' : ''} onClick={() => setView('mask')}>蒙版</button></div>
            <label className="mask-brush">笔刷<input type="range" min="8" max="140" step="2" value={brush} onChange={event => setBrush(Number(event.target.value))}/><em>{brush}px</em></label>
            <label className="mask-feather">羽化<input type="range" min="0" max="100" step="5" value={feather} onChange={event => setFeather(Number(event.target.value))}/><em>{feather}</em></label>
            <label className="mask-zoom">缩放<input type="range" min="1" max="4" step="0.25" value={zoom} onChange={event => setZoom(Number(event.target.value))}/><em>{Math.round(zoom * 100)}%</em></label>
            <button type="button" className="secondary" onClick={() => void runAuto()} disabled={loading || localBusy || saving}>重新自动分割</button>
          </div>
        </div>
        <aside className="mask-side">
          <div className={'mask-status ' + status}><strong>{maskStatusText(status)}</strong><span>{kindLabel}{coverage !== null ? ' · 保留约 ' + Math.round(coverage * 100) + '%' : ''}</span></div>
          <p className="mask-note">白色保留商品，黑色擦成透明。确认后生成只含原图 RGB 的商品层，后续背景与文字都由本地模板合成，不会重绘商品。</p>
          <p className="mask-hint">可以切到「原图」对照边缘，再用 1–4 倍缩放检查发丝、镂空和透明边缘。</p>
          {sku.productLayerPath && <div className="mask-layer-preview"><img src={sku.productLayerPath + '?v=' + encodeURIComponent(sku.productLayerHash ?? '')} alt="已确认商品层"/><span>已确认商品层</span></div>}
          <dl className="mask-meta">{sku.maskHash && <><dt>蒙版哈希</dt><dd>{sku.maskHash.slice(0, 12)}…</dd></>}{sku.productLayerHash && <><dt>商品层哈希</dt><dd>{sku.productLayerHash.slice(0, 12)}…</dd></>}</dl>
          <div className="mask-local">
            <strong>高级本地分割</strong>
            <p>只使用本机已安装的模型与权重；缺包或权重会明确报错，不联网下载、不消耗图像额度。</p>
            <label>模型<select value={localMethod} disabled={loading || localBusy || saving} onChange={event => {
              setLocalMethod(event.target.value as LocalMethod)
              setSamPoints([])
              setSamBox(null)
            }}>
              <option value="rembg">rembg / U2NET</option>
              <option value="birefnet">BiRefNet</option>
              <option value="sam">SAM（点选 / 框选）</option>
            </select></label>
            {localMethod === 'sam' && <>
              <div className="mask-sam-tools" role="group" aria-label="SAM 标注工具">
                <button type="button" className={samTool === 'positive' ? 'active' : ''} onClick={() => setSamTool('positive')}>正点</button>
                <button type="button" className={samTool === 'negative' ? 'active' : ''} onClick={() => setSamTool('negative')}>负点</button>
                <button type="button" className={samTool === 'box' ? 'active' : ''} onClick={() => setSamTool('box')}>框选</button>
              </div>
              <p className="mask-sam-count">已添加 {samPoints.length} 个点{samBox ? ' · 已框选区域' : ''}</p>
              <button type="button" className="secondary" onClick={() => { setSamPoints([]); setSamBox(null) }} disabled={localBusy}>清除 SAM 标注</button>
            </>}
            <label className="mask-check"><input type="checkbox" checked={mergeExisting} onChange={event => setMergeExisting(event.target.checked)} disabled={localBusy}/>与当前蒙版合并（适合多物体补选）</label>
            <button type="button" className="secondary full-width" onClick={() => void runLocal()} disabled={loading || localBusy || saving}>{localBusy ? <><span className="spinner dark"/>本地模型处理中…</> : '执行本地模型分割'}</button>
          </div>
          <div className="mask-actions">
            <button className="secondary full-width" onClick={() => void saveMask()} disabled={saving || loading || !maskReady}>{saving ? <><span className="spinner dark"/>处理中…</> : <><Icon name="check" size={16}/> 保存蒙版草稿</>}</button>
            <button className="primary full-width" onClick={() => void confirmLayer()} disabled={saving || loading || !maskReady || status === 'pending'}><Icon name="layers" size={16}/> 确认并锁定商品层</button>
          </div>
          <p className="mask-hint">保存草稿不会影响已生成素材；确认后再点「本地重排」即可用新商品层重新合成。</p>
        </aside>
      </div>
    </section>
  </div>
}
