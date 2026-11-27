import { readFile } from 'node:fs/promises'
const B = 'http://127.0.0.1:8787'
const log = (...a) => console.log('[MAGPIE-E2E]', ...a)
const put = (body) => fetch(B + '/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json())

async function main() {
  const baseHealth = await (await fetch(B + '/api/health')).json()
  log('BASELINE', JSON.stringify(baseHealth))

  const settings = {
    imageApiBaseUrl: 'http://127.0.0.1:3425/v1', textApiBaseUrl: 'http://127.0.0.1:3425/v1',
    imageApiKey: 'magpie-listing-studio', textApiKey: 'magpie-listing-studio',
    imageModel: '', textModel: 'our-free-model/nvidia/nemotron-3.5-super-vl:free', generationMode: 'auto',
  }
  log('PUT settings', JSON.stringify(await put(settings)))
  const hybrid = await (await fetch(B + '/api/health')).json()
  log('HYBRID HEALTH', JSON.stringify(hybrid))
  if (!hybrid.textConfigured || hybrid.aiConfigured) throw new Error('hybrid mode not achieved')

  const imageBytes = await readFile('../dsh-image-gen/image-198dc4e8.png')
  const form = new FormData()
  form.append('images', new Blob([imageBytes], { type: 'image/png' }), 'product.png')
  form.append('brief', JSON.stringify({ category: '珍珠发夹', brand: '', style: '简约高级', audience: '通勤女性', extraInfo: 'magpie 网关文案测试' }))
  form.append('generationMode', 'auto')
  const createRes = await fetch(B + '/api/projects', { method: 'POST', body: form })
  const project = await createRes.json()
  log('CREATED', project.id)

  const genRes = await fetch(B + '/api/projects/' + project.id + '/generate', { method: 'POST' })
  log('GENERATE HTTP', genRes.status)

  let final = null
  const deadline = Date.now() + 240000
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 2000))
    final = await (await fetch(B + '/api/projects/' + project.id)).json()
    if (final.status !== 'generating') break
  }
  log('FINAL', final.status, 'progress', final.progress, 'error', final.error ?? 'none')
  const completed = final.assets.filter(a => a.status === 'completed')
  const providers = [...new Set(completed.map(a => a.provider))]
  log('ASSETS', completed.length + '/' + final.assets.length, '| providers:', JSON.stringify(providers))
  if (completed.length !== 11) throw new Error('expected 11 completed, got ' + completed.length)
  if (providers.some(p => p !== 'sharp-offline')) throw new Error('images did not stay offline: ' + providers)

  const copy = final.copy
  log('COPY selectedTitle:', copy?.selectedTitle)
  log('COPY titles:', JSON.stringify(copy?.titles))
  log('COPY points[0]:', JSON.stringify(copy?.sellingPoints?.[0]))
  log('COPY sections[0]:', JSON.stringify(copy?.detailSections?.[0]))
  log('COPY keywords:', JSON.stringify(copy?.keywords))
  if (!copy?.selectedTitle) throw new Error('copy missing')
  const aiTitle = copy.selectedTitle !== '珍珠发夹 简约高级 日常搭配'
  log('AI COPY USED:', aiTitle ? 'YES (title differs from offline template)' : 'NO (identical to offline template)')

  // restore clean offline state
  log('CLEAR', JSON.stringify(await put({ imageApiBaseUrl: '', imageApiKey: '', imageModel: '', textApiBaseUrl: '', textApiKey: '', textModel: '', generationMode: 'auto' })))
  const cleared = await (await fetch(B + '/api/health')).json()
  log('CLEARED HEALTH', JSON.stringify(cleared))
  console.log('MAGPIE-E2E-PASS project=' + project.id + ' aiCopy=' + aiTitle)
}
main().catch(e => { console.error('MAGPIE-E2E-FAIL', e.message); process.exit(1) })
