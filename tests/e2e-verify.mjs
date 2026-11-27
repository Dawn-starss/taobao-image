import { readFile } from 'node:fs/promises'

const BASE = 'http://127.0.0.1:8787'
const log = (...args) => console.log('[E2E]', ...args)

async function main() {
  // 1. create project with a real product image
  const imageBytes = await readFile('../dsh-image-gen/image-198dc4e8.png')
  const form = new FormData()
  form.append('images', new Blob([imageBytes], { type: 'image/png' }), 'product.png')
  form.append('brief', JSON.stringify({ category: '珍珠发夹', brand: '', style: '简约高级', audience: '通勤女性', extraInfo: '示例导入测试' }))
  form.append('generationMode', 'auto')
  const createRes = await fetch(BASE + '/api/projects', { method: 'POST', body: form })
  if (!createRes.ok) throw new Error('create failed: ' + createRes.status + ' ' + await createRes.text())
  const project = await createRes.json()
  log('created project', project.id, 'assets:', project.assets.length)

  // 2. trigger generation
  const genRes = await fetch(BASE + '/api/projects/' + project.id + '/generate', { method: 'POST' })
  if (genRes.status !== 202 && !genRes.ok) throw new Error('generate failed: ' + genRes.status)
  log('generation started')

  // 3. poll until finished
  let final = null
  const deadline = Date.now() + 180000
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 1500))
    const res = await fetch(BASE + '/api/projects/' + project.id)
    final = await res.json()
    process.stdout.write('  progress ' + final.progress + '% (' + final.status + ')\r')
    if (final.status !== 'generating') break
  }
  console.log('')
  log('final status:', final.status, 'progress:', final.progress, 'error:', final.error ?? 'none')

  // 4. verify assets
  const completed = final.assets.filter(a => a.status === 'completed')
  const main = completed.filter(a => a.kind === 'main')
  const detail = completed.filter(a => a.kind === 'detail')
  log('assets completed:', completed.length + '/' + final.assets.length, '| main:', main.length, '| detail:', detail.length)
  if (completed.length !== 11) throw new Error('expected 11 completed assets, got ' + completed.length)
  const badSize = completed.filter(a => (a.kind === 'main' && (a.width !== 800 || a.height !== 800)) || (a.kind === 'detail' && (a.width !== 750 || a.height !== 1000)))
  if (badSize.length) throw new Error('wrong dimensions: ' + badSize.map(a => a.name + ' ' + a.width + 'x' + a.height).join(', '))

  // verify images are real JPEGs
  for (const asset of completed) {
    const res = await fetch(BASE + asset.url)
    const buf = Buffer.from(await res.arrayBuffer())
    const isJpeg = buf[0] === 0xff && buf[1] === 0xd8
    if (!isJpeg) throw new Error(asset.name + ' is not a JPEG')
    if (buf.length < 5000) throw new Error(asset.name + ' suspiciously small: ' + buf.length)
  }
  log('all 11 assets are real JPEGs with correct dimensions')

  // 5. verify copy
  const copy = final.copy
  if (!copy || !copy.titles?.length || !copy.selectedTitle || !copy.sellingPoints?.length || !copy.detailSections?.length) {
    throw new Error('copy missing: ' + JSON.stringify(copy)?.slice(0, 200))
  }
  log('copy ok | title:', copy.selectedTitle, '| points:', copy.sellingPoints.length, '| sections:', copy.detailSections.length, '| keywords:', copy.keywords.length)

  // 6. export zip
  const zipRes = await fetch(BASE + '/api/projects/' + project.id + '/export.zip')
  if (!zipRes.ok) throw new Error('export failed: ' + zipRes.status)
  const zipBuf = Buffer.from(await zipRes.arrayBuffer())
  log('export.zip size:', (zipBuf.length / 1024).toFixed(1) + ' KB')
  if (zipBuf[0] !== 0x50 || zipBuf[1] !== 0x4b) throw new Error('not a ZIP')

  // 7. single asset regenerate
  const target = completed[0]
  const regen = await fetch(BASE + '/api/projects/' + project.id + '/assets/' + target.id + '/regenerate', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: target.prompt })
  })
  log('regenerate single asset HTTP', regen.status)
  if (!regen.ok) throw new Error('regenerate failed: ' + await regen.text())

  // 8. frontend served
  const home = await fetch(BASE + '/')
  const html = await home.text()
  log('frontend HTTP', home.status, '| has root div:', html.includes('<div id="root">'))

  console.log('')
  console.log('E2E-PASS project=' + project.id)
}

main().catch(err => { console.error('E2E-FAIL', err.message); process.exit(1) })
