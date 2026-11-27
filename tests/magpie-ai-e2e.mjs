import { readFile } from 'node:fs/promises'
const BASE = 'http://127.0.0.1:8787'
const log = (...a) => console.log('[AI-E2E]', ...a)
const getJson = async (url, opts) => { const r = await fetch(BASE + url, opts); if (!r.ok) throw new Error(url + ' -> ' + r.status + ' ' + (await r.text()).slice(0, 200)); return r.json() }
const putSettings = async (s) => { const r = await fetch(BASE + '/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(s) }); if (!r.ok) throw new Error('PUT ' + r.status) }
async function main() {
  const original = await getJson('/api/settings')
  let projectId = null
  try {
    await putSettings({ ...original, imageModel: 'volcengine/doubao-seedream-4-0-20260415', textModel: 'volcengine/deepseek-v4-1-flash-261017', generationMode: 'auto' })
    log('health', JSON.stringify(await getJson('/api/health')))
    const bytes = await readFile('data/projects/ee2a820f-a223-476d-a0a5-af557c7a3067/source/01.png')
    const form = new FormData()
    form.append('images', new Blob([bytes], { type: 'image/png' }), 'product.png')
    form.append('brief', JSON.stringify({ category: '珍珠发夹', brand: '', style: '简约高级', audience: '通勤女性', extraInfo: 'AI 出图全链路验收' }))
    form.append('generationMode', 'auto')
    const created = await getJson('/api/projects', { method: 'POST', body: form })
    projectId = created.id
    log('project', projectId)
    await fetch(BASE + '/api/projects/' + projectId + '/generate', { method: 'POST' })
    let project, deadline = Date.now() + 420000
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 2500))
      project = await getJson('/api/projects/' + projectId)
      log('progress', project.progress + '%', project.status)
      if (project.status !== 'generating') break
    }
    const done = project.assets.filter(a => a.status === 'completed')
    log('status', project.status, '| assets', done.length + '/' + project.assets.length, '| providers', JSON.stringify([...new Set(done.map(a => a.provider))]))
    if (done.length !== 11) throw new Error('assets incomplete: ' + project.error)
    let bad = 0
    for (const a of done) {
      const r = await fetch(BASE + a.url); const b = Buffer.from(await r.arrayBuffer())
      if (b[0] !== 0xff || b[1] !== 0xd8 || b.length < 5000) bad++
      if ((a.kind === 'main' && (a.width !== 800 || a.height !== 800)) || (a.kind === 'detail' && (a.width !== 750 || a.height !== 1000))) bad++
    }
    if (bad) throw new Error('bad jpeg/dimensions: ' + bad)
    log('all 11 assets are valid JPEGs with correct dimensions')
    log('title', project.copy.selectedTitle)
    const aiCopy = project.copy.selectedTitle !== '珍珠发夹 简约高级 日常搭配'
    log('aiCopy', aiCopy)
    const zip = Buffer.from(await (await fetch(BASE + '/api/projects/' + projectId + '/export.zip')).arrayBuffer())
    log('export.zip', (zip.length / 1024).toFixed(0) + ' KB')
    console.log('MAGPIE-AI-E2E-PASS assets=11 aiCopy=' + aiCopy)
  } finally {
    if (projectId) { try { await fetch(BASE + '/api/projects/' + projectId, { method: 'DELETE' }); log('cleanup done') } catch (e) { log('cleanup failed', e.message) } }
    await putSettings(original)
    log('restored health', JSON.stringify(await getJson('/api/health')))
  }
}
main().catch(e => { console.error('MAGPIE-AI-E2E-FAIL', e.message); process.exit(1) })
