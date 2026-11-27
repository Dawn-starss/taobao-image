import { readFile } from 'node:fs/promises'
const B = 'http://127.0.0.1:3425'
const img = await readFile('data/projects/ee2a820f-a223-476d-a0a5-af557c7a3067/source/01.png')
const image = 'data:image/png;base64,' + img.toString('base64')
const body = {
  model: 'our-free-model/nvidia/nemotron-3.5-super-vl:free', temperature: 0.7,
  response_format: { type: 'json_object' },
  messages: [
    { role: 'system', content: '你是电商文案编辑。只输出符合要求的 JSON，不要输出 Markdown。不能虚构材质、功效、认证、销量或服务承诺。每个标题最多30个字符。输出字段必须为 titles(5条), selectedTitle, sellingPoints({title,description}数组), detailSections({heading,body}数组), keywords, skuSuggestions。' },
    { role: 'user', content: [ { type: 'text', text: '请根据商品图和资料撰写上架文案。商品资料：{"category":"珍珠发夹","brand":"","style":"简约高级","audience":"通勤女性","extraInfo":"magpie 网关文案测试"}。未确认的信息请用选购提示表达。' }, { type: 'image_url', image_url: { url: image } } ] },
  ],
}
const t0 = Date.now()
try {
  const r = await fetch(B + '/v1/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer magpie-listing-studio' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(150000),
  })
  const raw = await r.text()
  console.log('STATUS', r.status, '|', ((Date.now()-t0)/1000).toFixed(1) + 's')
  console.log('BODY', raw.slice(0, 900).replace(/\n/g, ' '))
} catch (e) { console.log('FAIL', ((Date.now()-t0)/1000).toFixed(1) + 's', e.message) }
