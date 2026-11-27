import { readFile } from 'node:fs/promises'
const B = 'http://127.0.0.1:3425'
const img = await readFile('data/projects/ee2a820f-a223-476d-a0a5-af557c7a3067/source/01.png')
const image = 'data:image/png;base64,' + img.toString('base64')
const baseBody = {
  model: 'tokenrhythm/hy4', temperature: 0.7,
  messages: [
    { role: 'system', content: '你是电商文案编辑。只输出 JSON，不要输出 Markdown。输出字段必须为 titles(5条), selectedTitle, sellingPoints({title,description}数组), detailSections({heading,body}数组), keywords, skuSuggestions。' },
    { role: 'user', content: [ { type: 'text', text: '请根据商品图写文案，只输出 JSON。' }, { type: 'image_url', image_url: { url: image } } ] },
  ],
}
for (const [label, body] of [
  ['WITH response_format', { ...baseBody, response_format: { type: 'json_object' } }],
  ['WITHOUT response_format', baseBody],
]) {
  try {
    const r = await fetch(B + '/v1/chat/completions', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer magpie-listing-studio' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(90000),
    })
    const t = (await r.text()).slice(0, 600).replace(/\n/g, ' ')
    console.log(label, '|', r.status, '|', t)
  } catch (e) { console.log(label, '| FAIL', e.message) }
}
