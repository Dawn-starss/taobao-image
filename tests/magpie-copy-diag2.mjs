import { readFile } from 'node:fs/promises'
const B = 'http://127.0.0.1:3425'
const img = await readFile('data/projects/ee2a820f-a223-476d-a0a5-af557c7a3067/source/01.png')
const image = 'data:image/png;base64,' + img.toString('base64')
const longSystem = '你是电商文案编辑。只输出符合要求的 JSON，不要输出 Markdown。不能虚构材质、功效、认证、销量或服务承诺。每个标题最多30个字符。输出字段必须为 titles(5条), selectedTitle, sellingPoints({title,description}数组), detailSections({heading,body}数组), keywords, skuSuggestions。'
const make = (model, system, text) => ({ model, temperature: 0.7, messages: [
  { role: 'system', content: system },
  { role: 'user', content: [ { type: 'text', text }, { type: 'image_url', image_url: { url: image } } ] },
] })
const cases = [
  ['hy4 SHORT', make('tokenrhythm/hy4', '只输出一个 JSON 对象，字段 ok 和 name。', '描述图中物品，只输出 JSON。')],
  ['deepseek-flash FULL', make('deepseek/deepseek-flash', longSystem, '请根据商品图写文案，只输出 JSON。')],
  ['nemotron-vl FULL', make('our-free-model/nvidia/nemotron-3.5-super-vl:free', longSystem, '请根据商品图写文案，只输出 JSON。')],
]
for (const [label, body] of cases) {
  const t0 = Date.now()
  try {
    const r = await fetch(B + '/v1/chat/completions', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer magpie-listing-studio' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(60000),
    })
    const t = (await r.text()).slice(0, 450).replace(/\n/g, ' ')
    console.log(label, '|', r.status, '|', ((Date.now()-t0)/1000).toFixed(1) + 's', '|', t)
  } catch (e) { console.log(label, '| FAIL', ((Date.now()-t0)/1000).toFixed(1) + 's', e.message) }
}
