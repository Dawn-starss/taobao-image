import { readFile } from 'node:fs/promises'
const BASE = 'http://127.0.0.1:3425/v1'
const buf = await readFile('data/projects/ee2a820f-a223-476d-a0a5-af557c7a3067/source/01.png')
const image = 'data:image/png;base64,' + buf.toString('base64')
for (const size of ['1016x1016', '880x1176', '1024x1024', '960x1280']) {
  const body = { prompt: '电商商品主图，白底，商品居中', model: 'volcengine/doubao-seedream-4-0-20260415', size, response_format: 'b64_json', image }
  try {
    const r = await fetch(BASE + '/images/generations', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer magpie-listing-studio' }, body: JSON.stringify(body), signal: AbortSignal.timeout(120000) })
    const t = await r.text()
    console.log(size, r.status, t.includes('b64_json') ? 'OK' : t.slice(0, 240).replace(/\s+/g, ' '))
  } catch (e) { console.log(size, 'EXC', e.message) }
}
