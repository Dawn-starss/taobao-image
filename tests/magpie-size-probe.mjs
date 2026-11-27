import { readFile } from 'node:fs/promises'
const BASE = 'http://127.0.0.1:3425/v1'
const KEY = 'magpie-listing-studio'
const MODEL = 'volcengine/doubao-seedream-4-0-20260415'
const buf = await readFile('data/projects/ee2a820f-a223-476d-a0a5-af557c7a3067/source/01.png')
const image = 'data:image/png;base64,' + buf.toString('base64')
const prompt = '电商商品主图：保留商品主体，纯白背景，柔和光线，高清细节'
const sizes = ['1024x1024', '960x1280', '832x1112', '1024x1365', '1152x1536']
for (const size of sizes) {
  const body = { prompt, model: MODEL, size, response_format: 'b64_json', image }
  const t0 = Date.now()
  try {
    const r = await fetch(BASE + '/images/generations', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY }, body: JSON.stringify(body), signal: AbortSignal.timeout(120000) })
    const text = await r.text()
    const ok = r.status === 200 && text.includes('b64_json')
    console.log(size, r.status, ((Date.now()-t0)/1000).toFixed(1) + 's', ok ? 'OK' : text.slice(0, 260).replace(/\s+/g, ' '))
  } catch (e) { console.log(size, 'EXC', e?.message ?? String(e)) }
}
