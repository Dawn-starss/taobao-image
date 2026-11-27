import { useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'
import type { Asset, AssetLayout, AssetStrategy, Brief, FontId, GenerationMode, Health, LayerName, LayoutOverride, LayoutTemplateId, ListingCopy, LockedField, Project } from '../types'

type LayoutForm = {
  templateId: LayoutTemplateId; headline: string; subline: string; productScale: number; offsetX: number; offsetY: number
  productRotation: number; showShadow: boolean; showText: boolean; showFooter: boolean; fontId: FontId
  palette: string[]; accentColor: string; textColor: string; decoration: NonNullable<AssetLayout['decoration']>
  layerOrder: LayerName[]; textBehindProduct: boolean
}
const layerLabels: Record<LayerName, string> = { background: '背景', decoration: '装饰', product: '商品', shadow: '阴影', text: '文字' }
const lockedFieldLabels: Array<{ id: LockedField; label: string }> = [
  { id: 'copy', label: '上架文案' }, { id: 'name', label: '项目名称' }, { id: 'brief', label: '商品信息' }, { id: 'title', label: '素材标题' },
  { id: 'subline', label: '素材副标题' }, { id: 'layout', label: '排版' }, { id: 'palette', label: '配色' }, { id: 'font', label: '字体' },
  { id: 'layers', label: '图层' }, { id: 'analysis', label: '素材分析' }, { id: 'storyboard', label: '分镜结构' },
]
const defaultLayout: LayoutForm = { templateId: 'clean', headline: '', subline: '', productScale: 1, offsetX: 0, offsetY: 0, productRotation: 0, showShadow: true, showText: true, showFooter: true, fontId: 'sans', palette: ['#f7f5f1', '#2f2c28', '#b78b58', '#ffffff'], accentColor: '#b78b58', textColor: '#2f2c28', decoration: 'none', layerOrder: ['background', 'decoration', 'product', 'shadow', 'text'], textBehindProduct: false }
import { Icon } from './Icon'
import { AssetCard } from './AssetCard'
import { CopyPanel } from './CopyPanel'
import { SkuManager } from './SkuManager'
import { CreativePanel } from './CreativePanel'
import { CompositePanel } from './CompositePanel'
import { PromptGroupPanel } from './PromptGroupPanel'

export function Studio({ project, health, onChange, onBack, notify }: {
  project: Project; health: Health | null; onChange: (project: Project) => void
  onBack: () => void; notify: (message: string) => void
}) {
  const [tab, setTab] = useState<'main'|'detail'|'sku'>('main')
  const [structureDirty, setStructureDirty] = useState(false)
  const [name, setName] = useState(project.name)
  const [brief, setBrief] = useState<Brief>(project.brief)
  const [mode, setMode] = useState<GenerationMode>(project.generationMode)
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [prompt, setPrompt] = useState('')
  const [assetBusy, setAssetBusy] = useState(false)
  const [layoutBusy, setLayoutBusy] = useState(false)
  const [lockBusy, setLockBusy] = useState(false)
  const [strategyBusy, setStrategyBusy] = useState(false)
  const [layoutForm, setLayoutForm] = useState<LayoutForm>(defaultLayout)
  const [locksOpen, setLocksOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyBusy, setHistoryBusy] = useState(false)
  const [bgBusy, setBgBusy] = useState(false)
  const [copyBusy, setCopyBusy] = useState(false)
  const [reviewBusy, setReviewBusy] = useState(false)
  const projectBriefKey = JSON.stringify(project.brief)
  const busy = project.status === 'generating'
  const active = busy || project.assets.some(asset => asset.status === 'generating')
  const assets = useMemo(() => project.assets.filter(asset => asset.kind === tab), [project.assets, tab])
  const completed = project.assets.filter(asset => asset.status === 'completed').length
  const preview = project.assets.find(asset => asset.id === previewId) ?? null
  const previewStrategy: AssetStrategy = preview?.strategy ?? project.consistencyMode
  const copyLocked = project.lockedFields.includes('copy')
  const nameLocked = project.lockedFields.includes('name')
  const briefLocked = project.lockedFields.includes('brief')
  const strictOnly = project.consistencyMode === 'strict' && !project.assets.some(asset => asset.strategy === 'ai-creative')
  const backgroundEngine = strictOnly && project.generationMode !== 'offline' && Boolean(health?.aiConfigured)

  useEffect(() => { setName(project.name); setBrief(project.brief); setMode(project.generationMode) }, [project.id, project.name, projectBriefKey, project.generationMode])
  useEffect(() => { setStructureDirty(false) }, [project.id])
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => api.project(project.id).then(onChange).catch(() => undefined), 1400)
    return () => window.clearInterval(timer)
  }, [project.id, active, onChange])
  useEffect(() => { if (preview) setPrompt(preview.prompt) }, [previewId, preview?.prompt])
  useEffect(() => {
    if (!preview) return
    setLayoutForm({
      templateId: preview.layout?.templateId ?? 'clean',
      headline: preview.layout?.headline ?? '',
      subline: preview.layout?.subline ?? '',
      productScale: preview.layout?.productScale ?? 1,
      offsetX: preview.layout?.offsetX ?? 0,
      offsetY: preview.layout?.offsetY ?? 0,
      productRotation: preview.layout?.productRotation ?? 0,
      showShadow: preview.layout?.showShadow ?? true,
      showText: preview.layout?.showText ?? true,
      showFooter: preview.layout?.showFooter ?? true,
      fontId: preview.layout?.fontId ?? 'sans',
      palette: preview.layout?.palette ? [...preview.layout.palette] : [...defaultLayout.palette],
      accentColor: preview.layout?.accentColor ?? defaultLayout.accentColor,
      textColor: preview.layout?.textColor ?? defaultLayout.textColor,
      decoration: preview.layout?.decoration ?? 'none',
      layerOrder: preview.layout?.layerOrder ? [...preview.layout.layerOrder] : [...defaultLayout.layerOrder],
      textBehindProduct: preview.layout?.textBehindProduct ?? false
    })
  }, [previewId, preview?.layout?.updatedAt])

  const layoutOverride = (): LayoutOverride => {
    const override: LayoutOverride = {
      templateId: layoutForm.templateId,
      productScale: layoutForm.productScale,
      offsetX: layoutForm.offsetX,
      offsetY: layoutForm.offsetY,
      productRotation: layoutForm.productRotation,
      showShadow: layoutForm.showShadow,
      showText: layoutForm.showText,
      showFooter: layoutForm.showFooter,
      fontId: layoutForm.fontId,
      palette: layoutForm.palette as [string, string, string, string],
      accentColor: layoutForm.accentColor,
      textColor: layoutForm.textColor,
      decoration: layoutForm.decoration,
      layerOrder: layoutForm.layerOrder,
      textBehindProduct: layoutForm.textBehindProduct,
    }
    if (layoutForm.headline.trim()) override.headline = layoutForm.headline.trim()
    if (layoutForm.subline.trim()) override.subline = layoutForm.subline.trim()
    return override
  }

  const generateAll = async () => {
    if (structureDirty) { notify('请先保存 SKU 与素材设置，再开始生成'); return }
    const locked = project.assets.filter(asset => asset.locked).length
    const pending = project.assets.length - locked
    if (!pending) { notify('所有素材都已锁定，请先解锁再生成'); return }
    try {
      onChange(await api.generate(project.id))
      notify(locked ? `已开始生成 ${pending} 张图片，${locked} 张已锁定会跳过` : `已开始生成 ${pending} 张图片与上架文案`)
    } catch (error) { notify(error instanceof Error ? error.message : '生成失败') }
  }
  const runReview = async (assetId?: string) => {
    if (reviewBusy || busy) return
    setReviewBusy(true)
    try {
      const updated = await api.review(project.id, assetId ? [assetId] : undefined)
      onChange(updated)
      const summary = updated.review
      notify(summary
        ? `审稿完成：通过 ${summary.passed} · 待人工 ${summary.needsHuman} · 失败 ${summary.failed}`
        : '审稿完成')
    } catch (error) {
      notify(error instanceof Error ? error.message : '审稿失败')
    } finally { setReviewBusy(false) }
  }
  const regenerate = async (asset: Asset, customPrompt?: string) => {
    if (structureDirty) { notify('请先保存 SKU 与素材设置，再重新生成'); return }
    if (assetBusy) return
    setAssetBusy(true)
    try { onChange(await api.regenerateAsset(project.id, asset.id, customPrompt)); notify(`「${asset.name}」已更新`) }
    catch (error) { notify(error instanceof Error ? error.message : '重新生成失败') }
    finally { setAssetBusy(false) }
  }
  const applyLayout = async () => {
    if (!preview || layoutBusy) return
    setLayoutBusy(true)
    try {
      onChange(await api.relayout(project.id, preview.id, layoutOverride()))
      notify('已本地重排：背景、阴影与文字重新合成，商品像素未改动')
    } catch (error) {
      notify(error instanceof Error ? error.message : '本地重排失败')
    } finally { setLayoutBusy(false) }
  }
  const uploadBackground = async (file: File | null) => {
    if (!preview || !file || bgBusy) return
    if (preview.locked) { notify('该素材已锁定，请先解锁再更换背景'); return }
    if (previewStrategy === 'ai-creative') { notify('AI 创意图不能使用自定义背景，请先切回严格一致'); return }
    setBgBusy(true)
    try {
      onChange(await api.uploadBackground(project.id, preview.id, file))
      try {
        onChange(await api.relayout(project.id, preview.id, layoutOverride()))
        notify('自定义背景已应用：只做本地裁切与合成，没有请求图像模型')
      } catch (error) {
        notify('背景已保存，但本地重排失败：' + (error instanceof Error ? error.message : '请稍后重试'))
      }
    } catch (error) { notify(error instanceof Error ? error.message : '背景上传失败') }
    finally { setBgBusy(false) }
  }
  const clearBackground = async () => {
    if (!preview || bgBusy) return
    if (preview.locked) { notify('该素材已锁定，请先解锁再更换背景'); return }
    setBgBusy(true)
    try {
      onChange(await api.removeBackground(project.id, preview.id))
      try {
        onChange(await api.relayout(project.id, preview.id, layoutOverride()))
        notify('已移除自定义背景，重新使用本地模板背景')
      } catch (error) {
        notify('背景已移除，但本地重排失败：' + (error instanceof Error ? error.message : '请稍后重试'))
      }
    } catch (error) { notify(error instanceof Error ? error.message : '背景移除失败') }
    finally { setBgBusy(false) }
  }
  const toggleLock = async () => {
    if (!preview || lockBusy) return
    setLockBusy(true)
    try {
      const updated = await api.setAssetLock(project.id, preview.id, !preview.locked)
      onChange(updated)
      notify(preview.locked ? '已解锁素材' : '已锁定素材，批量生成会跳过它')
    } catch (error) {
      notify(error instanceof Error ? error.message : '素材锁定操作失败')
    } finally { setLockBusy(false) }
  }
  const setPreviewStrategy = async (strategy: AssetStrategy) => {
    if (!preview || strategyBusy) return
    if (strategy === 'ai-creative' && (project.generationMode === 'offline' || !health?.aiConfigured)) {
      notify('AI 自主需要可用的图像模型，且生成方式不能是离线合成')
      return
    }
    setStrategyBusy(true)
    try {
      const next = strategy === project.consistencyMode ? null : strategy
      onChange(await api.setAssetStrategy(project.id, preview.id, next))
      notify(strategy === 'ai-creative' ? '该素材已设为 AI 自主：重新生成会由模型重绘商品' : '该素材已设为严格一致：商品像素来自原图/已确认商品层')
    } catch (error) {
      notify(error instanceof Error ? error.message : '素材策略保存失败')
    } finally { setStrategyBusy(false) }
  }
  const toggleFieldLock = async (field: LockedField) => {
    const locked = project.lockedFields.includes(field)
    try {
      const next: LockedField[] = locked ? project.lockedFields.filter(item => item !== field) : [...project.lockedFields, field]
      onChange(await api.update(project.id, { lockedFields: next }))
      notify(`${lockedFieldLabels.find(item => item.id === field)?.label ?? field}已${locked ? '解锁' : '锁定'}`)
    } catch (error) { notify(error instanceof Error ? error.message : '字段锁定失败') }
  }
  const toggleCopyLock = () => toggleFieldLock('copy')
  const moveLayer = (index: number, direction: -1 | 1) => {
    const target = index + direction
    if (target < 0 || target >= layoutForm.layerOrder.length) return
    setLayoutForm(current => { const order = [...current.layerOrder]; [order[index], order[target]] = [order[target], order[index]]; return { ...current, layerOrder: order } })
  }
  const restoreHistory = async (historyId: string) => {
    if (historyBusy || !window.confirm('恢复后会用该历史快照替换当前素材与文案，确定继续？')) return
    setHistoryBusy(true)
    try { onChange(await api.restoreHistory(project.id, historyId)); notify('已恢复历史版本') }
    catch (error) { notify(error instanceof Error ? error.message : '历史恢复失败') }
    finally { setHistoryBusy(false) }
  }
  const saveCopy = async (copy: ListingCopy) => {
    try { onChange(await api.update(project.id, { copy })) } catch (error) { notify(error instanceof Error ? error.message : '文案保存失败') }
  }
  const regenerateCopy = async () => {
    setCopyBusy(true)
    try { onChange(await api.regenerateCopy(project.id)); notify('文案已重新生成') }
    catch (error) { notify(error instanceof Error ? error.message : '文案生成失败') }
    finally { setCopyBusy(false) }
  }
  const saveBrief = async () => {
    try { onChange(await api.update(project.id, { brief })) } catch (error) { notify(error instanceof Error ? error.message : '商品信息保存失败') }
  }
  const setBriefField = (key: keyof Brief, value: string) => setBrief(current => ({ ...current, [key]: value }))
  const ratioSize: Record<string, [number, number]> = { '1:1': [800, 800], '4:5': [800, 1000], '3:4': [750, 1000], '16:9': [1280, 720], '9:16': [720, 1280] }
  const activeSize = ratioSize[project.sizes?.[tab] ?? (tab === 'detail' ? '3:4' : '1:1')] ?? [800, 800]
  const layoutLocked = project.lockedFields.includes('layout')
  const titleLocked = project.lockedFields.includes('title')
  const sublineLocked = project.lockedFields.includes('subline')
  const fontLocked = project.lockedFields.includes('font')
  const paletteLocked = project.lockedFields.includes('palette')
  const layersLocked = project.lockedFields.includes('layers')

  return <div className="studio-shell">
    <header className="studio-header">
      <div className="studio-brand"><button className="icon-button back-button" onClick={onBack} title="返回项目列表"><Icon name="arrow" className="back-arrow"/></button><div className="brand-mark small"><Icon name="wand" size={19}/></div><span>上架工厂</span><i/></div>
      <div className="project-name"><input value={name} onChange={e => setName(e.target.value)} onBlur={async () => { if (name.trim() && name !== project.name) onChange(await api.update(project.id, { name: name.trim() })) }} disabled={nameLocked} aria-label="项目名称"/><span className={'project-status ' + project.status}>{busy ? '生成中' : project.status === 'completed' ? '已完成' : project.status === 'failed' ? '部分失败' : '待生成'}</span></div>
      <div className="studio-header-actions"><button className="secondary" onClick={() => void runReview()} disabled={busy || reviewBusy || !completed} title={completed ? '检查商品一致性、完整性与文字安全区' : '生成后才能审稿'}><Icon name="check" size={16}/>{reviewBusy ? '审稿中' : 'AI 审稿'}</button><button className="secondary" onClick={generateAll} disabled={busy || structureDirty} title={structureDirty ? '请先保存 SKU 与素材设置' : undefined}><Icon name="refresh" size={16}/>{structureDirty ? '请先保存 SKU 设置' : busy ? '正在生成' : completed ? '重新生成全部' : '开始生成'}</button><a className={'primary export-button ' + (!completed ? 'disabled' : '')} href={completed ? `/api/projects/${project.id}/export.zip` : undefined} download onClick={event => { if (!completed) event.preventDefault(); else notify('正在打包图片与上架文案') }}><Icon name="download" size={17}/> 导出上架包 <span>{completed}/{project.assets.length}</span></a></div>
    </header>
    {busy && <div className="global-progress"><div style={{ width: `${Math.max(project.progress, 2)}%` }}/><span><Icon name="sparkles" size={14}/> 正在生成素材，您可以先查看或编辑已完成的内容</span><strong>{project.progress}%</strong></div>}
    {project.status === 'failed' && project.error && <div className="error-banner"><span>{project.error}</span><button onClick={generateAll} disabled={structureDirty}>重试</button></div>}
    <SkuManager project={project} busy={busy} onChange={onChange} onDirtyChange={setStructureDirty} notify={notify}/>
    <CreativePanel project={project} busy={busy} onChange={onChange} notify={notify}/>
    <PromptGroupPanel project={project} onChange={onChange} notify={notify}/>
    <div className="project-control-strip"><button onClick={() => setLocksOpen(value => !value)}><Icon name="layers" size={15}/>字段锁定 <span>{project.lockedFields.length}/11</span><Icon name="chevron" size={14} className={locksOpen ? 'rotated' : ''}/></button><button onClick={() => setHistoryOpen(value => !value)}><Icon name="refresh" size={15}/>编辑历史 <span>{project.history?.length ?? 0}</span><Icon name="chevron" size={14} className={historyOpen ? 'rotated' : ''}/></button><em>锁定的内容不会被 AI、创意方案或批量生成覆盖</em></div>
    {locksOpen && <section className="project-lock-panel"><div className="production-head"><strong>字段锁定</strong><span>按字段保护当前项目内容</span></div><div className="lock-field-grid">{lockedFieldLabels.map(field => <button key={field.id} className={project.lockedFields.includes(field.id) ? 'active' : ''} onClick={() => void toggleFieldLock(field.id)}><Icon name={project.lockedFields.includes(field.id) ? 'lock' : 'edit'} size={14}/>{field.label}</button>)}</div></section>}
    {historyOpen && <section className="history-panel"><div className="production-head"><strong>编辑历史</strong><span>恢复会替换当前素材与文案，请先确认</span></div>{(project.history ?? []).length ? <div className="history-list">{(project.history ?? []).slice(0, 12).map(item => <article key={item.id}><div><strong>{item.summary}</strong><span>{item.action} · {new Date(item.at).toLocaleString('zh-CN')}</span></div><button onClick={() => void restoreHistory(item.id)} disabled={historyBusy}>{historyBusy ? '恢复中…' : '恢复此版本'}</button></article>)}</div> : <p className="creative-empty">还没有历史版本。生成、重排、文案修改等操作会自动记录。</p>}</section>}
    <CompositePanel project={project} busy={busy} onChange={onChange} notify={notify}/>
    <main className="studio-workspace">
      <aside className="source-panel">
        <div className="panel-title"><h2>商品信息</h2><span>{project.sourceImages.length} 张原图</span></div>
        <div className="source-images">{project.sourceImages.map((image, index) => <div key={image.id}><img src={image.url} alt={image.name}/><span>{project.skus.find(sku => sku.coverImageId === image.id)?.name ?? `图 ${index + 1}`}{project.skus.find(sku => sku.id === project.heroSkuId)?.coverImageId === image.id ? ' · 主推' : ''}</span></div>)}</div>
        <div className="source-form">
          <label>商品类目<input disabled={briefLocked} value={brief.category} onChange={e => setBriefField('category', e.target.value)} onBlur={saveBrief} placeholder="例如：发饰"/></label>
          <label>品牌名称<input disabled={briefLocked} value={brief.brand} onChange={e => setBriefField('brand', e.target.value)} onBlur={saveBrief} placeholder="选填"/></label>
          <label>视觉风格<select disabled={briefLocked} value={brief.style} onChange={e => { setBriefField('style', e.target.value); }} onBlur={saveBrief}><option>简约高级</option><option>清新自然</option><option>活力促销</option><option>国风雅致</option><option>轻奢质感</option></select></label>
          <label>目标人群<input disabled={briefLocked} value={brief.audience} onChange={e => setBriefField('audience', e.target.value)} onBlur={saveBrief} placeholder="选填"/></label>
          <label>补充信息<textarea disabled={briefLocked} value={brief.extraInfo} onChange={e => setBriefField('extraInfo', e.target.value)} onBlur={saveBrief} placeholder="材质、尺寸、颜色等已知信息"/></label>
          <label>生成方式<select value={mode} disabled title="生成方式在项目创建时确定"><option value="auto">智能选择</option><option value="offline">离线合成</option><option value="ai">AI 图像生成</option></select></label>
        </div>
        <div className="engine-status"><span className={'service-dot ' + (health?.aiConfigured && !strictOnly ? 'online' : '')}/><div><strong>{backgroundEngine ? '严格一致 · AI 空背景 + 本地合成' : strictOnly ? '严格一致 · 本地合成' : project.generationMode === 'offline' || !health?.aiConfigured ? '离线排版合成' : 'AI 图像生成'}</strong><p>{backgroundEngine ? '只有背景交给图像模型；商品像素与文字本地合成，每张记录模型与用量' : strictOnly ? '商品像素来自原图/已确认商品层，不交给图像模型' : project.generationMode === 'offline' || !health?.aiConfigured ? '无需密钥，素材本地生成' : '已连接图像生成服务；AI 自主素材会标注'}</p></div></div>
      </aside>
      <section className="assets-panel">
        <div className="assets-heading"><div><h1>视觉素材</h1><p>点击卡片可预览与调整提示词</p></div><div className="asset-summary"><span><Icon name="check" size={14}/>{completed} 张已生成</span>{project.usage && (project.usage.imageCalls > 0 || project.usage.successfulImages > 0 || project.usage.visionCalls > 0) && <span className="usage-chip" title={`成功出图 ${project.usage.successfulImages} 张；图像尝试 ${project.usage.imageCalls} 次，上限 ${health?.imageBudget ?? 60} 次；视觉审稿 ${project.usage.visionCalls} 次；合计 tokens ${project.usage.totalTokens}`}>成功出图 {project.usage.successfulImages} 张 · 模型调用 {project.usage.imageCalls + project.usage.visionCalls} 次</span>}</div></div>
        {project.review && <div className={'review-bar ' + (project.review.failed > 0 ? 'bad' : project.review.needsHuman > 0 ? 'warn' : 'ok')}><Icon name={project.review.failed > 0 ? 'close' : project.review.needsHuman > 0 ? 'external' : 'check'} size={14}/><span>审稿：通过 {project.review.passed} · 待人工 {project.review.needsHuman} · 失败 {project.review.failed} · 未检查 {project.review.skipped}</span><em>{project.review.model ? '视觉模型 ' + project.review.model : '本地结构检查'}</em>{project.review.warnings.length > 0 && <span className="review-warnings" title={project.review.warnings.join('；')}>有 {project.review.warnings.length} 条提示</span>}</div>}
        <div className="asset-tabs"><button className={tab === 'main' ? 'active' : ''} onClick={() => setTab('main')}><Icon name="image" size={17}/> 商品主图 <span>{project.assets.filter(asset => asset.kind === 'main').length}</span></button><button className={tab === 'detail' ? 'active' : ''} onClick={() => setTab('detail')}><Icon name="layout" size={17}/> 详情页图片 <span>{project.assets.filter(asset => asset.kind === 'detail').length}</span></button><button className={tab === 'sku' ? 'active' : ''} onClick={() => setTab('sku')}><Icon name="layers" size={17}/> SKU 图 <span>{project.assets.filter(asset => asset.kind === 'sku').length}</span></button><div className="size-note">{activeSize[0]} × {activeSize[1]} px · JPG{tab === 'sku' ? ' · 每款独立参考' : ''}</div></div>
        <div className={'asset-grid ' + tab}>{assets.map(asset => <AssetCard key={asset.id} asset={asset} onPreview={() => setPreviewId(asset.id)} onRegenerate={() => void regenerate(asset)}/>)}</div>
        <div className="assets-footnote"><Icon name="sparkles" size={14}/> 主图建议按「白底 → 场景 → 卖点 → 细节 → 信任」顺序上传；详情图可直接用于详情页排版。</div>
      </section>
      <CopyPanel copy={project.copy} busy={busy || copyBusy} locked={copyLocked} onSave={saveCopy} onRegenerate={regenerateCopy} onToggleLock={() => void toggleCopyLock()} notify={notify}/>
    </main>
    {preview && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setPreviewId(null) }}><section className="preview-modal">
      <div className="preview-modal-image"><img src={preview.url} alt={preview.name}/></div>
      <div className="preview-settings"><div className="preview-title"><div><span>{preview.kind === 'main' ? '商品主图' : preview.kind === 'detail' ? '详情页图片' : 'SKU 图'}</span><h2>{preview.name}</h2>{preview.skuIds.length > 0 && <small>参考：{preview.skuIds.map(id => project.skus.find(sku => sku.id === id)?.name ?? id).join('、')}</small>}</div><button className="icon-button" onClick={() => setPreviewId(null)}><Icon name="close"/></button></div>
        <div className="preview-spec"><span>{preview.width} × {preview.height} px</span><span>JPG</span><span>{preview.aiCreative ? 'AI 创意图 · ' + (preview.model || '模型未记录') : preview.background ? 'AI 空背景 · ' + preview.background.model : preview.provider}</span></div>
        <div className={'review-card ' + (preview.review?.status ?? 'none')}>
          <div className="review-card-head"><strong>{preview.review ? preview.review.status === 'passed' ? '审稿通过' : preview.review.status === 'failed' ? '审稿失败' : '待人工确认' : '尚未审稿'}</strong>{preview.review && <span>{preview.review.score} 分 · {preview.review.source === 'vision-ai' ? '视觉模型' : '本地检查'}{preview.review.model ? ' · ' + preview.review.model : ''}</span>}<button className="ghost" onClick={() => void runReview(preview.id)} disabled={reviewBusy || busy || preview.status !== 'completed'}>{reviewBusy ? '审稿中…' : '审当前素材'}</button></div>
          {preview.review ? <><p>{preview.review.summary}</p>{preview.review.issues.length > 0 && <ul>{preview.review.issues.slice(0, 6).map((issue, index) => <li key={issue.code + index} className={issue.severity}>{issue.message}</li>)}</ul>}<p className="review-token-note">{preview.review.source === 'vision-ai' ? `视觉审稿已调用模型${preview.review.model ? '（' + preview.review.model + '）' : ''}，输入 ${preview.review.usage?.inputImages ?? 0} 张参考图，合计 ${preview.review.usage?.totalTokens ?? 0} tokens。` : '本地结构检查未调用视觉模型，不消耗 tokens。'}</p></> : <p>生成完成后可审稿；视觉模型未配置时只做本地结构检查，不会伪造通过。</p>}
        </div>
        {preview.background && <div className="preview-bg-note"><div><strong>AI 空背景</strong><span>{preview.background.size} · 参考图 {preview.request?.referenceCount ?? 0} 张 · 商品像素本地合成</span></div><p>重新生成会按当前提示词替换背景；本地重排会复用已保存背景，不再调用图像模型。</p></div>}
        <div className="preview-custom-bg">
          <div className="preview-custom-bg-head"><strong>自定义背景</strong><em>本地裁切 · 不调用模型</em></div>
          {preview.customBackground ? <div className="preview-custom-bg-current">
            <img src={preview.customBackground.url} alt="自定义背景"/>
            <div>
              <p>{preview.customBackground.width} × {preview.customBackground.height} px · {new Date(preview.customBackground.uploadedAt).toLocaleDateString('zh-CN')}</p>
              <div className="preview-custom-bg-actions">
                <label className={'ghost' + (bgBusy || preview.locked || previewStrategy === 'ai-creative' ? ' disabled' : '')}>替换背景<input type="file" accept="image/jpeg,image/png,image/webp" disabled={bgBusy || preview.locked || previewStrategy === 'ai-creative'} onChange={event => { const file = event.target.files?.[0] ?? null; event.target.value = ''; void uploadBackground(file) }}/></label>
                <button className="ghost" onClick={() => void clearBackground()} disabled={bgBusy || preview.locked}>移除背景</button>
              </div>
            </div>
          </div> : <div className="preview-custom-bg-empty">
            <p>上传自己的背景图后，商品与文字仍在本地合成；严格一致下不会再为这张素材请求 AI 空背景。</p>
            <label className={'secondary' + (bgBusy || preview.locked || previewStrategy === 'ai-creative' ? ' disabled' : '')}>{bgBusy ? '上传中…' : '上传背景图'}<input type="file" accept="image/jpeg,image/png,image/webp" disabled={bgBusy || preview.locked || previewStrategy === 'ai-creative'} onChange={event => { const file = event.target.files?.[0] ?? null; event.target.value = ''; void uploadBackground(file) }}/></label>
          </div>}
        </div>
        <div className="preview-strategy">
          <span>商品一致性</span>
          <select value={previewStrategy} onChange={event => void setPreviewStrategy(event.target.value as AssetStrategy)} disabled={preview.locked || strategyBusy}>
            <option value="strict">严格一致（本地合成）</option>
            <option value="ai-creative" disabled={project.generationMode === 'offline' || !health?.aiConfigured}>AI 自主（模型重绘）</option>
          </select>
          <em>{previewStrategy === 'strict' ? '商品像素来自原图/已确认商品层' : '商品像素会被模型重绘，产物标注 AI 创意图'}</em>
        </div>
        {previewStrategy === 'ai-creative' && <p className="preview-ai-warning">AI 自主会把商品参考图交给图像模型，可能改变外形、颜色或配件；发布前必须逐张核对，不能当作严格一致图。</p>}
        <div className="layout-editor">
          <div className="layout-editor-head"><span>本地排版</span><em>{previewStrategy === 'ai-creative' ? 'AI 创意图不支持本地重排' : '不调用图像模型'}</em></div>
          <div className="advanced-layout-grid">
            <label>字体<select value={layoutForm.fontId} onChange={event => setLayoutForm(current => ({ ...current, fontId: event.target.value as FontId }))} disabled={preview.locked || previewStrategy === 'ai-creative' || fontLocked}><option value="sans">现代黑体</option><option value="serif">宋体 / 衬线</option><option value="rounded">圆体</option><option value="mono">等宽</option></select></label>
            <label>装饰<select value={layoutForm.decoration} onChange={event => setLayoutForm(current => ({ ...current, decoration: event.target.value as LayoutForm['decoration'] }))} disabled={preview.locked || previewStrategy === 'ai-creative' || layoutLocked}><option value="none">无</option><option value="dots">圆点</option><option value="lines">线条</option><option value="frame">边框</option></select></label>
            <label>强调色<input type="color" value={layoutForm.accentColor} onChange={event => setLayoutForm(current => ({ ...current, accentColor: event.target.value }))} disabled={preview.locked || previewStrategy === 'ai-creative' || paletteLocked}/></label>
            <label>文字色<input type="color" value={layoutForm.textColor} onChange={event => setLayoutForm(current => ({ ...current, textColor: event.target.value }))} disabled={preview.locked || previewStrategy === 'ai-creative' || paletteLocked}/></label>
          </div>
          <div className="palette-editor"><span>四色调色板</span><div>{layoutForm.palette.map((color, index) => <label key={index} title={`颜色 ${index + 1}`}><input type="color" value={color} onChange={event => setLayoutForm(current => ({ ...current, palette: current.palette.map((item, itemIndex) => itemIndex === index ? event.target.value : item) }))} disabled={preview.locked || previewStrategy === 'ai-creative' || paletteLocked}/><em>{color}</em></label>)}</div></div>
          <div className="layer-editor"><div><strong>图层顺序</strong><span>上方图层覆盖下方</span></div><ol>{layoutForm.layerOrder.map((layer, index) => <li key={layer}><span>{layerLabels[layer]}</span><button onClick={() => moveLayer(index, -1)} disabled={index === 0 || preview.locked || previewStrategy === 'ai-creative' || layersLocked} aria-label={`上移${layerLabels[layer]}`}>↑</button><button onClick={() => moveLayer(index, 1)} disabled={index === layoutForm.layerOrder.length - 1 || preview.locked || previewStrategy === 'ai-creative' || layersLocked} aria-label={`下移${layerLabels[layer]}`}>↓</button></li>)}</ol><label><input type="checkbox" checked={layoutForm.textBehindProduct} onChange={event => setLayoutForm(current => ({ ...current, textBehindProduct: event.target.checked }))} disabled={preview.locked || previewStrategy === 'ai-creative' || layersLocked}/>文字置于商品后方</label></div>
          <div className="layout-row">
            <label>模板<select value={layoutForm.templateId} onChange={event => setLayoutForm(current => ({ ...current, templateId: event.target.value as LayoutTemplateId }))} disabled={preview.locked || previewStrategy === 'ai-creative' || layoutLocked}><option value="clean">净白主图</option><option value="editorial">杂志分栏</option><option value="poster">氛围海报</option></select></label>
            <label>商品大小<input type="range" min="0.5" max="1.4" step="0.05" value={layoutForm.productScale} onChange={event => setLayoutForm(current => ({ ...current, productScale: Number(event.target.value) }))} disabled={preview.locked || previewStrategy === 'ai-creative' || layoutLocked}/><span>{Math.round(layoutForm.productScale * 100)}%</span></label>
          </div>
          <label className="layout-text">标题<input value={layoutForm.headline} maxLength={60} placeholder={preview.layout?.headline ?? '默认使用商品名称'} onChange={event => setLayoutForm(current => ({ ...current, headline: event.target.value }))} disabled={preview.locked || previewStrategy === 'ai-creative' || titleLocked}/></label>
          <label className="layout-text">副标题<input value={layoutForm.subline} maxLength={80} placeholder={preview.layout?.subline ?? '默认使用款式与风格'} onChange={event => setLayoutForm(current => ({ ...current, subline: event.target.value }))} disabled={preview.locked || previewStrategy === 'ai-creative' || sublineLocked}/></label>
          <div className="layout-row">
            <label>水平位移<input type="range" min="-220" max="220" step="2" value={layoutForm.offsetX} onChange={event => setLayoutForm(current => ({ ...current, offsetX: Number(event.target.value) }))} disabled={preview.locked || previewStrategy === 'ai-creative' || layoutLocked}/><span>{layoutForm.offsetX}</span></label>
            <label>垂直位移<input type="range" min="-220" max="220" step="2" value={layoutForm.offsetY} onChange={event => setLayoutForm(current => ({ ...current, offsetY: Number(event.target.value) }))} disabled={preview.locked || previewStrategy === 'ai-creative' || layoutLocked}/><span>{layoutForm.offsetY}</span></label>
          </div>
          <div className="layout-row">
            <label>商品旋转<input type="range" min="-20" max="20" step="1" value={layoutForm.productRotation} onChange={event => setLayoutForm(current => ({ ...current, productRotation: Number(event.target.value) }))} disabled={preview.locked || previewStrategy === 'ai-creative' || layoutLocked}/><span>{layoutForm.productRotation}°</span></label>
            <div className="layout-toggles">
              <label><input type="checkbox" checked={layoutForm.showShadow} onChange={event => setLayoutForm(current => ({ ...current, showShadow: event.target.checked }))} disabled={preview.locked || previewStrategy === 'ai-creative' || layoutLocked}/> 投影</label>
              <label><input type="checkbox" checked={layoutForm.showText} onChange={event => setLayoutForm(current => ({ ...current, showText: event.target.checked }))} disabled={preview.locked || previewStrategy === 'ai-creative' || layoutLocked}/> 文字</label>
              <label><input type="checkbox" checked={layoutForm.showFooter} onChange={event => setLayoutForm(current => ({ ...current, showFooter: event.target.checked }))} disabled={preview.locked || previewStrategy === 'ai-creative' || layoutLocked}/> 页脚</label>
            </div>
          </div>
          {preview.layout?.warnings && preview.layout.warnings.length > 0 && <p className="layout-warning">{preview.layout.warnings.join('；')}</p>}
          <button className="secondary full-width" onClick={() => void applyLayout()} disabled={layoutBusy || preview.locked || previewStrategy === 'ai-creative'}>{layoutBusy ? <><span className="spinner dark"/>正在重排…</> : <><Icon name="layout" size={16}/> 按当前排版重新合成</>}</button>
        </div>
        <div className="preview-lock-row"><span>{preview.locked ? '该素材已锁定，批量生成会跳过' : '锁定素材可避免被批量生成覆盖'}</span><button className={preview.locked ? 'secondary' : 'ghost'} onClick={() => void toggleLock()} disabled={lockBusy}>{lockBusy ? '处理中…' : preview.locked ? '解锁素材' : '锁定素材'}</button></div>
        <label className="prompt-label">{previewStrategy === 'strict' && (preview.background || backgroundEngine) ? '空背景提示词' : '生成提示词'} <span>可修改后重新生成</span></label><textarea value={prompt} onChange={e => setPrompt(e.target.value)} rows={7} disabled={preview.locked}/>
        <div className="prompt-note">{previewStrategy === 'strict' && (preview.background || backgroundEngine) ? '严格一致只生成空背景，提示词里不要写商品本身；商品与文字始终本地合成。' : '修改提示词只会重绘当前图片，不影响其他素材。'}</div>
        <button className="primary full-width" onClick={() => void regenerate(preview, prompt)} disabled={assetBusy || structureDirty || preview.locked}>{preview.locked ? <><Icon name="layers" size={17}/> 素材已锁定</> : assetBusy ? <><span className="spinner"/>正在重新生成…</> : <><Icon name="refresh" size={17}/> 按此提示词重新生成</>}</button>
        <a className="secondary full-width" href={preview.url} download={`${preview.name}.jpg`}><Icon name="download" size={17}/> 下载当前图片</a>
      </div>
    </section></div>}
  </div>
}
