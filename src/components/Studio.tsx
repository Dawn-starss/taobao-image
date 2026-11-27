import { useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'
import type { Asset, Brief, GenerationMode, Health, ListingCopy, Project } from '../types'
import { Icon } from './Icon'
import { AssetCard } from './AssetCard'
import { CopyPanel } from './CopyPanel'
import { SkuManager } from './SkuManager'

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
  const [copyBusy, setCopyBusy] = useState(false)
  const busy = project.status === 'generating'
  const assets = useMemo(() => project.assets.filter(asset => asset.kind === tab), [project.assets, tab])
  const completed = project.assets.filter(asset => asset.status === 'completed').length
  const preview = project.assets.find(asset => asset.id === previewId) ?? null

  useEffect(() => { setName(project.name); setBrief(project.brief); setMode(project.generationMode); setStructureDirty(false) }, [project.id])
  useEffect(() => {
    if (!busy) return
    const timer = window.setInterval(() => api.project(project.id).then(onChange).catch(() => undefined), 1400)
    return () => window.clearInterval(timer)
  }, [project.id, busy, onChange])
  useEffect(() => { if (preview) setPrompt(preview.prompt) }, [previewId, preview?.prompt])

  const generateAll = async () => {
    if (structureDirty) { notify('请先保存 SKU 与素材设置，再开始生成'); return }
    try { onChange(await api.generate(project.id)); notify(`已开始生成 ${project.assets.length} 张图片与上架文案`) }
    catch (error) { notify(error instanceof Error ? error.message : '生成失败') }
  }
  const regenerate = async (asset: Asset, customPrompt?: string) => {
    if (structureDirty) { notify('请先保存 SKU 与素材设置，再重新生成'); return }
    if (assetBusy) return
    setAssetBusy(true)
    try { onChange(await api.regenerateAsset(project.id, asset.id, customPrompt)); notify(`「${asset.name}」已更新`) }
    catch (error) { notify(error instanceof Error ? error.message : '重新生成失败') }
    finally { setAssetBusy(false) }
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

  return <div className="studio-shell">
    <header className="studio-header">
      <div className="studio-brand"><button className="icon-button back-button" onClick={onBack} title="返回项目列表"><Icon name="arrow" className="back-arrow"/></button><div className="brand-mark small"><Icon name="wand" size={19}/></div><span>上架工厂</span><i/></div>
      <div className="project-name"><input value={name} onChange={e => setName(e.target.value)} onBlur={async () => { if (name.trim() && name !== project.name) onChange(await api.update(project.id, { name: name.trim() })) }} aria-label="项目名称"/><span className={'project-status ' + project.status}>{busy ? '生成中' : project.status === 'completed' ? '已完成' : project.status === 'failed' ? '部分失败' : '待生成'}</span></div>
      <div className="studio-header-actions"><button className="secondary" onClick={generateAll} disabled={busy || structureDirty} title={structureDirty ? '请先保存 SKU 与素材设置' : undefined}><Icon name="refresh" size={16}/>{structureDirty ? '请先保存 SKU 设置' : busy ? '正在生成' : completed ? '重新生成全部' : '开始生成'}</button><a className={'primary export-button ' + (!completed ? 'disabled' : '')} href={completed ? `/api/projects/${project.id}/export.zip` : undefined} download onClick={event => { if (!completed) event.preventDefault(); else notify('正在打包图片与上架文案') }}><Icon name="download" size={17}/> 导出上架包 <span>{completed}/{project.assets.length}</span></a></div>
    </header>
    {busy && <div className="global-progress"><div style={{ width: `${Math.max(project.progress, 2)}%` }}/><span><Icon name="sparkles" size={14}/> 正在生成素材，您可以先查看或编辑已完成的内容</span><strong>{project.progress}%</strong></div>}
    {project.status === 'failed' && project.error && <div className="error-banner"><span>{project.error}</span><button onClick={generateAll} disabled={structureDirty}>重试</button></div>}
    <SkuManager project={project} busy={busy} onChange={onChange} onDirtyChange={setStructureDirty} notify={notify}/>
    <main className="studio-workspace">
      <aside className="source-panel">
        <div className="panel-title"><h2>商品信息</h2><span>{project.sourceImages.length} 张原图</span></div>
        <div className="source-images">{project.sourceImages.map((image, index) => <div key={image.id}><img src={image.url} alt={image.name}/><span>{project.skus.find(sku => sku.coverImageId === image.id)?.name ?? `图 ${index + 1}`}{project.skus.find(sku => sku.id === project.heroSkuId)?.coverImageId === image.id ? ' · 主推' : ''}</span></div>)}</div>
        <div className="source-form">
          <label>商品类目<input value={brief.category} onChange={e => setBriefField('category', e.target.value)} onBlur={saveBrief} placeholder="例如：发饰"/></label>
          <label>品牌名称<input value={brief.brand} onChange={e => setBriefField('brand', e.target.value)} onBlur={saveBrief} placeholder="选填"/></label>
          <label>视觉风格<select value={brief.style} onChange={e => { setBriefField('style', e.target.value); }} onBlur={saveBrief}><option>简约高级</option><option>清新自然</option><option>活力促销</option><option>国风雅致</option><option>轻奢质感</option></select></label>
          <label>目标人群<input value={brief.audience} onChange={e => setBriefField('audience', e.target.value)} onBlur={saveBrief} placeholder="选填"/></label>
          <label>补充信息<textarea value={brief.extraInfo} onChange={e => setBriefField('extraInfo', e.target.value)} onBlur={saveBrief} placeholder="材质、尺寸、颜色等已知信息"/></label>
          <label>生成方式<select value={mode} disabled title="生成方式在项目创建时确定"><option value="auto">智能选择</option><option value="offline">离线合成</option><option value="ai">AI 图像生成</option></select></label>
        </div>
        <div className="engine-status"><span className={'service-dot ' + (health?.aiConfigured ? 'online' : '')}/><div><strong>{project.generationMode === 'offline' || !health?.aiConfigured ? '离线排版合成' : 'AI 图像生成'}</strong><p>{project.generationMode === 'offline' || !health?.aiConfigured ? '无需密钥，素材本地生成' : '已连接图像生成服务'}</p></div></div>
      </aside>
      <section className="assets-panel">
        <div className="assets-heading"><div><h1>视觉素材</h1><p>点击卡片可预览与调整提示词</p></div><div className="asset-summary"><span><Icon name="check" size={14}/>{completed} 张已生成</span></div></div>
        <div className="asset-tabs"><button className={tab === 'main' ? 'active' : ''} onClick={() => setTab('main')}><Icon name="image" size={17}/> 商品主图 <span>{project.assets.filter(asset => asset.kind === 'main').length}</span></button><button className={tab === 'detail' ? 'active' : ''} onClick={() => setTab('detail')}><Icon name="layout" size={17}/> 详情页图片 <span>{project.assets.filter(asset => asset.kind === 'detail').length}</span></button><button className={tab === 'sku' ? 'active' : ''} onClick={() => setTab('sku')}><Icon name="layers" size={17}/> SKU 图 <span>{project.assets.filter(asset => asset.kind === 'sku').length}</span></button><div className="size-note">{tab === 'main' ? '800 × 800 px · JPG' : tab === 'detail' ? '750 × 1000 px · JPG' : '800 × 800 px · JPG · 每款独立参考'}</div></div>
        <div className={'asset-grid ' + tab}>{assets.map(asset => <AssetCard key={asset.id} asset={asset} onPreview={() => setPreviewId(asset.id)} onRegenerate={() => void regenerate(asset)}/>)}</div>
        <div className="assets-footnote"><Icon name="sparkles" size={14}/> 主图建议按「白底 → 场景 → 卖点 → 细节 → 信任」顺序上传；详情图可直接用于详情页排版。</div>
      </section>
      <CopyPanel copy={project.copy} busy={busy || copyBusy} onSave={saveCopy} onRegenerate={regenerateCopy} notify={notify}/>
    </main>
    {preview && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setPreviewId(null) }}><section className="preview-modal">
      <div className="preview-modal-image"><img src={preview.url} alt={preview.name}/></div>
      <div className="preview-settings"><div className="preview-title"><div><span>{preview.kind === 'main' ? '商品主图' : preview.kind === 'detail' ? '详情页图片' : 'SKU 图'}</span><h2>{preview.name}</h2>{preview.skuIds.length > 0 && <small>参考：{preview.skuIds.map(id => project.skus.find(sku => sku.id === id)?.name ?? id).join('、')}</small>}</div><button className="icon-button" onClick={() => setPreviewId(null)}><Icon name="close"/></button></div>
        <div className="preview-spec"><span>{preview.width} × {preview.height} px</span><span>JPG</span><span>{preview.provider}</span></div>
        <label className="prompt-label">生成提示词 <span>可修改后重新生成</span></label><textarea value={prompt} onChange={e => setPrompt(e.target.value)} rows={9}/>
        <div className="prompt-note">修改提示词只会重绘当前图片，不影响其他素材。</div>
        <button className="primary full-width" onClick={() => void regenerate(preview, prompt)} disabled={assetBusy || structureDirty}>{assetBusy ? <><span className="spinner"/>正在重新生成…</> : <><Icon name="refresh" size={17}/> 按此提示词重新生成</>}</button>
        <a className="secondary full-width" href={preview.url} download={`${preview.name}.jpg`}><Icon name="download" size={17}/> 下载当前图片</a>
      </div>
    </section></div>}
  </div>
}
