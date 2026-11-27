import { useRef, useState } from 'react'
import { api } from '../lib/api'
import type { AssetPlan, AutomationMode, Brief, ConsistencyMode, GenerationMode, Health, Project } from '../types'
import { inspectImage, suggestGroups, type ImageFeature } from '../lib/imageGrouping'
import { Icon } from './Icon'
import { SettingsPanel } from './SettingsPanel'

type PendingFile = { file: File; preview: string; id: string; feature?: ImageFeature; groupId?: string; analysisError?: string; manual?: boolean; fallbackGroup?: string }
type GroupedFile = PendingFile & { fallbackGroup: string }
const emptyBrief: Brief = { category: '', brand: '', style: '简约高级', audience: '', extraInfo: '', request: '' }

export function UploadStudio({ projects, health, onOpen, onCreated, onDelete, onHealthChange, onOpenFreeform, notify }: {
  projects: Project[]; health: Health | null; onOpen: (project: Project) => void
  onCreated: (project: Project) => void; onDelete: (id: string) => Promise<void>; onHealthChange: (health: Health) => void
  onOpenFreeform: () => void; notify: (message: string) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [files, setFiles] = useState<PendingFile[]>([])
  const [brief, setBrief] = useState<Brief>(emptyBrief)
  const [mode, setMode] = useState<GenerationMode>('auto')
  const [assetPlan, setAssetPlan] = useState<AssetPlan>({ main: 5, detail: 10, skuPerSku: 1 })
  const [automationMode, setAutomationMode] = useState<AutomationMode>('one-click')
  const [consistencyMode, setConsistencyMode] = useState<ConsistencyMode>('strict')
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [analyzing, setAnalyzing] = useState(false)
  const [showOptions, setShowOptions] = useState(false)
  const [showSettings, setShowSettings] = useState(false)

  const addFiles = async (incoming: File[]) => {
    if (analyzing) { notify('图片正在本机分析，请稍候再添加'); return }
    const valid = incoming.filter(file => /^image\/(jpeg|png|webp)$/.test(file.type) && file.size <= 10 * 1024 * 1024)
    if (valid.length !== incoming.length) notify('仅支持 JPG、PNG、WebP，且单张不超过 10MB')
    const available = Math.max(0, 8 - files.length)
    const selected: GroupedFile[] = valid.slice(0, available).map(file => ({ file, preview: URL.createObjectURL(file), id: `${file.name}-${file.lastModified}-${Math.random()}`, fallbackGroup: '' }))
    if (valid.length > available) notify('每个项目最多上传 8 张商品图')
    if (!selected.length) return
    setAnalyzing(true)
    setFiles(current => [...current, ...selected])
    try {
      const analyzed = await Promise.all(selected.map(async (item, index) => {
        try { return { ...item, feature: await inspectImage(item.file), fallbackGroup: 'single-' + index + '-' + item.id } satisfies GroupedFile }
        catch { return { ...item, analysisError: '无法读取图片，已保留为独立商品组', fallbackGroup: 'single-' + index + '-' + item.id } satisfies GroupedFile }
      }))
      const complete = await Promise.all(files.map(async item => {
        if (item.feature || item.analysisError) return item
        try { return { ...item, feature: await inspectImage(item.file), fallbackGroup: 'single-' + item.id } satisfies GroupedFile }
        catch { return { ...item, analysisError: '无法读取图片，已保留为独立商品组', fallbackGroup: 'single-' + item.id } satisfies GroupedFile }
      }))
      const all = [...complete, ...analyzed]
      const ready = all.filter((item): item is typeof item & { feature: ImageFeature } => Boolean(item.feature) && !item.manual)
      const suggested = suggestGroups(ready)
      let readyIndex = 0
      const grouped = all.map(item => item.manual ? item : item.feature ? { ...item, groupId: suggested[readyIndex++] } : { ...item, groupId: item.fallbackGroup })
      setFiles(current => current.map(item => grouped.find(candidate => candidate.id === item.id) ?? item))
      const failures = grouped.filter(item => item.analysisError)
      if (failures.length) notify(`${failures.length} 张图片本地分析失败，已作为独立商品组保留：${failures.map(item => item.file.name).join('、')}`)
      else if (grouped.length > 1) notify(`已在本机完成分组：${new Set(grouped.map(item => item.groupId)).size} 个商品组，请核对后生成`)
    } finally { setAnalyzing(false) }
  }
  const removeFile = (id: string) => setFiles(current => {
    const target = current.find(item => item.id === id); if (target) URL.revokeObjectURL(target.preview)
    return current.filter(item => item.id !== id)
  })
  const assignGroup = (id: string, groupId: string) => setFiles(current => current.map(item => item.id === id ? { ...item, groupId, manual: true } : item))
  const groups = Array.from(new Set(files.map(item => item.groupId).filter((value): value is string => Boolean(value))))
  const submit = async () => {
    if (!files.length || busy || analyzing) return
    setBusy(true)
    try {
      const created = await api.create(files.map(item => item.file), brief, mode, assetPlan, automationMode, consistencyMode)
      let project = created
      if (created.sourceImages.length !== files.length) throw new Error('商品图片与项目素材数量不一致，请重新上传')
      const skus = groups.map((groupId, index) => {
        const members = files.filter(item => item.groupId === groupId)
        const assigned = members.map(member => created.sourceImages[files.findIndex(item => item.id === member.id)]).filter((image): image is NonNullable<typeof image> => Boolean(image))
        return { id: `sku-${index + 1}`, name: `商品 ${String(index + 1).padStart(2, '0')}`, sourceImageIds: assigned.map(image => image.id), coverImageId: assigned[0]?.id ?? '', facts: { color: '', material: '', size: '', notes: '' }, unconfirmedFields: ['color', 'material', 'size'] }
      }).filter(sku => sku.coverImageId)
      if (skus.length !== groups.length) throw new Error('商品图片与项目素材对应失败，请重新上传')
      project = await api.update(created.id, { skus, assetPlan, heroSkuId: skus[0].id })
      try {
        const prepared = await api.prepare(project.id)
        project = prepared.project
        const reviewCount = prepared.masks.filter(item => item.status === 'needs-review').length
        if (reviewCount > 0) {
          onCreated(project)
          notify(consistencyMode === 'strict'
            ? `${reviewCount} 个商品的蒙版需要人工确认；已暂停生成，请进入工作台检查蒙版后继续`
            : `${reviewCount} 个商品的蒙版需要人工确认；AI 自主模式可继续，也可进入工作台先修正`)
          if (consistencyMode === 'strict') return
        } else if (prepared.masks.length > 0) {
          notify('已在本机完成像素分析与商品蒙版锁定，商品层将严格复用原图像素')
        }
      } catch (error) {
        if (consistencyMode === 'strict') {
          onCreated(project)
          notify('自动准备未完成，严格一致模式已暂停生成：' + (error instanceof Error ? error.message : '未知错误') + '；请进入工作台检查')
          return
        }
        notify('自动准备未完成，将按 AI 自主模式继续：' + (error instanceof Error ? error.message : '未知错误'))
      }
      if (automationMode !== 'advanced') {
        try {
          const planned = await api.createPlan(created.id, brief.request ?? '', Boolean(health?.textConfigured))
          project = await api.applyPlan(planned.id)
        } catch (error) {
          notify('创意方案未应用：' + (error instanceof Error ? error.message : '未知错误') + '；已创建项目，可进入工作台手动规划')
        }
      }
      if (automationMode === 'one-click') {
        try {
          const generating = await api.generate(project.id)
          onCreated(generating)
          notify(`已按 ${groups.length} 个商品组开始生成全套素材，失败素材可在工作台单独重试`)
        } catch (error) {
          onCreated(project)
          notify('项目已创建，但生成启动失败：' + (error instanceof Error ? error.message : '未知错误') + '；请进入工作台重试')
        }
      } else {
        onCreated(project)
        notify(automationMode === 'guided' ? '已按一句话需求生成方案，可在工作台预览后开始生成'
          : '已创建项目，进入工作台可逐项调整创意与排版')
      }
    } catch (error) { notify(error instanceof Error ? error.message : '创建项目失败') }
    finally { setBusy(false) }
  }
  const set = (key: keyof Brief, value: string) => setBrief(current => ({ ...current, [key]: value }))
  const chooseConsistency = (next: ConsistencyMode) => {
    setConsistencyMode(next)
    if (next === 'strict' && mode === 'ai') setMode('auto')
  }

  return <div className="landing">
    <header className="landing-nav">
      <div className="brand"><div className="brand-mark"><Icon name="wand" size={22}/></div><div><strong>上架工厂</strong><span>LISTING STUDIO</span></div></div>
      <div className="nav-right"><span className={'service-dot ' + (health?.aiConfigured || health?.textConfigured ? 'online' : '')}/>{health?.aiConfigured ? 'AI 生成已连接' : health?.textConfigured ? 'AI 文案已连接 · 图片离线' : '离线合成可用'}<span className="nav-divider"/><button className="nav-link" onClick={onOpenFreeform}><Icon name="sparkles" size={15}/> 自由创作</button><span className="nav-divider"/><button className="settings-btn" onClick={() => setShowSettings(true)}><Icon name="settings" size={16}/> 设置</button></div>
    </header>
    <main className="landing-main">
      <section className="hero">
        <div className="hero-copy">
          <div className="eyebrow"><Icon name="sparkles" size={15}/> 淘宝商品素材工作站</div>
          <h1>一张商品图，<br/>生成<span>整套上架素材。</span></h1>
          <p>不用学提示词，不用反复排版。导入商品图，主图、详情页和上架文案一次备齐。</p>
          <div className="deliverables">
            <div><strong>{assetPlan.main}</strong><span>张方形主图</span></div><i/>
            <div><strong>{assetPlan.detail}</strong><span>张详情长图</span></div><i/>
            <div><strong>1</strong><span>套上架文案</span></div>
          </div>
          <div className="hero-note"><Icon name="check" size={16}/> 商品图片与项目数据仅保存在本机</div>
        </div>
        <section className="upload-card">
          <div className="card-heading"><div><span className="step-index">01</span><h2>导入商品图</h2></div><span>最多 8 张</span></div>
          <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={event => { addFiles(Array.from(event.target.files ?? [])); event.target.value = '' }}/>
          {files.length === 0 ? <button className={'dropzone ' + (dragging ? 'dragging' : '')} onClick={() => inputRef.current?.click()} onDragOver={event => { event.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)} onDrop={event => { event.preventDefault(); setDragging(false); addFiles(Array.from(event.dataTransfer.files)) }}>
            <div className="upload-icon"><Icon name="upload" size={28}/></div><strong>点击选择，或拖拽图片到这里</strong><span>JPG / PNG / WebP · 单张不超过 10MB</span><small>建议上传白底图、细节图与场景图，效果更完整</small>
          </button> : <div className="upload-preview-wrap">
            <div className="upload-previews">{files.map(item => <div className="upload-preview" key={item.id}><img src={item.preview} alt={item.file.name}/><button onClick={() => removeFile(item.id)} aria-label="移除图片"><Icon name="close" size={14}/></button></div>)}{files.length < 8 && <button className="add-image" onClick={() => inputRef.current?.click()}><Icon name="plus"/><span>添加</span></button>}</div>
            <div className="file-summary"><span>{analyzing ? '正在本机分析图片…' : `已选择 ${files.length} 张图片 · ${groups.length || files.length} 个商品组`}</span><button onClick={() => inputRef.current?.click()}>重新选择</button></div>
            {files.length > 1 && !analyzing && <div className="image-groups"><div className="image-groups-head"><strong>商品分组</strong><span>自动分组可修改；同组图片会作为同一商品的参考图</span></div><div className="image-group-list">{files.map((item, index) => <label key={item.id}><span>{index + 1}. {item.file.name}</span><select value={item.groupId ?? ''} onChange={event => assignGroup(item.id, event.target.value)}>{groups.map((groupId, groupIndex) => <option key={groupId} value={groupId}>商品组 {groupIndex + 1}</option>)}<option value={`new-${item.id}`}>＋ 新商品组</option></select></label>)}</div><small>分组仅在你的浏览器中计算，不上传图片到分析服务。</small></div>}
          </div>}
          <button className="options-toggle" onClick={() => setShowOptions(value => !value)}><Icon name="edit" size={16}/> 补充商品信息 <span>选填，让文案更准确</span><Icon name="chevron" size={15} className={showOptions ? 'rotated' : ''}/></button>
          {showOptions && <div className="brief-fields">
            <label>商品类目<input value={brief.category} onChange={e => set('category', e.target.value)} placeholder="例如：珍珠发夹"/></label>
            <label>品牌名称<input value={brief.brand} onChange={e => set('brand', e.target.value)} placeholder="没有可留空"/></label>
            <label>视觉风格<select value={brief.style} onChange={e => set('style', e.target.value)}><option>简约高级</option><option>清新自然</option><option>活力促销</option><option>国风雅致</option><option>轻奢质感</option></select></label>
            <label>目标人群<input value={brief.audience} onChange={e => set('audience', e.target.value)} placeholder="例如：日常通勤女性"/></label>
            <label className="full">补充信息<textarea value={brief.extraInfo} onChange={e => set('extraInfo', e.target.value)} placeholder="已知材质、尺寸、颜色、适用场景等；请勿填写无法确认的信息"/></label>
          </div>}
          <div className="mode-row"><span>生成方式</span><select value={mode} onChange={e => setMode(e.target.value as GenerationMode)}><option value="auto">智能选择（推荐）</option><option value="offline">离线排版合成</option><option value="ai" disabled={consistencyMode !== 'ai-creative'}>AI 图像生成（需 AI 自主）</option></select>{consistencyMode === 'strict' && <em className="mode-hint">严格一致只用原图本地合成，不调用图像模型</em>}</div>
          <div className="asset-plan-box">
            <div className="asset-plan-head"><strong>素材清单</strong><span>主图、详情按链接出；SKU 图按款数各出一份</span></div>
            <div className="asset-plan-grid">
              <label>主图<input type="number" min="0" max="10" value={assetPlan.main} onChange={e => setAssetPlan(current => ({ ...current, main: Math.max(0, Math.min(10, Number(e.target.value))) }))}/><em>张</em></label>
              <label>详情屏<input type="number" min="0" max="30" value={assetPlan.detail} onChange={e => setAssetPlan(current => ({ ...current, detail: Math.max(0, Math.min(30, Number(e.target.value))) }))}/><em>张</em></label>
              <label>每款 SKU 图<input type="number" min="0" max="5" value={assetPlan.skuPerSku} onChange={e => setAssetPlan(current => ({ ...current, skuPerSku: Math.max(0, Math.min(5, Number(e.target.value))) }))}/><em>张</em></label>
            </div>
          </div>
          <div className="automation-box">
            <div className="automation-head"><strong>创作方式</strong><span>进入工作台后仍可调整</span></div>
            <div className="automation-modes">
              <button className={automationMode === 'one-click' ? 'active' : ''} onClick={() => setAutomationMode('one-click')}><strong>一键自动</strong><span>直接出图</span></button>
              <button className={automationMode === 'guided' ? 'active' : ''} onClick={() => setAutomationMode('guided')}><strong>轻量定制</strong><span>一句需求</span></button>
              <button className={automationMode === 'advanced' ? 'active' : ''} onClick={() => setAutomationMode('advanced')}><strong>高级编辑</strong><span>先建项目</span></button>
            </div>
            {automationMode === 'guided' && <label className="guided-request">一句话需求<input value={brief.request ?? ''} maxLength={200} onChange={e => setBrief(current => ({ ...current, request: e.target.value }))} placeholder="例如：突出礼盒感，背景更暖"/></label>}
            <div className="consistency-row">
              <span>一致性</span>
              <button className={consistencyMode === 'strict' ? 'active' : ''} onClick={() => chooseConsistency('strict')}>严格一致<em>商品像素来自原图</em></button>
              <button className={consistencyMode === 'ai-creative' ? 'active' : ''} disabled={!health?.aiConfigured} title={health?.aiConfigured ? '模型自由构图，产物标记为 AI 创意图' : '需先在设置中配置图像生成模型'} onClick={() => chooseConsistency('ai-creative')}>AI 自主<em>{health?.aiConfigured ? '模型自由构图' : '需配置图像模型'}</em></button>
            </div>
          </div>
          <button className="primary generate-button" disabled={!files.length || busy || analyzing} onClick={submit}>{busy ? <><span className="spinner"/>正在创建项目…</> : <><Icon name="sparkles" size={19}/> 导入并生成全套素材 <Icon name="arrow" size={18}/></>}</button>
          <p className="generate-hint">本地自动分组，一键直接生成 · 逐张失败可在工作台重试</p>
        </section>
      </section>
      {projects.length > 0 && <section className="recent-section"><div className="section-title"><div><span className="step-index">02</span><h2>最近项目</h2></div><span>{projects.length} 个项目</span></div><div className="project-grid">{projects.slice(0, 6).map(item => <article className="project-card" key={item.id} onClick={() => onOpen(item)}>
        <div className="project-thumb">{item.sourceImages[0] ? <img src={item.sourceImages[0].url} alt=""/> : <Icon name="image"/>}<span className={'status-badge ' + item.status}>{item.status === 'completed' ? '已完成' : item.status === 'generating' ? `生成中 ${item.progress}%` : item.status === 'failed' ? '需重试' : '草稿'}</span></div>
        <div className="project-info"><h3>{item.name}</h3><p>{item.assets.filter(asset => asset.status === 'completed').length} 张素材 · {new Date(item.updatedAt).toLocaleDateString('zh-CN')}</p></div>
        <button className="icon-button project-delete" onClick={event => { event.stopPropagation(); if (window.confirm('确定删除这个项目及全部素材吗？')) void onDelete(item.id) }}><Icon name="trash" size={16}/></button>
      </article>)}</div></section>}
    </main>
    <footer className="landing-footer">为个体商家与小团队而做 <span>·</span> 从商品图到可上架素材</footer>
    {showSettings && <SettingsPanel health={health} onSaved={onHealthChange} onClose={() => setShowSettings(false)} notify={notify}/>}
  </div>
}
