import { readFile } from 'node:fs/promises'
const B = 'http://127.0.0.1:3425'
const img = await readFile('data/projects/ee2a820f-a223-476d-a0a5-af557c7a3067/source/01.png')
const dataUrl = 'data:image/png;base64,' + img.toString('base64')

// 1. chat/completions with vision (what our copy generator sends)
try {
  const r = await fetch(B + '/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer magpie-listing-studio' },
    body: JSON.stringify({
      model: 'tokenrhythm/glm-5.3', temperature: 0.7,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: '只输出 JSON，字段 ok。' },
        { role: 'user', content: [
          { type: 'text', text: '看图回答，只输出 {"ok":true}' },
          { type: 'image_url', image_url: { url: dataUrl } },
        ] },
      ],
    }),
    signal: AbortSignal.timeout(60000),
  })
  const t = await r.text()
  console.log('CHAT STATUS', r.status, '| BODY', t.slice(0, 400).replace(/\n/g, ' '))
} catch (e) { console.log('CHAT FAIL', e.message) }

// 2. images/generations (what our image generator sends)
try {
  const r = await fetch(B + '/v1/images/generations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer magpie-listing-studio' },
    body: JSON.stringify({ model: 'doubao-seedream-4-0-250828', prompt: 'product photo', size: '800x800', response_format: 'b64_json', image: dataUrl }),
    signal: AbortSignal.timeout(60000),
  })
  const t = await r.text()
  console.log('IMAGE STATUS', r.status, '| BODY', t.slice(0, 400).replace(/\n/g, ' '))
} catch (e) { console.log('IMAGE FAIL', e.message) }
