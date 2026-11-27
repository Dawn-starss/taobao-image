import type { Asset } from '../types'
import { Icon } from './Icon'

export function AssetCard({ asset, onPreview, onRegenerate }: { asset: Asset; onPreview: () => void; onRegenerate: () => void }) {
  const busy = asset.status === 'generating' || asset.status === 'pending'
  return <article className={'asset-card ' + asset.status + (asset.locked ? ' locked' : '')}>
    <button className="asset-image" onClick={onPreview} disabled={asset.status !== 'completed'}>
      {asset.status === 'completed' ? <img src={asset.url + '?v=' + encodeURIComponent(asset.id + asset.status)} alt={asset.name} loading="lazy"/> : <div className="asset-placeholder">{busy ? <><span className="spinner dark"/><span>{asset.status === 'pending' ? '等待生成' : 'AI 正在绘制'}</span></> : <><Icon name="image" size={28}/><span>生成失败</span></>}</div>}
      <span className="asset-size">{asset.width} × {asset.height}</span>
      {asset.locked && <span className="asset-lock"><Icon name="lock" size={11}/> 已锁定</span>}
      {asset.status === 'completed' && <span className="preview-action"><Icon name="external" size={16}/> 预览</span>}
    </button>
    <div className="asset-meta"><div><h3>{asset.name}</h3><p>{asset.provider || '等待处理'}</p></div><span className={'asset-state ' + asset.status}>{asset.status === 'completed' ? <Icon name="check" size={14}/> : asset.status === 'failed' ? '失败' : '处理中'}</span></div>
    {asset.error && <p className="asset-error" title={asset.error}>{asset.error}</p>}
    <div className="asset-actions"><button onClick={onRegenerate} disabled={busy || asset.locked} title={asset.locked ? '解锁后才能重新生成' : undefined}><Icon name={asset.locked ? 'lock' : 'refresh'} size={15}/> {asset.locked ? '已锁定' : '重新生成'}</button>{asset.status === 'completed' && <a href={asset.url} download={`${asset.name}.jpg`}><Icon name="download" size={15}/> 下载</a>}</div>
  </article>
}
