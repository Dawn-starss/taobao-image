import { stat } from 'node:fs/promises'
process.env.AI_API_KEY = 'magpie-listing-studio'
process.env.AI_BASE_URL = 'http://127.0.0.1:3425/v1'
process.env.AI_IMAGE_MODEL = process.env.TEST_IMAGE_MODEL ?? 'volcengine/doubao-seedream-4-0-20260415'
const { generateAiImage } = await import('../server/ai.ts')
const { getRuntimeConfig } = await import('../server/config.ts')
const config = getRuntimeConfig()
console.log('IMAGE MODEL', config.imageModel, '| aiConfigured', config.aiConfigured)
const asset = { id: 'probe', kind: 'main', name: 'probe', width: 800, height: 800, status: 'pending', prompt: '电商商品主图：保留图中发夹的商品主体，纯白背景，柔和均匀的光线，商品居中，高清细节，专业产品摄影，不添加文字与其他物品' }
const out = 'data/__magpie-image-probe.jpg'
const t0 = Date.now()
try {
  await generateAiImage('data/projects/ee2a820f-a223-476d-a0a5-af557c7a3067/source/01.png', out, asset, config)
  const s = await stat(out)
  console.log('SUCCESS', ((Date.now()-t0)/1000).toFixed(1) + 's', '| bytes', s.size, '| path', out)
} catch (e) { console.log('ERROR', ((Date.now()-t0)/1000).toFixed(1) + 's', '|', e?.message ?? String(e)) }
