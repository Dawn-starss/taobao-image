process.env.AI_API_KEY = 'magpie-listing-studio'
process.env.AI_BASE_URL = 'http://127.0.0.1:3425/v1'
process.env.AI_TEXT_MODEL = 'our-free-model/nvidia/nemotron-3.5-super-vl:free'
delete process.env.AI_IMAGE_MODEL
const { generateAiCopy } = await import('../server/ai.ts')
const { getRuntimeConfig } = await import('../server/config.ts')
const config = getRuntimeConfig()
console.log('CONFIG', JSON.stringify({ baseUrl: config.baseUrl, textModel: config.textModel, textConfigured: config.textConfigured, timeout: config.requestTimeoutMs }))
const project = { brief: { category: '珍珠发夹', brand: '', style: '简约高级', audience: '通勤女性', extraInfo: 'magpie 网关文案测试' } }
const t0 = Date.now()
try {
  const copy = await generateAiCopy(project, 'data/projects/ee2a820f-a223-476d-a0a5-af557c7a3067/source/01.png', config)
  console.log('SUCCESS', ((Date.now()-t0)/1000).toFixed(1) + 's', '| title:', copy.selectedTitle)
  console.log('TITLES', JSON.stringify(copy.titles))
} catch (e) {
  console.log('ERROR', ((Date.now()-t0)/1000).toFixed(1) + 's', '|', e?.message ?? String(e))
}
