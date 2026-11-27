import { readFile } from 'node:fs/promises'
const BASE = 'http://127.0.0.1:8787'
const j = async (u, o) => { const r = await fetch(BASE + u, o); if (!r.ok) throw new Error(u + ' ' + r.status); return r.json() }
const put = async (s) => { const r = await fetch(BASE + '/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(s) }); if (!r.ok) throw new Error('PUT ' + r.status) }
const original = await j('/api/settings')
let id = null
try {
  await put({ ...original, imageModel: 'volcengine/doubao-seedream-4-0-20260415', textModel: 'volcengine/deepseek-v4-1-flash-261017', generationMode: 'auto' })
  const bytes = await readFile('data/projects/ee2a820f-a223-476d-a0a5-af557c7a3067/source/01.png')
  const form = new FormData()
  form.append('images', new Blob([bytes], { type: 'image/png' }), 'product.png')
  form.append('brief', JSON.stringify({ category: '珍珠发夹', brand: '', style: '简约高级', audience: '通勤女性', extraInfo: '诊断' }))
  form.append('generationMode', 'auto')
  const created = await j('/api/projects', { method: 'POST', body: form }); id = created.id
  await fetch(BASE + '/api/projects/' + id + '/generate', { method: 'POST' })
  let p, deadline = Date.now() + 420000
  while (Date.now() < deadline) { await new Promise(r => setTimeout(r, 2000)); p = await j('/api/projects/' + id); if (p.status !== 'generating') break }
  console.log('STATUS', p.status, '| error', p.error)
  for (const a of p.assets) console.log(a.name, '|', a.status, '|', a.provider, '|', a.error ?? '')
} finally {
  if (id) await fetch(BASE + '/api/projects/' + id, { method: 'DELETE' })
  await put(original)
  console.log('RESTORED', JSON.stringify(await j('/api/health')))
}
