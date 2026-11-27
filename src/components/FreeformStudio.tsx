import { useEffect, useRef, useState } from "react"
import { api } from "../lib/api"
import type { FreeformCapabilities, FreeformResult, Health } from "../types"
import { Icon } from "./Icon"
import { SettingsPanel } from "./SettingsPanel"

type PendingRef = { file: File; preview: string; id: string }

export function FreeformStudio({ health, onBack, notify }: {
  health: Health | null
  onBack: () => void
  notify: (message: string) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [freeform, setFreeform] = useState<FreeformCapabilities | null>(null)
  const [loadError, setLoadError] = useState("")
  const [history, setHistory] = useState<FreeformResult[]>([])
  const [prompt, setPrompt] = useState("")
  const [files, setFiles] = useState<PendingRef[]>([])
  const [sizeMode, setSizeMode] = useState<"tier" | "exact">("tier")
  const [tier, setTier] = useState("1K")
  const [aspectRatio, setAspectRatio] = useState("1:1")
  const [exactWidth, setExactWidth] = useState(1024)
  const [exactHeight, setExactHeight] = useState(1024)
  const [optimizeMode, setOptimizeMode] = useState<"standard" | "fast">("standard")
  const [groupImages, setGroupImages] = useState(false)
  const [maxImages, setMaxImages] = useState(4)
  const [watermark, setWatermark] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [showRequest, setShowRequest] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [result, setResult] = useState<FreeformResult | null>(null)

  const load = () => {
    Promise.all([api.freeformCapabilities(), api.freeformHistory()])
      .then(([caps, items]) => {
        setFreeform(caps)
        setHistory(items)
        setTier(caps.capabilities.tiers[0] ?? "1K")
        setLoadError("")
      })
      .catch(reason => setLoadError(reason instanceof Error ? reason.message : "无法读取模型能力"))
  }
  useEffect(() => { load() }, [])

  const caps = freeform?.capabilities
  const ratios = freeform?.aspectRatios ?? []
  const tiers = caps?.tiers ?? []
  const maxRefs = caps?.maxReferences ?? 1
  const canGroup = Boolean(caps?.groupImages)
  const canFast = Boolean(caps?.fastPrompt)
  const configured = Boolean(freeform?.configured)
  const byteLimit = freeform?.inputLimits.maxReferenceBytes ?? 30 * 1024 * 1024

  const addFiles = (incoming: File[]) => {
    const allowed = freeform?.supportedMimes ?? []
    const valid = incoming.filter(file => allowed.includes(file.type) && file.size <= byteLimit)
    if (valid.length !== incoming.length) notify("参考图格式不受支持，或单张超过 30MB")
    const available = Math.max(0, maxRefs - files.length)
    const next = valid.slice(0, available).map(file => ({
      file, preview: URL.createObjectURL(file), id: `${file.name}-${file.lastModified}-${Math.random()}`,
    }))
    if (valid.length > available) notify(`当前模型最多支持 ${maxRefs} 张参考图`)
    setFiles(current => [...current, ...next])
  }
  const removeFile = (id: string) => setFiles(current => {
    const target = current.find(item => item.id === id)
    if (target) URL.revokeObjectURL(target.preview)
    return current.filter(item => item.id !== id)
  })

  const submit = async () => {
    if (!prompt.trim() || busy) return
    if (!configured) { setError("请先在「设置」里选择图像模型并保存"); return }
    setBusy(true); setError(""); setResult(null); setShowRequest(false)
    try {
      const data = new FormData()
      data.append("prompt", prompt.trim())
      data.append("sizeMode", sizeMode)
      data.append("tier", tier)
      data.append("aspectRatio", aspectRatio)
      data.append("exactWidth", String(exactWidth))
      data.append("exactHeight", String(exactHeight))
      data.append("optimizeMode", optimizeMode)
      data.append("groupImages", String(groupImages))
      data.append("maxImages", String(maxImages))
      data.append("watermark", String(watermark))
      files.forEach(item => data.append("references", item.file))
      const next = await api.freeformGenerate(data)
      setResult(next)
      setHistory(current => [next, ...current].slice(0, 30))
      notify(`生成完成，共 ${next.images.length} 张`)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "生成失败")
    } finally { setBusy(false) }
  }

  const removeHistory = async (id: string) => {
    try {
      await api.freeformRemove(id)
      setHistory(current => current.filter(item => item.id !== id))
      if (result?.id === id) setResult(null)
      notify("记录已删除")
    } catch (reason) { notify(reason instanceof Error ? reason.message : "删除失败") }
  }

  return <div className="landing freeform-page">
    <header className="landing-nav">
      <div className="brand"><div className="brand-mark"><Icon name="wand" size={22}/></div><div><strong>上架工厂</strong><span>FREEFORM STUDIO</span></div></div>
      <div className="nav-right">
        <span className={"service-dot " + (configured ? "online" : "")}/>{configured ? "图像模型已连接" : "尚未选择图像模型"}
        <span className="nav-divider"/><button className="nav-link" onClick={onBack}><Icon name="arrow" size={15}/> 返回上架工作台</button>
        <span className="nav-divider"/><button className="settings-btn" onClick={() => setShowSettings(true)}><Icon name="settings" size={16}/> 设置</button>
      </div>
    </header>

    <main className="freeform-main">
      <div className="freeform-intro">
        <div className="eyebrow"><Icon name="sparkles" size={15}/> 通用图像创作</div>
        <h1>不局限于商品图，想画什么就写什么。</h1>
        <p>用当前接入的 Seedream 模型直接出图：可上传参考图、选尺寸档位、开组图、用极速模式。每次点击「生成」都会真实调用图像生成并消耗额度，不会自动重试。</p>
      </div>

      {loadError && <div className="freeform-alert">{loadError}</div>}

      <div className="freeform-layout">
        <section className="freeform-card">
          <div className="card-heading"><div><span className="step-index">01</span><h2>写画面描述</h2></div><span>中文建议 ≤ {freeform?.promptCharLimit ?? 300} 字</span></div>
          <textarea className="freeform-prompt" value={prompt} onChange={event => setPrompt(event.target.value)} placeholder="用一段连贯的话描述主体、行为、环境、风格与光影。例如：一只橘猫趴在洒满午后阳光的窗台上，旁边有一杯冒热气的红茶，暖色调胶片摄影。"/>
          <div className="prompt-count">{prompt.length} 字</div>

          <div className="card-heading freeform-subhead"><div><span className="step-index">02</span><h2>参考图</h2></div><span>可选 · 最多 {maxRefs} 张</span></div>
          <input ref={inputRef} type="file" multiple hidden accept={(freeform?.supportedMimes ?? []).join(",")} onChange={event => { addFiles(Array.from(event.target.files ?? [])); event.target.value = "" }}/>
          {files.length === 0 ? <button className="freeform-drop" onClick={() => inputRef.current?.click()}><div className="upload-icon"><Icon name="upload" size={24}/></div><strong>点击选择，或拖拽参考图到这里</strong><span>不上传也可以纯文生图</span></button> :
            <div className="upload-preview-wrap"><div className="upload-previews">{files.map(item => <div className="upload-preview" key={item.id}><img src={item.preview} alt={item.file.name}/><button onClick={() => removeFile(item.id)} aria-label="移除图片"><Icon name="close" size={14}/></button></div>)}{files.length < maxRefs && <button className="add-image" onClick={() => inputRef.current?.click()}><Icon name="plus"/><span>添加</span></button>}</div><div className="file-summary"><span>已选择 {files.length} 张参考图</span><button onClick={() => inputRef.current?.click()}>继续添加</button></div></div>}

          <div className="card-heading freeform-subhead"><div><span className="step-index">03</span><h2>输出尺寸</h2></div><span>当前模型 {caps?.family ?? "-"}</span></div>
          <div className="radio-row"><label><input type="radio" checked={sizeMode === "tier"} onChange={() => setSizeMode("tier")}/> 档位 + 画面比例（教程推荐）</label><label><input type="radio" checked={sizeMode === "exact"} onChange={() => setSizeMode("exact")}/> 精确像素</label></div>
          {sizeMode === "tier" ? <div className="field-row">
            <label>分辨率档位<select value={tier} onChange={event => setTier(event.target.value)}>{tiers.map(item => <option key={item} value={item}>{item}</option>)}</select></label>
            <label>画面宽高比<select value={aspectRatio} onChange={event => setAspectRatio(event.target.value)}>{ratios.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
          </div> : <div className="field-row">
            <label>宽（px）<input type="number" min={16} max={8192} value={exactWidth} onChange={event => setExactWidth(Number(event.target.value))}/></label>
            <label>高（px）<input type="number" min={16} max={8192} value={exactHeight} onChange={event => setExactHeight(Number(event.target.value))}/></label>
          </div>}
          <p className="field-hint">精确像素会自动换算到模型允许的像素区间（921600 起，且不超过 {caps?.maxPixels ?? 16777216}）；档位模式会把宽高比写进提示词。</p>

          <button className="options-toggle" onClick={() => setShowAdvanced(value => !value)}><Icon name="edit" size={16}/> 高级参数 <span>按模型能力自动开放</span><Icon name="chevron" size={15} className={showAdvanced ? "rotated" : ""}/></button>
          {showAdvanced && <div className="advanced-fields">
            <label className="check-row"><input type="checkbox" checked={canFast && optimizeMode === "fast"} disabled={!canFast} onChange={event => setOptimizeMode(event.target.checked ? "fast" : "standard")}/><span>极速提示词优化（fast）<small>{canFast ? "速度更快，细节略降" : "当前模型仅支持标准模式"}</small></span></label>
            <label className="check-row"><input type="checkbox" checked={canGroup && groupImages} disabled={!canGroup} onChange={event => setGroupImages(event.target.checked)}/><span>生成组图（仅 4.0 支持）<small>{canGroup ? "会一次返回多张，消耗对应张数的额度" : "当前模型不支持组图"}</small></span></label>
            {canGroup && groupImages && <label className="inline-number">最多生成<input type="number" min={2} max={15} value={maxImages} onChange={event => setMaxImages(Number(event.target.value))}/><span>张（参考图 + 生成张数需 ≤ 15）</span></label>}
            <label className="check-row"><input type="checkbox" checked={watermark} onChange={event => setWatermark(event.target.checked)}/><span>加「AI 生成」水印<small>默认关闭；部分平台要求显式标识</small></span></label>
            <p className="field-hint">输出格式、透明背景、图层拆分、流式输出属于 5.x 或需 SSE 的能力，本栏目暂不开放，规则记录在 docs/image-creation-tutorial.md。</p>
          </div>}

          {error && <div className="freeform-alert error">{error}</div>}
          <button className="primary generate-button" disabled={!prompt.trim() || busy || !configured} onClick={submit}>{busy ? <><span className="spinner"/>正在生成，请勿重复点击…</> : <><Icon name="sparkles" size={19}/> 生成图片 <Icon name="arrow" size={18}/></>}</button>
          <p className="generate-hint">每次点击都会真实调用图像生成并消耗额度，失败不会自动重试 · 结果直接保存在本机</p>
          {!configured && <p className="generate-hint warn">当前未选择图像模型，请点右上角「设置」选择并保存。</p>}
        </section>

        <section className="freeform-result-card">
          <div className="card-heading"><div><span className="step-index">04</span><h2>生成结果</h2></div><span>{result ? `${result.images.length} 张` : "等待生成"}</span></div>
          {result ? <>
            <div className="freeform-images">{result.images.map((image, index) => <a key={image.url} href={image.url} download target="_blank" rel="noreferrer"><img src={image.url} alt={`生成图 ${index + 1}`}/><span>{image.width}×{image.height} · 点击下载</span></a>)}</div>
            <div className="result-meta"><span>模型 {result.model}</span><span>size {result.size}</span><span>{new Date(result.createdAt).toLocaleString("zh-CN")}</span></div>
            {result.usage && <div className="usage-row"><span>本次生成 {result.usage.generatedImages ?? result.images.length} 张</span><span>output_tokens {result.usage.outputTokens ?? "-"}</span><span>total_tokens {result.usage.totalTokens ?? "-"}</span></div>}
            {result.warnings.length > 0 && <ul className="freeform-warnings">{result.warnings.map((item, index) => <li key={index}>{item}</li>)}</ul>}
            <div className="result-prompt"><strong>实际提示词</strong><p>{result.prompt}</p></div>
            <button className="text-btn" onClick={() => setShowRequest(value => !value)}>{showRequest ? "收起请求参数" : "查看实际请求参数"}</button>
            {showRequest && <pre className="request-json">{JSON.stringify(result.request, null, 2)}</pre>}
          </> : <div className="freeform-empty"><div className="upload-icon"><Icon name="image" size={26}/></div><strong>还没有生成结果</strong><span>写好画面描述，点左侧的「生成图片」</span><small>结果会显示实际请求参数与本次消耗的 tokens，方便你掌握额度</small></div>}
        </section>
      </div>

      <section className="capability-card">
        <div className="section-title"><div><span className="step-index">05</span><h2>当前模型能力</h2></div><span>{freeform?.model ?? "-"}</span></div>
        <div className="capability-grid">
          <div><span>模型系列</span><strong>{caps?.family ?? "-"}</strong></div>
          <div><span>分辨率档位</span><strong>{tiers.join(" / ") || "按精确像素"}</strong></div>
          <div><span>最大参考图</span><strong>{maxRefs} 张</strong></div>
          <div><span>组图</span><strong className={canGroup ? "on" : "off"}>{canGroup ? "支持" : "需 4.0"}</strong></div>
          <div><span>极速模式</span><strong className={canFast ? "on" : "off"}>{canFast ? "支持" : "需 4.0 / 5.0 pro"}</strong></div>
          <div><span>输出格式</span><strong className={caps?.outputFormat ? "on" : "off"}>{caps?.outputFormat ? "自选" : "4.0 固定 JPEG"}</strong></div>
          <div><span>透明背景</span><strong className={caps?.transparentBackground ? "on" : "off"}>{caps?.transparentBackground ? "支持" : "需 5.x"}</strong></div>
          <div><span>图层拆分 / RGBA</span><strong className={caps?.layerDecomposition ? "on" : "off"}>{caps?.layerDecomposition ? "支持" : "需 5.x"}</strong></div>
          <div><span>流式输出</span><strong className={caps?.stream ? "on" : "off"}>{caps?.stream ? "4.0 支持" : "本栏目未启用"}</strong></div>
        </div>
        <p className="capability-note">教程中的交互编辑、图层拆分、原生 RGBA 与流式输出需要多轮交互或 SSE 透传，本栏目暂不启用，仅在文档中记录。发请求前会本地校验参考图尺寸、格式与数量，避免把注定失败的调用发出去浪费额度。</p>
      </section>

      {history.length > 0 && <section className="freeform-history">
        <div className="section-title"><div><span className="step-index">06</span><h2>本机历史</h2></div><span>{history.length} 条</span></div>
        <div className="history-list">{history.map(item => <article key={item.id} className="history-item" onClick={() => setResult(item)}>
          {item.images[0] && <img src={item.images[0].url} alt=""/>}
          <div className="history-info"><strong>{item.prompt.slice(0, 46)}{item.prompt.length > 46 ? "…" : ""}</strong><span>{new Date(item.createdAt).toLocaleString("zh-CN")} · {item.images.length} 张 · {item.model}</span></div>
          <button onClick={event => { event.stopPropagation(); void removeHistory(item.id) }}>删除</button>
        </article>)}</div>
      </section>}
    </main>
    {showSettings && <SettingsPanel health={health} onSaved={() => { setShowSettings(false); load() }} onClose={() => setShowSettings(false)} notify={notify}/>}
  </div>
}