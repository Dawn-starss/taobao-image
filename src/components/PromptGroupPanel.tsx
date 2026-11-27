import { useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'
import type { Project, PromptGroup } from '../types'
import { Icon } from './Icon'

const groupOrder = ['main', 'detail', 'sku'] as const

export function PromptGroupPanel({ project, onChange, notify }: {
  project: Project
  onChange: (project: Project) => void
  notify: (message: string) => void
}) {
  const [groups, setGroups] = useState<PromptGroup[]>([])
  const [activeId, setActiveId] = useState('main')
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [open, setOpen] = useState(false)
  const promptGroupSignature = JSON.stringify(project.assets.map(asset => [asset.id, asset.name, asset.role, asset.prompt, asset.promptKind, asset.locked]))

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    api.promptGroups(project.id)
      .then(result => {
        if (cancelled) return
        setGroups(result)
        setActiveId(current => result.some(group => group.id === current) ? current : result[0]?.id ?? 'main')
      })
      .catch(error => { if (!cancelled) notify(error instanceof Error ? error.message : '提示词组加载失败') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [project.id, promptGroupSignature, notify])

  const active = useMemo(() => groups.find(group => group.id === activeId) ?? groups[0] ?? null, [groups, activeId])

  useEffect(() => {
    if (!active) { setDrafts({}); return }
    setDrafts(Object.fromEntries(active.assets.map(asset => [asset.assetId, asset.prompt])))
  }, [active])

  const save = async () => {
    if (!active || saving) return
    setSaving(true)
    try {
      const updated = await api.savePromptGroup(project.id, active.id, drafts)
      onChange(updated)
      setGroups(current => current.map(group => group.id === active.id ? { ...group, assets: group.assets.map(asset => ({ ...asset, prompt: drafts[asset.assetId] ?? asset.prompt })) } : group))
      notify(`已保存${active.name}，不会立即生成图片`)
    } catch (error) { notify(error instanceof Error ? error.message : '提示词保存失败') }
    finally { setSaving(false) }
  }

  return <section className="prompt-group-panel">
    <button className="prompt-group-toggle" onClick={() => setOpen(value => !value)} aria-expanded={open}>
      <Icon name="edit" size={15}/><strong>提示词组</strong><span>按主图 / 详情 / SKU 分组预览与保存</span><Icon name="chevron" size={14} className={open ? 'rotated' : ''}/>
    </button>
    {open && <div className="prompt-group-body">
      <div className="prompt-group-tabs">{groupOrder.map(id => {
        const group = groups.find(item => item.id === id)
        return <button key={id} className={active?.id === id ? 'active' : ''} disabled={!group || loading} onClick={() => setActiveId(id)}>{group?.name ?? id}<span>{group?.assets.length ?? 0}</span></button>
      })}</div>
      {loading ? <p className="creative-empty">正在读取提示词组…</p> : active ? <>
        <p className="prompt-group-note">保存只更新提示词，不消耗图片额度；严格一致下这些提示词只用于空背景，商品与文字仍由本地合成。</p>
        <div className="prompt-group-list">{active.assets.map(asset => <label key={asset.assetId}>
          <span><strong>{asset.name}</strong><em>{asset.role} · {asset.locked ? '素材已锁定' : asset.promptKind === 'background' ? '空背景' : asset.promptKind === 'creative' ? '创意图' : '商品提示词'}</em></span>
          <textarea rows={4} value={drafts[asset.assetId] ?? ''} disabled={asset.locked || saving} onChange={event => setDrafts(current => ({ ...current, [asset.assetId]: event.target.value }))}/>
        </label>)}</div>
        <div className="prompt-group-actions"><span>共 {active.assets.length} 条 · 锁定素材不可修改</span><button className="primary" onClick={() => void save()} disabled={saving || active.assets.every(asset => asset.locked)}>{saving ? '保存中…' : '保存本组提示词'}</button></div>
      </> : <p className="creative-empty">当前项目还没有可编辑的提示词，请先生成创意方案。</p>}
    </div>}
  </section>
}
