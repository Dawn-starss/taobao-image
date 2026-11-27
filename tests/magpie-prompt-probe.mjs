import { readFile } from 'node:fs/promises'
const { buildAssetPrompt } = await import('../server/prompts.ts')
const buf = await readFile('data/projects/ee2a820f-a223-476d-a0a5-af557c7a3067/source/01.png')
const image = 'data:image/png;base64,' + buf.toString('base64')
const brief = { category: '珍珠发夹', brand: '', style: '简约高级', audience: '通勤女性', extraInfo: '诊断' }
const asset = { id: 'a', kind: 'main', name: '主图-白底主图.jpg', width: 800, height: 800, status: 'pending', prompt: '' }
const prompt = buildAssetPrompt(asset, brief)
console.log('PROMPT LEN', prompt.length, '|', prompt.slice(0, 260))
for (const [label, body] of [
  ['real-prompt', { prompt, model: 'volcengine/doubao-seedream-4-0-20260415', size: '1016x1016', response_format: 'b64_json', image }],
  ['simple-prompt', { prompt: '电商商品主图，白底，商品居中', model: 'volcengine/doubao-seedream-4-0-20260415', size: '1016x1016', response_format: 'b64_json', image }],
]) {
  const r = await fetch('http://127.0.0.1:3425/v1/images/generations', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer magpie-listing-studio' }, body: JSON.stringify(body), signal: AbortSignal.timeout(120000) })
  const t = await r.text()
  console.log(label, r.status, t.includes('b64_json') ? 'OK' : t.slice(0, 300).replace(/\s+/g, ' '))
}
