import { readFile } from 'node:fs/promises'
const B = 'http://127.0.0.1:3425'
const img = await readFile('data/projects/ee2a820f-a223-476d-a0a5-af557c7a3067/source/01.png')
const dataUrl = 'data:image/png;base64,' + img.toString('base64')
const models = [
  'our-free-model/mimo-v2.6-flash-free',
  'our-free-model/nvidia/nemotron-3.5-super-vl:free',
  'our-free-model/particle-ai/particle-1:free',
  'deepseek/deepseek-flash',
  'tokenrhythm/hy4',
]
for (const model of models) {
  try {
    const r = await fetch(B + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer magpie-listing-studio' },
      body: JSON.stringify({ model, messages: [
        { role: 'user', content: [ { type: 'text', text: '用一个词描述图中物品' }, { type: 'image_url', image_url: { url: dataUrl } } ] },
      ] }),
      signal: AbortSignal.timeout(45000),
    })
    const t = (await r.text()).replace(/\n/g, ' ').slice(0, 180)
    console.log(model, '|', r.status, '|', t)
  } catch (e) { console.log(model, '| FAIL', e.message) }
}
