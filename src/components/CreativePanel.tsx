import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import type { AspectRatio, AssetKind, AssetPlan, AutomationMode, ConsistencyMode, CustomStoryboardInput, PlanCapabilities, Project } from '../types'
import { featureDistance, inspectImage } from '../lib/imageGrouping'
import { Icon } from './Icon'

const modeLabels: Array<{ id: AutomationMode; label: string }> = [
  { id: 'one-click', label: '一键自动' },
  { id: 'guided', label: '轻量定制' },
  { id: 'advanced', label: '高级编辑' },
]

export function CreativePanel({ project, busy, onChange, notify }: {
  project: Project; busy: boolean; onChange: (project: Project) => void; notify: (message: string) => void
}) {
  const plan = project.creativePlan
  const [open, setOpen] = useState(false)
  const [request, setRequest] = useState(project.brief.request ?? '')
  const [planBusy, setPlanBusy] = useState(false)
  const [applyBusy, setApplyBusy] = useState(false)
  const [useTextAi, setUseTextAi] = useState(false)
  const [capabilities, setCapabilities] = useState<PlanCapabilities | null>(plan?.capabilities ?? null)
  const [analysisBusy, setAnalysisBusy] = useState(false)
  const [duplicate, setDuplicate] = useState<{ score: number; pair: string } | null>(null)
  const [storyboard, setStoryboard] = useState<CustomStoryboardInput>({ kind: 'main', role: '自定义主图', templateId: 'clean', headline: '', subline: '' })
  const [storyboardBusy, setStoryboardBusy] = useState(false)
  const applied = Boolean(plan?.appliedAt)
  const stale = Boolean(plan && (plan.automationMode !== project.automationMode || plan.consistencyMode !== project.consistencyMode))

  useEffect(() => {
    let alive = true
    api.creativeCapabilities(project.id).then(value => { if (alive) setCapabilities(value) }).catch(() => undefined)
    return () => { alive = false }
  }, [project.id])
  useEffect(() => { setRequest(project.brief.request ?? '') }, [project.brief.request])
  useEffect(() => {
    if (!open || project.sourceImages.length < 2) { setDuplicate(null); return }
    let alive = true
    void (async () => {
      try {
        const features = await Promise.all(project.sourceImages.map(async image => { const blob = await (await fetch(image.url)).blob(); return { name: image.name, feature: await inspectImage(new File([blob], image.name, { type: blob.type || 'image/jpeg' })) } }))
        let score = 0; let pair = ''
        for (let left = 0; left < features.length; left++) for (let right = left + 1; right < features.length; right++) {
          const candidate = Math.max(0, Math.round((1.15 - featureDistance(features[left].feature, features[right].feature)) / 1.15 * 100))
          if (candidate > score) { score = candidate; pair = `${features[left].name} ↔ ${features[right].name}` }
        }
        if (alive) setDuplicate({ score, pair })
      } catch { if (alive) setDuplicate(null) }
    })()
    return () => { alive = false }
  }, [open, project.id, project.sourceImages])

  const analyzeSources = async () => {
    if (analysisBusy || busy) return
    setAnalysisBusy(true)
    try { onChange(await api.analyzeSources(project.id)); notify('已分析全部来源图片') }
    catch (error) { notify(error instanceof Error ? error.message : '素材分析失败') }
    finally { setAnalysisBusy(false) }
  }
  const updateSizes = async (kind: AssetKind, size: AspectRatio) => {
    if (busy || project.sizes?.[kind] === size) return
    const sizes = { main: project.sizes?.main ?? '1:1', detail: project.sizes?.detail ?? '3:4', sku: project.sizes?.sku ?? '1:1', [kind]: size } as Record<AssetKind, AspectRatio>
    try { onChange(await api.update(project.id, { sizes })) }
    catch (error) { notify(error instanceof Error ? error.message : '画幅保存失败') }
  }
  const applyPreset = async (main: number, detail: number, skuPerSku: number) => {
    if (busy) return
    const assetPlan: AssetPlan = { main, detail, skuPerSku }
    try { onChange(await api.update(project.id, { assetPlan })); notify('已应用素材数量预设') }
    catch (error) { notify(error instanceof Error ? error.message : '预设应用失败') }
  }
  const addStoryboard = async () => {
    if (storyboardBusy || busy || !storyboard.role.trim()) return
    setStoryboardBusy(true)
    try { onChange(await api.addStoryboard(project.id, { ...storyboard, role: storyboard.role.trim(), headline: storyboard.headline?.trim(), subline: storyboard.subline?.trim() })); notify('已添加自定义分镜') }
    catch (error) { notify(error instanceof Error ? error.message : '分镜添加失败') }
    finally { setStoryboardBusy(false) }
  }
  const deleteStoryboard = async (id: string) => {
    if (busy) return
    try { onChange(await api.deleteStoryboard(project.id, id)); notify('已删除自定义分镜') }
    catch (error) { notify(error instanceof Error ? error.message : '分镜删除失败') }
  }

  const changeMode = async (automationMode: AutomationMode) => {
    if (busy || automationMode === project.automationMode) return
    try { onChange(await api.update(project.id, { automationMode })) }
    catch (error) { notify(error instanceof Error ? error.message : '创作方式保存失败') }
  }
  const changeConsistency = async (consistencyMode: ConsistencyMode) => {
    if (busy || consistencyMode === project.consistencyMode) return
    if (consistencyMode === 'ai-creative' && !(capabilities?.imageAi ?? false)) {
      notify('AI 自主需要先配置图像生成模型；当前请使用严格一致')
      return
    }
    if (consistencyMode === 'ai-creative' && project.generationMode === 'offline') {
      notify('当前项目是离线合成，不能切换 AI 自主；请新建项目并选择 AI 自主')
      return
    }
    try { onChange(await api.update(project.id, { consistencyMode })) }
    catch (error) { notify(error instanceof Error ? error.message : '一致性模式保存失败') }
  }
  const generatePlan = async () => {
    if (busy || planBusy) return
    setPlanBusy(true)
    try {
      const updated = await api.createPlan(project.id, request.trim(), useTextAi)
      onChange(updated)
      notify(updated.creativePlan?.source === 'text-ai' ? '创意方案已生成（文字 AI 润色），可预览后应用' : '创意方案已生成，可预览后应用')
    } catch (error) { notify(error instanceof Error ? error.message : '创意方案生成失败') }
    finally { setPlanBusy(false) }
  }
  const applyCurrentPlan = async () => {
    if (busy || applyBusy || !plan) return
    setApplyBusy(true)
    try { onChange(await api.applyPlan(project.id)); notify('已应用创意方案：更新文案、主推款与未锁定素材的排版') }
    catch (error) { notify(error instanceof Error ? error.message : '应用创意方案失败') }
    finally { setApplyBusy(false) }
  }

  const heroName = project.skus.find(sku => sku.id === plan?.heroSkuId)?.name ?? project.skus.find(sku => sku.id === project.heroSkuId)?.name ?? '未设置'
  return <section className={'creative-panel' + (open ? ' open' : '')}>
    <div className="creative-head">
      <button className="creative-toggle" onClick={() => setOpen(value => !value)} aria-label="展开或收起创意方案">
        <Icon name="sparkles" size={14}/>
        <strong>创意方案</strong>
        <span>{plan ? plan.designDna.name + ' · ' + (plan.source === 'local' ? '本地规则' : plan.source === 'text-ai' ? '文字 AI' : '视觉 AI') : '未生成'}</span>
        {applied && !stale && <em className="creative-applied">已应用</em>}
        {stale && <em className="creative-stale">待更新</em>}
        <Icon name="chevron" size={14} className={open ? 'rotated' : ''}/>
      </button>
      <div className="creative-mode-chips">{modeLabels.map(item => <button key={item.id} className={project.automationMode === item.id ? 'active' : ''} onClick={() => void changeMode(item.id)} disabled={busy}>{item.label}</button>)}</div>
      <div className="creative-consistency">
        <button className={project.consistencyMode === 'strict' ? 'active' : ''} onClick={() => void changeConsistency('strict')} disabled={busy} title="商品像素来自原图">严格一致</button>
        <button className={project.consistencyMode === 'ai-creative' ? 'active' : ''} onClick={() => void changeConsistency('ai-creative')} disabled={busy || !(capabilities?.imageAi ?? false)} title={capabilities?.imageAi ? 'AI 构图，产物标记为 AI 创意图' : '需先配置图像生成模型'}>AI 自主</button>
      </div>
    </div>
    {open && <div className="creative-body">
      <div className="creative-controls">
        <label className="creative-request">一句话需求<input value={request} maxLength={200} onChange={event => setRequest(event.target.value)} placeholder="例如：突出礼盒感，背景更暖，画面更高级"/></label>
        <div className="creative-actions">
          {capabilities?.textAi && <label className="creative-text-ai"><input type="checkbox" checked={useTextAi} onChange={event => setUseTextAi(event.target.checked)}/> 文字 AI 润色</label>}
          <button className="secondary" onClick={() => void generatePlan()} disabled={busy || planBusy}>{planBusy ? <><span className="spinner dark"/>生成中…</> : <><Icon name="sparkles" size={14}/>{plan ? '重新生成方案' : '生成方案'}</>}</button>
          {plan && <button className="primary" onClick={() => void applyCurrentPlan()} disabled={busy || applyBusy}>{applyBusy ? '应用中…' : '应用方案'}</button>}
        </div>
      </div>
      <div className="creative-production">
        <section className="production-block"><div className="production-head"><strong>素材分析</strong><button className="secondary" onClick={() => void analyzeSources()} disabled={busy || analysisBusy}>{analysisBusy ? '分析中…' : '分析全部来源'}</button></div>
          {duplicate && <p className="duplicate-meter">最相近图片重复度 <strong>{duplicate.score}%</strong><span>{duplicate.pair}</span></p>}
          {project.analysis && Object.keys(project.analysis).length > 0 ? <div className="analysis-grid">{Object.values(project.analysis).map(item => <article key={item.sourceImageId}><div className="analysis-swatches">{item.dominantColors.map(color => <i key={color} style={{ background: color }} title={color}/>)}</div><strong>{item.width} × {item.height}</strong><dl><div><dt>背景</dt><dd>{item.background.type} · {Math.round(item.background.ratio * 100)}%</dd></div><div><dt>主体占比</dt><dd>{Math.round(item.occupancy * 100)}%</dd></div><div><dt>亮度 / 饱和</dt><dd>{Math.round(item.brightness * 100)} / {Math.round(item.saturation * 100)}</dd></div><div><dt>对比度</dt><dd>{Math.round(item.contrast * 100)}</dd></div></dl><small>{item.note}</small></article>)}</div> : <p className="creative-empty">分析会读取全部来源图的背景、主体占比、色彩与对比度，结果仅用于排版和场景建议。</p>}
          {project.analysis && Object.keys(project.analysis).length > 0 && <p className="care-note">场景与保养建议：{Object.values(project.analysis).some(item => item.background.type === 'white' || item.background.type === 'light') ? '浅色/白底图请保留干净边缘与原始光影，避免抠图白边；' : '深色或彩色背景请注意补光与色偏，保留材质纹理；'}透明素材导出时检查边缘半透明，避免硬白边。场景与材质描述以商品事实为准，不自动编造。</p>}
        </section>
        <section className="production-block"><div className="production-head"><strong>素材数量与画幅</strong><span>预设会同时保存数量与每类比例</span></div><div className="preset-row"><button onClick={() => void applyPreset(3, 5, 1)}>3-5-1</button><button onClick={() => void applyPreset(5, 10, 1)}>5-10-1</button><span>自定义</span></div><div className="preset-custom"><label>主图<input type="number" min="0" max="10" value={project.assetPlan.main} onChange={event => void api.update(project.id, { assetPlan: { ...project.assetPlan, main: Math.max(0, Math.min(10, Number(event.target.value))) } }).then(onChange).catch(error => notify(error.message))}/></label><label>详情<input type="number" min="0" max="30" value={project.assetPlan.detail} onChange={event => void api.update(project.id, { assetPlan: { ...project.assetPlan, detail: Math.max(0, Math.min(30, Number(event.target.value))) } }).then(onChange).catch(error => notify(error.message))}/></label><label>每款 SKU<input type="number" min="0" max="5" value={project.assetPlan.skuPerSku} onChange={event => void api.update(project.id, { assetPlan: { ...project.assetPlan, skuPerSku: Math.max(0, Math.min(5, Number(event.target.value))) } }).then(onChange).catch(error => notify(error.message))}/></label></div><div className="ratio-row">{(['main', 'detail', 'sku'] as AssetKind[]).map(kind => <label key={kind}>{kind === 'main' ? '主图' : kind === 'detail' ? '详情' : 'SKU'}<select value={project.sizes?.[kind] ?? (kind === 'detail' ? '3:4' : '1:1')} onChange={event => void updateSizes(kind, event.target.value as AspectRatio)}><option value="1:1">1:1</option><option value="4:5">4:5</option><option value="3:4">3:4</option><option value="16:9">16:9</option><option value="9:16">9:16</option></select></label>)}</div></section>
      </div>
      <section className="production-block custom-storyboards"><div className="production-head"><strong>自定义分镜</strong><span>添加后生成对应素材，可逐条删除</span></div><div className="storyboard-form"><select value={storyboard.kind} onChange={event => setStoryboard(current => ({ ...current, kind: event.target.value as AssetKind }))}><option value="main">主图</option><option value="detail">详情</option><option value="sku">SKU</option></select><input value={storyboard.role} maxLength={60} onChange={event => setStoryboard(current => ({ ...current, role: event.target.value }))} placeholder="用途，如：尺寸特写"/><select value={storyboard.skuId ?? ''} onChange={event => setStoryboard(current => ({ ...current, skuId: event.target.value || undefined }))}><option value="">全部商品</option>{project.skus.map(sku => <option key={sku.id} value={sku.id}>{sku.name}</option>)}</select><select value={storyboard.templateId ?? 'clean'} onChange={event => setStoryboard(current => ({ ...current, templateId: event.target.value as CustomStoryboardInput['templateId'] }))}><option value="clean">简洁</option><option value="editorial">杂志</option><option value="poster">海报</option></select><input value={storyboard.headline ?? ''} maxLength={40} onChange={event => setStoryboard(current => ({ ...current, headline: event.target.value }))} placeholder="主标题（可选）"/><input value={storyboard.subline ?? ''} maxLength={80} onChange={event => setStoryboard(current => ({ ...current, subline: event.target.value }))} placeholder="副标题（可选）"/><button className="primary" onClick={() => void addStoryboard()} disabled={busy || storyboardBusy || !storyboard.role.trim()}>添加分镜</button></div><div className="custom-storyboard-list">{(project.customStoryboards ?? []).map(item => <article key={item.id}><span>{item.kind} · {item.role}</span><em>{item.templateId ?? 'clean'} · {item.headline || '无标题'}</em><button onClick={() => item.id && void deleteStoryboard(item.id)}>删除</button></article>)}{(project.customStoryboards ?? []).length === 0 && <p>暂无自定义分镜</p>}</div></section>
      {!plan ? <p className="creative-empty">按当前商品信息生成设计 DNA、主推款、分镜与文案草案；未确认的材质、尺寸等不会写入文案。</p> : <>
        <div className="plan-grid">
          <div className="plan-dna">
            <div className="plan-dna-title"><strong>{plan.designDna.name}</strong><span>{plan.designDna.concept}</span></div>
            <div className="plan-swatches">{plan.designDna.palette.map(color => <i key={color} style={{ background: color }} title={color}/>)}</div>
            <dl className="plan-meta">
              <div><dt>主推款</dt><dd>{heroName}</dd></div>
              <div><dt>排版密度</dt><dd>{plan.designDna.density}</dd></div>
              <div><dt>光线</dt><dd>{plan.designDna.lighting}</dd></div>
              <div><dt>场景</dt><dd>{plan.designDna.scene}</dd></div>
            </dl>
            <p className="plan-note">主推理由：{plan.heroReason}</p>
          </div>
          <div className="plan-side">
            <p className="plan-note">{plan.analysisNote}</p>
            <div className="plan-capabilities">
              <span className={capabilities?.textAi ? 'on' : ''}>文字 AI {capabilities?.textAi ? '已配置' : '未配置'}</span>
              <span className={capabilities?.visionAi ? 'on' : ''}>视觉分析 {capabilities?.visionAi ? '已配置' : '未配置'}</span>
              <span className={capabilities?.imageAi ? 'on' : ''}>图像模型 {capabilities?.imageAi ? '已配置' : '未配置'}</span>
            </div>
            {plan.warnings.length > 0 && <ul className="plan-warnings">{plan.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>}
            {plan.omissions.length > 0 && <div className="plan-omissions"><span>未确认信息</span>{plan.omissions.map(item => <em key={item.field} title={item.reason}>{item.field}</em>)}</div>}
            {applied && <p className="plan-applied">已应用{plan.appliedAt ? ' · ' + new Date(plan.appliedAt).toLocaleString('zh-CN') : ''}；锁定素材保持原样。</p>}
          </div>
        </div>
        <details className="plan-storyboard">
          <summary>分镜 {plan.storyboard.length} 条 · 文案 {plan.copy.titles.length} 条标题</summary>
          <ul>{plan.storyboard.slice(0, 24).map(item => <li key={item.assetId}><span>{item.role}</span><em>{item.templateId} · {item.headline}</em><small>{item.purpose}</small></li>)}</ul>
        </details>
      </>}
    </div>}
  </section>
}
