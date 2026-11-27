import { readFile } from 'node:fs/promises'
const BASE = 'http://127.0.0.1:8787'
const log = (...a) => console.log('[LIVE]', ...a)
async function main() {
  const health = await (await fetch(BASE + '/api/health')).json()
  log('health', JSON.stringify(health))
  if (!health.textConfigured || health.aiConfigured) throw new Error('expected hybrid mode')
  const bytes = await readFile('data/projects/ee2a820f-a223-476d-a0a5-af557c7a3067/source/01.png')
  const form = new FormData()
  form.append('images', new Blob([bytes], { type: 'image/png' }), 'product.png')
  form.append('brief', JSON.stringify({ category: '珍珠发夹', brand: '', style: '简约高级', audience: '通勤女性', extraInfo: '实时接入验收' }))
  form.append('generationMode', 'auto')
  const created = await (await fetch(BASE + '/api/projects', { method: 'POST', body: form })).json()
  log('project', created.id)
  await fetch(BASE + '/api/projects/' + created.id + '/generate', { method: 'POST' })
  let project
  const deadline = Date.now() + 240000
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 1500))
    project = await (await fetch(BASE + '/api/projects/' + created.id)).json()
    if (project.status !== 'generating') break
  }
  const done = project.assets.filter(a => a.status === 'completed')
  log('status', project.status, '| assets', done.length + '/' + project.assets.length)
  if (done.length !== 11) throw new Error('assets incomplete')
  log('providers', JSON.stringify([...new Set(done.map(a => a.provider))]))
  const copy = project.copy
  log('title', copy.selectedTitle)
  log('keywords', JSON.stringify(copy.keywords))
  const templateTitle = '珍珠发夹 简约高级 日常搭配'
  const aiUsed = copy.selectedTitle !== templateTitle
  log('AI COPY USED:', aiUsed ? 'YES' : 'NO')
  if (!aiUsed) throw new Error('copy fell back to local template')
  await fetch(BASE + '/api/projects/' + created.id, { method: 'DELETE' })
  log('cleanup done')
  console.log('MAGPIE-LIVE-PASS aiCopy=true')
}
main().catch(e => { console.error('MAGPIE-LIVE-FAIL', e.message); process.exit(1) })
