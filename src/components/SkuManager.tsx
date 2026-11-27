import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import type { AssetPlan, Project, Sku, SkuInput } from '../types'
import { Icon } from './Icon'
import { MaskEditor } from './MaskEditor'

function toInput(sku: Sku): SkuInput {
  return {
    id: sku.id, name: sku.name, sourceImageIds: [...sku.sourceImageIds], coverImageId: sku.coverImageId,
    facts: { ...sku.facts }, unconfirmedFields: [...sku.unconfirmedFields],
    ...(sku.price !== undefined ? { price: sku.price } : {}),
    ...(sku.stock !== undefined ? { stock: sku.stock } : {}),
    ...(sku.code !== undefined ? { code: sku.code } : {}),
  }
}

export function SkuManager({ project, busy, onChange, onDirtyChange, notify }: {
  project: Project; busy: boolean; onChange: (project: Project) => void
  onDirtyChange: (dirty: boolean) => void; notify: (message: string) => void
}) {
  const [skus, setSkus] = useState<SkuInput[]>(() => project.skus.map(toInput))
  const [heroSkuId, setHeroSkuId] = useState(project.heroSkuId)
  const [assetPlan, setAssetPlan] = useState<AssetPlan>({ ...project.assetPlan })
  const [open, setOpen] = useState(false)
  const [editingSkuId, setEditingSkuId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)

  useEffect(() => {
    setSkus(project.skus.map(toInput))
    setHeroSkuId(project.heroSkuId)
    setAssetPlan({ ...project.assetPlan })
    setOpen(false)
    setDirty(false)
    onDirtyChange(false)
  }, [project.id])

  const editSkus = (update: (current: SkuInput[]) => SkuInput[]) => {
    setSkus(current => update(current))
    setDirty(true)
    onDirtyChange(true)
  }
  const updateSku = (id: string, update: (sku: SkuInput) => SkuInput) => editSkus(current => current.map(sku => sku.id === id ? update(sku) : sku))
  const updateFact = (id: string, key: keyof SkuInput['facts'], value: string) => updateSku(id, sku => ({ ...sku, facts: { ...sku.facts, [key]: value } }))
  const updatePlan = (key: keyof AssetPlan, value: number, max: number) => {
    setAssetPlan(current => ({ ...current, [key]: Math.max(0, Math.min(max, value)) }))
    setDirty(true)
    onDirtyChange(true)
  }
  const selectHero = (id: string) => { setHeroSkuId(id); setDirty(true); onDirtyChange(true) }

  const moveImage = (targetId: string, imageId: string) => {
    editSkus(current => {
      const target = current.find(sku => sku.id === targetId)
      const owner = current.find(sku => sku.sourceImageIds.includes(imageId))
      if (!target || target.sourceImageIds.includes(imageId) || !owner) return current
      if (owner.sourceImageIds.length === 1) {
        notify('每个 SKU 至少保留一张来源图；如需换组，请先拆分其他图片')
        return current
      }
      return current.map(sku => {
        if (sku.id === owner.id) {
          const sourceImageIds = sku.sourceImageIds.filter(id => id !== imageId)
          return { ...sku, sourceImageIds, coverImageId: sku.coverImageId === imageId ? sourceImageIds[0] : sku.coverImageId }
        }
        if (sku.id === targetId) return { ...sku, sourceImageIds: [...sku.sourceImageIds, imageId] }
        return sku
      })
    })
  }

  const splitSku = (id: string) => {
    editSkus(current => {
      const index = current.findIndex(sku => sku.id === id)
      const source = current[index]
      if (!source || source.sourceImageIds.length < 2) return current
      const imageId = source.sourceImageIds[source.sourceImageIds.length - 1]
      const remaining = source.sourceImageIds.filter(item => item !== imageId)
      const next: SkuInput[] = current.map(sku => sku.id === id ? {
        ...sku, sourceImageIds: remaining, coverImageId: sku.coverImageId === imageId ? remaining[0] : sku.coverImageId,
      } : sku)
      next.splice(index + 1, 0, {
        id: 'sku-' + crypto.randomUUID(), name: '新 SKU ' + (current.length + 1), sourceImageIds: [imageId], coverImageId: imageId,
        facts: { color: '', material: '', size: '', notes: '' }, unconfirmedFields: ['材质', '尺寸', '价格', '库存'],
      })
      return next
    })
  }

  const mergeSku = (id: string) => {
    if (skus.length <= 1) return
    const index = skus.findIndex(sku => sku.id === id)
    const removed = skus[index]
    const recipient = skus[index > 0 ? index - 1 : index + 1]
    if (!removed || !recipient) return
    editSkus(current => current.filter(sku => sku.id !== id).map(sku => sku.id === recipient.id ? {
      ...sku, sourceImageIds: [...new Set([...sku.sourceImageIds, ...removed.sourceImageIds])],
    } : sku))
    if (heroSkuId === id) selectHero(recipient.id)
  }

  const moveSku = (id: string, direction: -1 | 1) => editSkus(current => {
    const index = current.findIndex(sku => sku.id === id)
    const target = index + direction
    if (index < 0 || target < 0 || target >= current.length) return current
    const next = [...current]
    ;[next[index], next[target]] = [next[target], next[index]]
    return next
  })

  const save = async () => {
    if (saving || busy) return
    setSaving(true)
    try {
      const updated = await api.update(project.id, { skus, heroSkuId, assetPlan })
      onChange(updated)
      setSkus(updated.skus.map(toInput))
      setHeroSkuId(updated.heroSkuId)
      setAssetPlan({ ...updated.assetPlan })
      setDirty(false)
      onDirtyChange(false)
      notify('SKU 分组、主推款和素材数量已保存')
    } catch (error) {
      notify(error instanceof Error ? error.message : 'SKU 设置保存失败')
    } finally { setSaving(false) }
  }

  const editingSku = editingSkuId ? project.skus.find(sku => sku.id === editingSkuId) : undefined
  const totalAssets = assetPlan.main + assetPlan.detail + assetPlan.skuPerSku * skus.length
  const heroName = skus.find(sku => sku.id === heroSkuId)?.name ?? '未设置'

  return <><section className="sku-manager">
    <div className="sku-manager-heading">
      <Icon name="layers" size={16}/>
      <strong>SKU 与生成范围</strong>
      <span className="sku-manager-summary">{skus.length} 个 SKU · 主推 {heroName} · 合计 {totalAssets} 张</span>
      {dirty && <span className="sku-manager-dirty">未保存</span>}
      <button className="icon-button sku-manager-toggle" onClick={() => setOpen(value => !value)} aria-expanded={open} aria-label={open ? '收起 SKU 设置' : '展开 SKU 设置'}><Icon name="chevron" size={15} className={open ? 'rotated' : ''}/></button>
    </div>
    {open && <div className="sku-manager-body">
      <p className="sku-note">每张原图只属于一款；主图和详情参考主推款，SKU 图参考本款封面。改完先保存，再开始生成。</p>
      <fieldset disabled={busy || saving}>
        <div className="sku-list">{skus.map((sku, skuIndex) => <article className={'sku-card ' + (sku.id === heroSkuId ? 'hero-sku' : '')} key={sku.id}>
          <div className="sku-card-head">
            <label className="sku-hero-select"><input type="radio" name="hero-sku" checked={sku.id === heroSkuId} onChange={() => selectHero(sku.id)}/><span>主推</span></label>
            <input className="sku-name-input" value={sku.name} maxLength={60} onChange={event => updateSku(sku.id, current => ({ ...current, name: event.target.value }))} aria-label={'SKU ' + (skuIndex + 1) + ' 名称'}/>
            <div className="sku-row-actions"><button type="button" disabled={skuIndex === 0} onClick={() => moveSku(sku.id, -1)}>上移</button><button type="button" disabled={skuIndex === skus.length - 1} onClick={() => moveSku(sku.id, 1)}>下移</button><button type="button" disabled={sku.sourceImageIds.length < 2} onClick={() => splitSku(sku.id)}>拆分</button><button type="button" className="danger-text" disabled={skus.length <= 1} onClick={() => mergeSku(sku.id)}>合并</button></div>
          </div>
          {(() => {
            const maskSku = project.skus.find(item => item.id === sku.id)
            const status = maskSku?.maskStatus ?? 'pending'
            const label = status === 'confirmed' ? '商品层已确认' : status === 'needs-review' ? '蒙版待确认' : '未创建蒙版'
            return <div className="sku-mask-row">
              <span className={'sku-mask-chip ' + status}>{label}</span>
              {maskSku?.productLayerPath && <img className="sku-mask-thumb" src={maskSku.productLayerPath + '?v=' + encodeURIComponent(maskSku.productLayerHash ?? '')} alt="商品层"/>}
              <span className="sku-mask-hint">确认后商品像素不再被 AI 修改</span>
              <button type="button" className="sku-mask-edit" onClick={() => setEditingSkuId(sku.id)} disabled={busy}>编辑蒙版</button>
            </div>
          })()}
          <div className="sku-source-grid">{project.sourceImages.map((image, imageIndex) => {
            const assigned = sku.sourceImageIds.includes(image.id)
            return <div className={'sku-source-item ' + (assigned ? 'assigned' : '')} key={image.id}>
              <img src={image.url} alt={image.name}/><span className="sku-image-index">图 {imageIndex + 1}</span>
              <label className="sku-pick" title={'把图 ' + (imageIndex + 1) + ' 分配给本款'}><input type="checkbox" checked={assigned} onChange={() => moveImage(sku.id, image.id)} aria-label={'图 ' + (imageIndex + 1) + ' 分配给本款'}/></label>
              {assigned && (sku.coverImageId === image.id ? <span className="sku-cover-badge">封面</span> : <button type="button" className="sku-cover-btn" onClick={() => updateSku(sku.id, current => ({ ...current, coverImageId: image.id }))}>设为封面</button>)}
            </div>
          })}</div>
          <div className="sku-facts-grid">
            <label>颜色<input value={sku.facts.color} onChange={event => updateFact(sku.id, 'color', event.target.value)} placeholder="只填已确认信息"/></label>
            <label>材质<input value={sku.facts.material} onChange={event => updateFact(sku.id, 'material', event.target.value)} placeholder="不确定请留空"/></label>
            <label>尺寸<input value={sku.facts.size} onChange={event => updateFact(sku.id, 'size', event.target.value)} placeholder="不确定请留空"/></label>
            <label>价格<input value={sku.price ?? ''} onChange={event => updateSku(sku.id, current => ({ ...current, price: event.target.value }))} placeholder="选填"/></label>
            <label>库存<input value={sku.stock ?? ''} onChange={event => updateSku(sku.id, current => ({ ...current, stock: event.target.value }))} placeholder="选填"/></label>
            <label>SKU 编码<input value={sku.code ?? ''} onChange={event => updateSku(sku.id, current => ({ ...current, code: event.target.value }))} placeholder="选填"/></label>
            <label className="sku-notes">补充事实<textarea value={sku.facts.notes} onChange={event => updateFact(sku.id, 'notes', event.target.value)} placeholder="只记录已核实的商品事实，不写宣传承诺"/></label>
          </div>
          <div className="sku-unconfirmed"><span>仍需人工确认</span>{['材质', '尺寸', '价格', '库存'].map(field => <label key={field}><input type="checkbox" checked={sku.unconfirmedFields.includes(field)} onChange={() => updateSku(sku.id, current => ({ ...current, unconfirmedFields: current.unconfirmedFields.includes(field) ? current.unconfirmedFields.filter(item => item !== field) : [...current.unconfirmedFields, field] }))}/>{field}</label>)}</div>
        </article>)}</div>
        <div className="sku-plan-row"><span>素材数量</span><label>主图<input type="number" min="0" max="10" value={assetPlan.main} onChange={event => updatePlan('main', Number(event.target.value), 10)}/></label><label>详情屏<input type="number" min="0" max="30" value={assetPlan.detail} onChange={event => updatePlan('detail', Number(event.target.value), 30)}/></label><label>每款 SKU 图<input type="number" min="0" max="5" value={assetPlan.skuPerSku} onChange={event => updatePlan('skuPerSku', Number(event.target.value), 5)}/></label><em>合计 {totalAssets} 张</em></div>
      </fieldset>
      <div className="sku-manager-footer"><span>不会自动合成多款合影，也不会自动重试失败素材。</span><button className="primary" disabled={busy || saving || !skus.length} onClick={() => void save()}>{saving ? <><span className="spinner"/>正在保存…</> : '保存 SKU 与素材设置'}</button></div>
    </div>}
  </section>
  {editingSku && <MaskEditor project={project} sku={editingSku} onSaved={onChange} onClose={() => setEditingSkuId(null)} notify={notify}/>}
  </>
}
