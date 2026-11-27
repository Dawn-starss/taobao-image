import { readFile } from 'node:fs/promises'
const BASE = 'http://127.0.0.1:3425/v1'
const KEY = 'magpie-listing-studio'
const MODEL = 'volcengine/doubao-seedream-4-0-20260415'
const buf = await readFile('data/projects/ee2a820f-a223-476d-a0a5-af557c7a3067/source/01.png')
const dataUrl = 'data:image/png;base64,' + buf.toString('base64')
const prompt = '电商商品主图：保留图中发夹的商品主体，纯白背景，柔和光线，商品居中，高清细节，专业产品摄影，不添加文字'
const cases = [
  ['full', { prompt, model: MODEL, size: '800x800', response_format: 'b64_json', image: dataUrl }],
  ['no-image', { prompt, model: MODEL, size: '800x800', response_format: 'b64_json' }],
  ['no-response-format', { prompt, model: MODEL, size: '1024x1024', image: dataUrl }],
  ['image-array', { prompt, model: MODEL, size: '1024x1024', image: [dataUrl] }],
  ['no-size', { prompt, model: MODEL, image: dataUrl }],
]
for (const [name, body] of cases) {
  const t0 = Date.now()
  try {
    const r = await fetch(BASE + '/images/generations', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY }, body: JSON.stringify(body), signal: AbortSignal.timeout(120000) })
    const text = await r.text()
    console.log(name, r.status, ((Date.now()-t0)/1000).toFixed(1) + 's', text.slice(0, 420).replace(/\s+/g, ' '))
  } catch (e) { console.log(name, 'EXC', ((Date.now()-t0)/1000).toFixed(1) + 's', e?.message ?? String(e)) }
}
