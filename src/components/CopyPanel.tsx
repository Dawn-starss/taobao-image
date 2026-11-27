import { useEffect, useState } from 'react'
import type { ListingCopy } from '../types' // copy field lock only blocks AI overwrite
import { Icon } from './Icon'

export function CopyPanel({ copy, busy, locked, onSave, onRegenerate, onToggleLock, notify }: {
  copy: ListingCopy | null; busy: boolean; locked: boolean; onSave: (copy: ListingCopy) => void; onRegenerate: () => void; onToggleLock: () => void; notify: (message: string) => void
}) {
  const [draft, setDraft] = useState<ListingCopy | null>(copy)
  const [tab, setTab] = useState<'title'|'points'|'detail'>('title')
  useEffect(() => setDraft(copy), [copy])
  if (!draft) return <aside className="copy-panel empty-copy"><div className="panel-title"><h2>上架文案</h2><Icon name="copy"/></div><div className="copy-empty"><span className={busy ? 'spinner dark' : ''}>{!busy && <Icon name="copy" size={28}/>}</span><h3>{busy ? '正在构思商品文案' : '文案将在这里生成'}</h3><p>包含商品标题、核心卖点、详情描述与搜索关键词</p></div></aside>
  const update = (next: ListingCopy) => { setDraft(next); onSave(next) }
  const copyText = (text: string) => { void navigator.clipboard.writeText(text).then(() => notify('已复制到剪贴板')) }
  return <aside className="copy-panel">
    <div className="panel-title"><div><h2>上架文案</h2><span className="ai-label">可编辑</span></div><div className="copy-lock-actions"><button className={'icon-button copy-lock' + (locked ? ' active' : '')} onClick={onToggleLock} title={locked ? '文案已锁定，AI 不会覆盖；点击解锁' : '锁定文案，避免被方案或 AI 覆盖'}><Icon name="lock" size={15}/></button><button className="icon-button" onClick={onRegenerate} disabled={busy || locked} title={locked ? '文案字段已锁定，请先解锁' : '重新生成文案'}><Icon name="refresh" size={17}/></button></div></div>
    {locked && <div className="copy-locked-note"><Icon name="lock" size={12}/> 文案已锁定：生成方案/AI 不会覆盖，仍可手动编辑</div>}
    <div className="copy-tabs"><button className={tab === 'title' ? 'active' : ''} onClick={() => setTab('title')}>标题</button><button className={tab === 'points' ? 'active' : ''} onClick={() => setTab('points')}>卖点</button><button className={tab === 'detail' ? 'active' : ''} onClick={() => setTab('detail')}>详情</button></div>
    <div className="copy-content">
      {tab === 'title' && <>
        <div className="field-heading"><label>选用标题</label><button onClick={() => copyText(draft.selectedTitle)}><Icon name="copy" size={14}/> 复制</button></div>
        <textarea className="title-input" value={draft.selectedTitle} maxLength={60} onChange={e => setDraft({ ...draft, selectedTitle: e.target.value })} onBlur={() => onSave(draft)}/>
        <div className="char-count">{draft.selectedTitle.length}/60 字符</div>
        <div className="alternative-title"><label>备选标题</label>{draft.titles.filter(title => title !== draft.selectedTitle).slice(0, 3).map((title, index) => <button key={index} onClick={() => update({ ...draft, selectedTitle: title })}><span>{title}</span><Icon name="arrow" size={14}/></button>)}</div>
        <div className="keyword-block"><div className="field-heading"><label>搜索关键词</label><button onClick={() => copyText(draft.keywords.join(' '))}><Icon name="copy" size={14}/> 复制</button></div><div className="keywords">{draft.keywords.map((keyword, index) => <span key={index}>{keyword}</span>)}</div></div>
        <div className="sku-block"><label>SKU 建议</label>{draft.skuSuggestions.map((sku, index) => <div key={index}><span>{sku}</span></div>)}</div>
      </>}
      {tab === 'points' && <div className="points-editor">{draft.sellingPoints.map((point, index) => <section key={index}><span className="point-number">0{index + 1}</span><input value={point.title} onChange={e => { const points = [...draft.sellingPoints]; points[index] = { ...point, title: e.target.value }; setDraft({ ...draft, sellingPoints: points }) }} onBlur={() => onSave(draft)}/><textarea value={point.description} onChange={e => { const points = [...draft.sellingPoints]; points[index] = { ...point, description: e.target.value }; setDraft({ ...draft, sellingPoints: points }) }} onBlur={() => onSave(draft)}/></section>)}</div>}
      {tab === 'detail' && <div className="detail-editor">{draft.detailSections.map((section, index) => <section key={index}><input value={section.heading} onChange={e => { const sections = [...draft.detailSections]; sections[index] = { ...section, heading: e.target.value }; setDraft({ ...draft, detailSections: sections }) }} onBlur={() => onSave(draft)}/><textarea value={section.body} onChange={e => { const sections = [...draft.detailSections]; sections[index] = { ...section, body: e.target.value }; setDraft({ ...draft, detailSections: sections }) }} onBlur={() => onSave(draft)}/></section>)}<button className="secondary full-width" onClick={() => copyText(draft.detailSections.map(section => `${section.heading}\n${section.body}`).join('\n\n'))}><Icon name="copy" size={15}/> 复制全部详情文案</button></div>}
    </div>
    <div className="copy-tip"><Icon name="sparkles" size={14}/><span>上架前请核对材质、尺寸与功效等商品事实</span></div>
  </aside>
}
