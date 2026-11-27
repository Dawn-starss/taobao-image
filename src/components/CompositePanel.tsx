import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import type { Composite, CompositeLayout, LayoutTemplateId, Project } from '../types'
import { Icon } from './Icon'

const layoutLabels: Record<CompositeLayout, string> = { row: '横排', stack: '竖排', overlap: '叠放' }
const sizeOptions = [
  { value: '1000x1000', label: '方形 1000 × 1000' },
  { value: '1200x900', label: '横版 1200 × 900' },
  { value: '900x1200', label: '竖版 900 × 1200' },
]

export function CompositePanel({ project, busy, onChange, notify }: {
  project: Project; busy: boolean; onChange: (project: Project) => void; notify: (message: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [layout, setLayout] = useState<CompositeLayout>('row')
  const [size, setSize] = useState('1000x1000')
  const [templateId, setTemplateId] = useState<LayoutTemplateId>('clean')
  const [headline, setHeadline] = useState('')
  const [subline, setSubline] = useState('')
  const [editId, setEditId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)

  const confirmed = project.skus.filter(sku => sku.maskStatus === 'confirmed' && sku.productLayerPath)
  const canPick = confirmed.length >= 2
  const canSubmit = selected.length >= 2 && !busy && !saving
  const [width, height] = size.split('x').map(Number)
  const editing = project.composites.find(item => item.id === editId) ?? null

  useEffect(() => { setEditId(null) }, [project.id])

  const toggleSku = (skuId: string) => {
    setSelected(current => current.includes(skuId) ? current.filter(id => id !== skuId) : [...current, skuId])
  }
  const resetForm = () => {
    setEditId(null); setSelected([]); setLayout('row'); setSize('1000x1000'); setTemplateId('clean')
    setHeadline(''); setSubline('')
  }
  const startEdit = (composite: Composite) => {
    setEditId(composite.id)
    setSelected(composite.skuIds)
    setLayout(composite.layout)
    setSize(composite.width + 'x' + composite.height)
    setTemplateId(composite.templateId)
    setHeadline(composite.headline)
    setSubline(composite.subline)
    setOpen(true)
  }
  const submit = async () => {
    if (busy || saving) return
    if (selected.length < 2) { notify('合体至少需要选择 2 个已确认商品层的 SKU'); return }
    setSaving(true)
    try {
      const payload = {
        skuIds: selected,
        layout,
        width,
        height,
        templateId,
        headline: headline.trim(),
        subline: subline.trim(),
      }
      const updated = editId
        ? await api.updateComposite(project.id, editId, payload)
        : await api.createComposite(project.id, payload)
      onChange(updated)
      notify(editId ? '合体图已更新：仅使用已确认商品层，未替换任何上架素材' : '合体图已生成：只进入公共素材库，未替换主图、详情或 SKU 图')
      resetForm()
    } catch (error) { notify(error instanceof Error ? error.message : '合体图生成失败') }
    finally { setSaving(false) }
  }
  const recombine = async (composite: Composite) => {
    if (busy || saving) return
    setSaving(true)
    try {
      onChange(await api.updateComposite(project.id, composite.id, { skuIds: composite.skuIds }))
      notify('已按当前商品层重新合成合体图')
    } catch (error) { notify(error instanceof Error ? error.message : '重新合成失败') }
    finally { setSaving(false) }
  }
  const remove = async (composite: Composite) => {
    if (busy || deleting) return
    if (!window.confirm('删除合体图「' + composite.name + '」？此操作不会影响上架素材。')) return
    setDeleting(composite.id)
    try {
      await api.removeComposite(project.id, composite.id)
      onChange(await api.project(project.id))
      if (editId === composite.id) resetForm()
      notify('已删除合体图；上架素材未受影响')
    } catch (error) { notify(error instanceof Error ? error.message : '删除合体图失败') }
    finally { setDeleting(null) }
  }

  return <section className={'composite-panel' + (open ? ' open' : '')}>
    <div className="composite-head">
      <button className="composite-toggle" onClick={() => setOpen(value => !value)} aria-label="展开或收起合体图">
        <Icon name="layers" size={14}/>
        <strong>多款合体图</strong>
        <span>{project.composites.length ? project.composites.length + ' 张 · 公共素材库' : '可选 · 不自动生成'}</span>
        <em className="composite-library">公共素材库</em>
        <Icon name="chevron" size={14} className={open ? 'rotated' : ''}/>
      </button>
      <p>只有你手动选择 2 个以上已确认商品层后才会拼接；绝不替换主图、详情与 SKU 图。</p>
    </div>
    {open && <div className="composite-body">
      <div className="composite-note"><Icon name="lock" size={12}/> 合体只使用已确认的不可变商品层，不会复用原图，也不会把不同 SKU 的商品身份混在一起。</div>
      {!canPick && <p className="composite-empty">至少需要 2 个已确认商品层的 SKU 才能合体；请先在 SKU 设置里完成蒙版确认。</p>}
      <div className="composite-picker">{project.skus.map(sku => {
        const ready = sku.maskStatus === 'confirmed' && Boolean(sku.productLayerPath)
        return <button key={sku.id} className={selected.includes(sku.id) ? 'active' : ''} onClick={() => toggleSku(sku.id)} disabled={!ready || busy} title={ready ? '点击选择或取消' : '尚未确认商品层，不能合体'}>
          <strong>{sku.name}</strong><em>{ready ? (selected.includes(sku.id) ? '已选择' : '可合体') : '未确认商品层'}</em>
        </button>
      })}</div>
      <div className="composite-controls">
        <label>排列<select value={layout} onChange={event => setLayout(event.target.value as CompositeLayout)} disabled={busy}><option value="row">横排</option><option value="stack">竖排</option><option value="overlap">叠放</option></select></label>
        <label>画布<select value={size} onChange={event => setSize(event.target.value)} disabled={busy}>{sizeOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
        <label>模板<select value={templateId} onChange={event => setTemplateId(event.target.value as LayoutTemplateId)} disabled={busy}><option value="clean">净白主图</option><option value="editorial">杂志分栏</option><option value="poster">氛围海报</option></select></label>
        <label className="composite-text">标题<input value={headline} maxLength={60} onChange={event => setHeadline(event.target.value)} placeholder="默认：多款组合展示" disabled={busy}/></label>
        <label className="composite-text">副标题<input value={subline} maxLength={80} onChange={event => setSubline(event.target.value)} placeholder="默认：已选款式名称" disabled={busy}/></label>
      </div>
      <div className="composite-actions">
        <span>已选 {selected.length} 款{editing ? ' · 正在编辑「' + editing.name + '」' : ' · 仅使用已确认商品层'}</span>
        <div>
          {editId && <button className="ghost" onClick={resetForm} disabled={saving}>取消编辑</button>}
          <button className="primary" onClick={() => void submit()} disabled={!canSubmit}>{saving ? '合成中…' : editId ? '更新合体图' : '生成合体图'}</button>
        </div>
      </div>
      <div className="composite-library-head"><strong>公共素材库</strong><em>不参与上架素材统计</em></div>
      {project.composites.length === 0 ? <p className="composite-empty">还没有合体图。选择款式后可手动生成，不会自动拼接。</p> : <div className="composite-grid">{project.composites.map(composite => <article className={'composite-card' + (composite.stale ? ' stale' : '')} key={composite.id}>
        <div className="composite-image"><img src={composite.url} alt={composite.name}/><span className="composite-badge">合体图</span>{composite.stale && <span className="composite-stale">需重新合成</span>}</div>
        <div className="composite-meta"><strong>{composite.name}</strong><span>{composite.skuIds.map(id => project.skus.find(sku => sku.id === id)?.name ?? id).join(' + ')}</span><em>{layoutLabels[composite.layout]} · {composite.width} × {composite.height}</em></div>
        {composite.warnings.length > 0 && <p className="composite-warning">{composite.warnings.join('；')}</p>}
        <div className="composite-card-actions">
          {composite.stale && <button className="ghost" onClick={() => void recombine(composite)} disabled={busy || saving}>重新合成</button>}
          <button className="ghost" onClick={() => startEdit(composite)} disabled={busy || saving}>编辑</button>
          <a className="ghost" href={composite.url} download={composite.name + '.jpg'}>下载</a>
          <button className="ghost danger" onClick={() => void remove(composite)} disabled={busy || deleting === composite.id}>{deleting === composite.id ? '删除中…' : '删除'}</button>
        </div>
      </article>)}</div>}
    </div>}
  </section>
}
