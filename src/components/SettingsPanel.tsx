import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import type { AppSettings, Health, MagpieProbe } from '../types'
import { Icon } from './Icon'

const MAGPIE_DEFAULT = 'http://127.0.0.1:3425/v1'
const MAGPIE_KEY = 'magpie-listing-studio'
// Verified against the exact copy request shape (vision + JSON output) on this machine.
const VERIFIED_TEXT_MODELS = new Set(['volcengine/deepseek-v4-1-flash-261017', 'tokenrhythm/deepseek-v4.1-flash-1017', 'tokenrhythm/hy4'])
const PREFERRED_TEXT_MODELS = [
  'volcengine/deepseek-v4-1-flash-261017',
  'tokenrhythm/deepseek-v4.1-flash-1017',
  'tokenrhythm/hy4',
  'our-free-model/nvidia/nemotron-3.5-super-vl:free',
  'our-free-model/inclusionai/ling-3.2-flash:free',
]

export function SettingsPanel({ health, onSaved, onClose, notify }: {
  health: Health | null; onSaved: (health: Health) => void; onClose: () => void; notify: (message: string) => void
}) {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [saving, setSaving] = useState(false)
  const [showKeys, setShowKeys] = useState(false)
  const [magpieUrl, setMagpieUrl] = useState(MAGPIE_DEFAULT)
  const [magpie, setMagpie] = useState<MagpieProbe | null>(null)
  const [probing, setProbing] = useState(false)
  const [textModelChoice, setTextModelChoice] = useState('')
  const [imageModelChoice, setImageModelChoice] = useState('')

  useEffect(() => {
    api.getSettings().then(setSettings).catch(() => notify('加载设置失败'))
  }, [])

  const save = async () => {
    if (!settings || saving) return
    setSaving(true)
    try {
      await api.saveSettings(settings)
      const fresh = await api.health()
      onSaved(fresh)
      notify('设置已保存' + (fresh.aiConfigured ? '，AI 生成已连接' : ''))
      onClose()
    } catch (error) {
      notify(error instanceof Error ? error.message : '保存失败')
    } finally { setSaving(false) }
  }

  const probe = async () => {
    if (probing) return
    setProbing(true)
    try {
      const result = await api.probeMagpie(magpieUrl.trim() || MAGPIE_DEFAULT)
      setMagpie(result)
      if (result.online) {
        const preferred = PREFERRED_TEXT_MODELS.find(model => result.chatModels.includes(model))
        setTextModelChoice(preferred ?? result.chatModels[0] ?? '')
        setImageModelChoice(result.imageModels[0] ?? '')
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : '检测网关失败')
    } finally { setProbing(false) }
  }

  const connectMagpie = async () => {
    if (!settings || !magpie?.online || saving) return
    const next: AppSettings = {
      ...settings,
      imageApiBaseUrl: magpie.baseUrl,
      textApiBaseUrl: magpie.baseUrl,
      imageApiKey: MAGPIE_KEY,
      textApiKey: MAGPIE_KEY,
      imageModel: imageModelChoice,
      textModel: textModelChoice,
      generationMode: 'auto',
    }
    setSettings(next)
    setSaving(true)
    try {
      await api.saveSettings(next)
      const fresh = await api.health()
      onSaved(fresh)
      notify(imageModelChoice
        ? '已接入 magpie：图片与文案都走网关'
        : '已接入 magpie：文案走网关，图片继续使用离线合成')
      onClose()
    } catch (error) {
      notify(error instanceof Error ? error.message : '接入失败')
    } finally { setSaving(false) }
  }

  if (!settings) return <div className="modal-backdrop"><div className="settings-panel"><span className="spinner" style={{ margin: '40px auto', display: 'block' }}/></div></div>

  const set = (key: keyof AppSettings, value: string) => setSettings(s => s ? { ...s, [key]: value } : s)
  const statusTitle = health?.aiConfigured ? 'AI 图片生成已连接'
    : health?.textConfigured ? 'AI 文案已连接（图片离线合成）' : '离线合成模式'
  const statusDetail = health?.aiConfigured ? '已配置图像生成服务，可生成高质量素材'
    : health?.textConfigured ? '文案由 AI 看图生成，视觉素材仍由本机排版合成'
      : '当前使用本地排版合成，无需密钥'

  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
    <section className="settings-panel">
      <div className="settings-header">
        <div><h2><Icon name="settings" size={20}/> 生成服务设置</h2><p>配置 AI 图像与文案生成服务，密钥仅保存在本机</p></div>
        <button className="icon-button" onClick={onClose}><Icon name="close"/></button>
      </div>

      <div className="settings-status">
        <span className={'service-dot ' + (health?.aiConfigured || health?.textConfigured ? 'online' : '')}/>
        <div><strong>{statusTitle}</strong><p>{statusDetail}</p></div>
      </div>

      <div className="settings-section magpie-section">
        <h3>接入 magpie 网关 <span>本机 127.0.0.1:3425</span></h3>
        <p className="magpie-intro">复用你已在 magpie 配置好的订阅与模型，无需单独购买 API Key。</p>
        <div className="magpie-row">
          <input value={magpieUrl} onChange={e => setMagpieUrl(e.target.value)} placeholder={MAGPIE_DEFAULT}/>
          <button className="secondary" onClick={probe} disabled={probing}>{probing ? '检测中…' : '检测网关'}</button>
        </div>
        {magpie && (magpie.online ? <div className="magpie-result">
          <div className="magpie-ok">已连接 magpie {magpie.version} · {magpie.chatModels.length} 个对话模型 · {magpie.imageModels.length} 个图像模型</div>
          <label>文案模型（看图写文案）
            <select value={textModelChoice} onChange={e => setTextModelChoice(e.target.value)}>
              <option value="">不启用（使用本地模板）</option>
              {magpie.chatModels.map(model => <option key={model} value={model}>{model}{VERIFIED_TEXT_MODELS.has(model) ? ' ✓ 已验证可写文案' : ''}</option>)}
            </select>
          </label>
          {textModelChoice.startsWith('our-free-model/') && <p className="magpie-warn">免费模型容易遇到额度限制或网关错误（429 / 502），失败时文案会自动回退本地模板。建议改选 tokenrhythm 订阅模型，速度与稳定性都更好。</p>}
           <label>图像模型（AI 出图）
            <select value={imageModelChoice} onChange={e => setImageModelChoice(e.target.value)}>
              <option value="">不启用（图片继续离线合成）</option>
              {magpie.imageModels.map(model => <option key={model} value={model}>{model}</option>)}
            </select>
          </label>
          {magpie.imageModels.length === 0 && <p className="magpie-warn">当前网关没有启用图像模型，图片会继续使用离线合成。若想 AI 出图，请在 magpie 里添加带图像模型的供应商（如火山方舟或 OpenAI 兼容的 /v1 地址），再回来重新检测。</p>}
          <p className="magpie-hint">模型速度取决于你在 magpie 里配置的供应商。文案生成失败时会自动回退到本地模板，不影响图片生成。</p>
          <button className="primary magpie-connect" onClick={connectMagpie} disabled={saving}>
            <Icon name="check" size={17}/> 一键接入 magpie
          </button>
        </div> : <div className="magpie-fail">未检测到 magpie 网关：{magpie.error ?? '连接失败'}。请确认 magpie 已启动，且地址与端口和上方填写一致。</div>)}
      </div>

      <div className="settings-section">
        <h3>图像生成 <span>OpenAI 兼容的 Images API</span></h3>
        <div className="settings-grid">
          <label>API 地址<input value={settings.imageApiBaseUrl} onChange={e => set('imageApiBaseUrl', e.target.value)} placeholder="https://api.openai.com/v1"/></label>
          <label>模型<input value={settings.imageModel} onChange={e => set('imageModel', e.target.value)} placeholder="doubao-seedream-4-0 或 gpt-image-1"/></label>
          <label className="full">API Key
            <div className="key-input-wrap">
              <input type={showKeys ? 'text' : 'password'} value={settings.imageApiKey} onChange={e => set('imageApiKey', e.target.value)} placeholder="sk-..."/>
              <button type="button" onClick={() => setShowKeys(v => !v)}>{showKeys ? '隐藏' : '显示'}</button>
            </div>
          </label>
        </div>
      </div>

      <div className="settings-section">
        <h3>文案生成 <span>可选，不填则使用本地模板</span></h3>
        <div className="settings-grid">
          <label>API 地址<input value={settings.textApiBaseUrl} onChange={e => set('textApiBaseUrl', e.target.value)} placeholder="https://api.openai.com/v1"/></label>
          <label>模型<input value={settings.textModel} onChange={e => set('textModel', e.target.value)} placeholder="gpt-4o / qwen-vl-max"/></label>
          <label className="full">API Key
            <div className="key-input-wrap">
              <input type={showKeys ? 'text' : 'password'} value={settings.textApiKey} onChange={e => set('textApiKey', e.target.value)} placeholder="sk-..."/>
            </div>
          </label>
        </div>
      </div>

      <div className="settings-section">
        <h3>视觉审稿 <span>可选，不填则只做本地结构检查</span></h3>
        <div className="settings-grid">
          <label className="full">视觉模型<input value={settings.visionModel} onChange={e => set('visionModel', e.target.value)} placeholder="gpt-4o / qwen-vl-max"/></label>
        </div>
        <p className="settings-hint">复用上方 API 地址与 Key。审稿会把成品图与商品原图一起发给视觉模型，只判断一致性、完整性与文字安全区，不会编造商品事实。</p>
      </div>

      <div className="settings-section">
        <h3>默认生成方式</h3>
        <select value={settings.generationMode} onChange={e => set('generationMode', e.target.value as AppSettings['generationMode'])}>
          <option value="auto">智能选择（有图像模型用 AI，否则离线）</option>
          <option value="offline">离线排版合成（始终本地生成）</option>
          <option value="ai">AI 图像生成（始终用 AI）</option>
        </select>
      </div>

      <div className="settings-actions">
        <button className="secondary" onClick={onClose}>取消</button>
        <button className="primary" onClick={save} disabled={saving}>{saving ? <><span className="spinner"/>保存中…</> : <><Icon name="check" size={17}/> 保存设置</>}</button>
      </div>
    </section>
  </div>
}
