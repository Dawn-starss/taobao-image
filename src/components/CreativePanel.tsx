import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import type { AutomationMode, ConsistencyMode, PlanCapabilities, Project } from '../types'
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
  const applied = Boolean(plan?.appliedAt)
  const stale = Boolean(plan && (plan.automationMode !== project.automationMode || plan.consistencyMode !== project.consistencyMode))

  useEffect(() => {
    let alive = true
    api.creativeCapabilities(project.id).then(value => { if (alive) setCapabilities(value) }).catch(() => undefined)
    return () => { alive = false }
  }, [project.id])
  useEffect(() => { setRequest(project.brief.request ?? '') }, [project.brief.request])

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
