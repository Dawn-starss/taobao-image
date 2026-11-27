import { createHash } from 'node:crypto';
import type { RuntimeConfig } from './config.ts';
import { generateSafeCopy, truncateText } from './copy.ts';
import { normalizeLayout } from './layout.ts';
import { listingCopySchema } from './schemas.ts';
import type {
  Asset, AssetKind, AssetPlan, AutomationMode, Brief, ConsistencyMode, CreativePlan,
  DesignDna, ListingCopy, PlanCapabilities, PlanOmission, PlanStoryboardItem, Project, Sku,
} from './types.ts';

interface DnaBase {
  name: string;
  concept: string;
  lighting: string;
  composition: string;
  typography: string;
  density: DesignDna['density'];
  copyAngle: string;
}

const DNA_BASES: DnaBase[] = [
  { name: '织光结影', concept: '柔光落在材质纹理与转折处', lighting: '柔和侧逆光', composition: '中心构图，四周留白', typography: '宋体标题 + 细黑体正文', density: '克制', copyAngle: '质感与光影' },
  { name: '晨雾留白', concept: '低饱和晨雾中的安静陈列', lighting: '大面积漫射光', composition: '偏心构图，留白呼吸', typography: '细黑体标题 + 小字注释', density: '克制', copyAngle: '安静与留白' },
  { name: '暖砂纸感', concept: '暖砂色纸面与手作温度', lighting: '暖色顶光与浅阴影', composition: '平铺俯拍，层次堆叠', typography: '圆体标题 + 手写标签', density: '均衡', copyAngle: '手作与温度' },
  { name: '墨线秩序', concept: '墨色线条划分信息层级', lighting: '硬朗侧光，清晰投影', composition: '网格分栏，信息对齐', typography: '黑体标题 + 细线分隔', density: '丰富', copyAngle: '秩序与细节' },
  { name: '清透日常', concept: '清透背景里的日常使用瞬间', lighting: '自然窗光', composition: '留白与生活道具并置', typography: '无衬线标题 + 短句说明', density: '均衡', copyAngle: '日常与轻快' },
  { name: '复古剧场', concept: '深色舞台与一束追光', lighting: '定向聚光与柔焦背景', composition: '舞台式居中，暗部包围', typography: '衬线标题 + 小号英文', density: '丰富', copyAngle: '戏剧与氛围' },
];

interface CategoryProfile {
  pattern: RegExp;
  palette: string[];
  scene: string;
  props: string;
}

const CATEGORY_PROFILES: CategoryProfile[] = [
  { pattern: /发|饰|耳|项链|手链|珍珠|夹|簪/, palette: ['#f4efe7', '#8b6a4f', '#d8c3a5', '#2f2a25'], scene: '浅木托盘与亚麻布', props: '黄铜托盘、干花枝' },
  { pattern: /杯|壶|水|茶|咖啡|保温/, palette: ['#eaf1f4', '#3f6673', '#b8cdd6', '#20343b'], scene: '晨光窗台与浅灰石材', props: '玻璃杯、棉麻餐巾' },
  { pattern: /包|袋|箱|皮具/, palette: ['#f3efe9', '#6b5a49', '#cdbba6', '#2c2620'], scene: '奶油色墙面与木质长凳', props: '皮质吊牌、干草束' },
  { pattern: /衣|裤|裙|衫|外套|围巾|帽|服装/, palette: ['#f4f1ec', '#5d6470', '#c9c3b8', '#272a30'], scene: '白墙与自然光地板', props: '木质衣架、亚麻布' },
  { pattern: /家|桌|灯|椅|香|烛|摆件/, palette: ['#f2efe8', '#70614f', '#cbbda8', '#2b2721'], scene: '木桌与暖色墙面', props: '陶罐、布艺' },
];

const FALLBACK_CATEGORY: CategoryProfile = {
  pattern: /$^/, palette: ['#f5f2ed', '#5b5e6a', '#c8c2b8', '#282a30'], scene: '浅灰无缝背景与自然光', props: '几何道具、留白',
};

const ROLE_PURPOSE: Record<string, string> = {
  白底主图: '首屏识别：干净背景突出商品轮廓',
  场景主图: '场景代入：让买家想象使用状态',
  卖点主图: '核心卖点：一屏讲清一个购买理由',
  细节主图: '细节质感：放大材质与做工',
  信任主图: '规格与服务：降低下单顾虑',
  首屏海报: '详情首屏：建立整体视觉印象',
  核心卖点: '卖点展开：对应主图的信息补充',
  细节展示: '细节特写：展示局部做工',
  场景搭配: '搭配场景：提供使用灵感',
  规格说明: '规格信息：集中说明可选信息',
  购买保障: '购买保障：说明服务与注意事项',
};

const ROLE_TEMPLATE: Record<string, 'clean' | 'editorial' | 'poster'> = {
  白底主图: 'clean', 场景主图: 'poster', 卖点主图: 'editorial', 细节主图: 'editorial', 信任主图: 'clean',
  首屏海报: 'poster', 核心卖点: 'editorial', 细节展示: 'editorial', 场景搭配: 'poster',
  规格说明: 'editorial', 购买保障: 'clean',
};

function clean(value: string | undefined, fallback = ''): string {
  return (value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim() || fallback;
}

function displayName(name: string): string {
  return clean(name, '商品展示').replace(/^商品\s*·\s*/, '') || '商品展示';
}

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function categoryProfile(category: string): CategoryProfile {
  return CATEGORY_PROFILES.find((profile) => profile.pattern.test(category)) ?? FALLBACK_CATEGORY;
}

function factLabel(key: 'color' | 'material' | 'size'): string {
  return key === 'color' ? '颜色' : key === 'material' ? '材质' : '尺寸';
}

function confirmedFacts(sku: Sku, key: 'color' | 'material' | 'size'): string {
  const label = factLabel(key);
  const value = clean(sku.facts?.[key]);
  if (!value) return '';
  const blocked = (sku.unconfirmedFields ?? []).some((field) => field.includes(label));
  return blocked ? '' : value;
}

function buildOmissions(project: Project): PlanOmission[] {
  const fields = new Set<string>();
  for (const sku of project.skus) for (const field of sku.unconfirmedFields ?? []) fields.add(field);
  for (const sku of project.skus) {
    if (!clean(sku.facts?.material)) fields.add('材质');
    if (!clean(sku.facts?.size)) fields.add('尺寸');
  }
  return [...fields].map((field) => {
    if (field.includes('材质')) return { field: '材质', reason: '未确认，标题与卖点不描述具体材质' };
    if (field.includes('尺寸')) return { field: '尺寸', reason: '未确认，文案不写具体尺寸与容量' };
    if (field.includes('价格')) return { field: '价格', reason: '未确认，文案与画面不标价格' };
    if (field.includes('库存')) return { field: '库存', reason: '未确认，不承诺现货与发货时效' };
    return { field, reason: '未确认，文案不展开描述' };
  });
}

function buildLocalCopy(project: Project, dna: DesignDna): ListingCopy {
  const brief = project.brief;
  const category = truncateText(clean(brief.category, '商品'), 20);
  const brand = truncateText(clean(brief.brand), 16);
  const style = truncateText(clean(brief.style, '简约'), 20);
  const audience = truncateText(clean(brief.audience, '日常消费者'), 20);
  const colors = [...new Set(project.skus.map((sku) => confirmedFacts(sku, 'color')).filter(Boolean))];
  const color = truncateText(colors[0] ?? '', 16);
  const omissions = buildOmissions(project);
  const title = (parts: Array<string | undefined>) => truncateText(parts.filter(Boolean).join(' ').replace(/\s{2,}/g, ' ').trim(), 30);
  const titles = [
    title([brand, category, style]),
    title([category, color, '日常搭配']),
    title([audience, category, '多场景搭配']),
    title([category, '细节展示 选购参考']),
    title([category, '外观展示 规格说明']),
  ].filter((item, index, all) => item.length > 0 && all.indexOf(item) === index);

  const materialNote = omissions.some((item) => item.field === '材质') ? '材质等参数请以商品规格说明为准。' : '';
  return {
    titles,
    selectedTitle: titles[0],
    sellingPoints: [
      { title: '风格呈现', description: '以' + style + '为视觉方向' + (color ? '，以' + color + '为主色' : '') + '，展示商品外观与搭配效果，具体呈现以实物为准。' },
      { title: '细节展示', description: '通过多角度图片呈现外观与局部细节，帮助在下单前更直观地了解商品。' },
      { title: '场景参考', description: '面向' + audience + '提供日常搭配灵感，图片中的场景与道具仅作展示参考。' },
      { title: '选购提示', description: '颜色、尺寸、规格与包装内容请以商品选项和规格说明为准。' + materialNote },
    ],
    detailSections: [
      { heading: '商品外观', body: '本组图片展示' + category + '的整体外观、局部细节与搭配场景，便于浏览和比较。' },
      { heading: '风格与搭配', body: '整体视觉以' + style + '为方向，画面中的搭配仅用于展示，不包含未在规格中列明的其他商品。' },
      { heading: '规格说明', body: '请在下单前确认颜色、尺寸、数量及包装清单；如页面信息与实物存在差异，以实际商品为准。' },
      { heading: '购买保障', body: '如遇商品信息或售后问题，请通过平台订单联系商家，具体服务范围以店铺公示和平台规则为准。' },
    ],
    keywords: [...new Set([category, brand, style, audience, color, '外观展示', '细节参考', '日常搭配'].filter(Boolean))].slice(0, 12),
    skuSuggestions: project.skus.slice(0, 6).map((sku) => {
      const facts = [confirmedFacts(sku, 'color'), confirmedFacts(sku, 'size')].filter(Boolean).join(' · ');
      return truncateText(sku.name + '｜' + (facts || '颜色与规格请按实际选项填写'), 50);
    }),
  };
}

function buildDna(project: Project, seed: string, profile: CategoryProfile): DesignDna {
  const base = DNA_BASES[parseInt(seed.slice(0, 8), 16) % DNA_BASES.length];
  const request = clean(project.brief.request);
  const density = project.assetPlan.detail >= 8 ? '丰富' : base.density;
  return {
    name: base.name,
    concept: request ? base.concept + '；方向：' + truncateText(request, 18) : base.concept,
    palette: profile.palette,
    lighting: base.lighting,
    scene: profile.scene,
    composition: base.composition,
    props: profile.props,
    typography: base.typography,
    density,
    copyAngle: base.copyAngle,
  };
}

function purposeFor(asset: Asset): string {
  if (asset.kind === 'sku') return 'SKU 对照：单款独立展示，不与其它款混拍';
  return ROLE_PURPOSE[asset.role] ?? asset.kind + '素材：' + asset.role;
}

function templateFor(asset: Asset, detailOffset: number): 'clean' | 'editorial' | 'poster' {
  const base = ROLE_TEMPLATE[asset.role] ?? (asset.kind === 'main' ? 'clean' : asset.kind === 'detail' ? 'editorial' : 'clean');
  if (asset.kind !== 'detail' || detailOffset === 0) return base;
  const order: Array<'clean' | 'editorial' | 'poster'> = ['clean', 'editorial', 'poster'];
  return order[(order.indexOf(base) + detailOffset) % order.length];
}

function headlineFor(project: Project, asset: Asset, copy: ListingCopy, dna: DesignDna, sku?: Sku): string {
  if (asset.kind === 'sku' && sku) return truncateText(sku.name || '款式展示', 60);
  const points = copy.sellingPoints;
  if (asset.kind === 'main') {
    if (asset.role === '白底主图') return truncateText(displayName(project.name), 60);
    if (asset.role === '场景主图') return truncateText(dna.copyAngle, 60);
    if (asset.role === '卖点主图') return truncateText(points[0]?.title ?? dna.copyAngle, 60);
    if (asset.role === '细节主图') return truncateText(points[1]?.title ?? '细节展示', 60);
    if (asset.role === '信任主图') return truncateText(points[3]?.title ?? '选购提示', 60);
  }
  const detailHeadlines: Record<string, string> = {
    首屏海报: dna.copyAngle,
    核心卖点: points[0]?.title ?? '核心卖点',
    款式全貌: displayName(project.name),
    细节展示: points[1]?.title ?? '细节展示',
    工艺细节: '细节做工参考',
    色彩展示: '颜色以选项为准',
    场景搭配: points[2]?.title ?? '场景参考',
    规格说明: '规格与颜色说明',
    实物参考: '实物外观参考',
    购买保障: points[3]?.title ?? '选购提示',
  };
  return truncateText(detailHeadlines[asset.role] ?? asset.role, 60);
}

function sublineFor(project: Project, asset: Asset, dna: DesignDna, copy: ListingCopy, sku?: Sku): string {
  if (asset.kind === 'sku' && sku) {
    const facts = [confirmedFacts(sku, 'color'), confirmedFacts(sku, 'size')].filter(Boolean).join(' · ');
    return truncateText(facts || '颜色与规格以下单选项为准', 80);
  }
  const style = clean(project.brief.style, '日常搭配');
  const selling = copy.sellingPoints;
  const detailSublines: Record<string, string> = {
    白底主图: style + ' · ' + dna.copyAngle,
    场景主图: dna.lighting + ' · ' + dna.scene,
    卖点主图: selling[0]?.description ?? '外观与设计说明',
    细节主图: selling[1]?.description ?? '局部细节展示',
    信任主图: selling[3]?.description ?? '下单前请核对商品信息',
    首屏海报: style + ' · ' + dna.copyAngle,
    核心卖点: selling[0]?.description ?? '外观与设计说明',
    款式全貌: style + ' · 外观展示',
    细节展示: selling[1]?.description ?? '局部细节展示',
    工艺细节: '局部细节与做工以实拍为准',
    色彩展示: '颜色与规格请以下单选项为准',
    场景搭配: selling[2]?.description ?? '日常搭配参考',
    规格说明: '尺寸、材质等以商品详情和实物为准',
    实物参考: '实拍呈现，具体以收到实物为准',
    购买保障: selling[3]?.description ?? '下单前请核对商品信息',
  };
  return truncateText(detailSublines[asset.role] ?? (style + ' · ' + dna.copyAngle), 80);
}

function recommendHero(project: Project): { heroSkuId: string; heroReason: string } {
  const current = project.skus.find((sku) => sku.id === project.heroSkuId);
  const best = [...project.skus].sort((a, b) => (b.sourceImageIds?.length ?? 0) - (a.sourceImageIds?.length ?? 0))[0];
  if (!best) return { heroSkuId: project.heroSkuId, heroReason: '未设置主推款' };
  if (current && best.id === current.id) return { heroSkuId: current.id, heroReason: '沿用当前主推款：来源图最完整' };
  if (current && (current.sourceImageIds?.length ?? 0) >= (best.sourceImageIds?.length ?? 0)) {
    return { heroSkuId: current.id, heroReason: '沿用当前主推款' };
  }
  return { heroSkuId: best.id, heroReason: '按来源图数量推荐：' + best.name + ' 的素材最完整，可在 SKU 设置中调整' };
}

function buildStoryboard(project: Project, dna: DesignDna, copy: ListingCopy, seed: string): PlanStoryboardItem[] {
  const detailOffset = parseInt(seed.slice(8, 12), 16) % 3;
  return project.assets.map((asset) => {
    const sku = asset.skuIds?.length ? project.skus.find((item) => item.id === asset.skuIds[0]) : undefined;
    return {
      assetId: asset.id,
      kind: asset.kind,
      role: asset.role,
      skuId: asset.kind === 'sku' ? sku?.id : undefined,
      purpose: purposeFor(asset),
      templateId: templateFor(asset, detailOffset),
      headline: headlineFor(project, asset, copy, dna, sku),
      subline: sublineFor(project, asset, dna, copy, sku),
      prompt: asset.prompt,
    };
  });
}

export function capabilitiesOf(config: RuntimeConfig): PlanCapabilities {
  return { textAi: config.textConfigured, visionAi: config.visionConfigured, imageAi: config.aiConfigured };
}

/**
 * 本地创意方案：完全不读取图片像素，也不调用任何模型。
 * 依据类目、风格、SKU 名称和已确认事实生成，未确认字段只进入 omissions。
 */
export function buildLocalPlan(project: Project, config: RuntimeConfig, options: {
  request?: string;
  automationMode?: AutomationMode;
  consistencyMode?: ConsistencyMode;
} = {}): CreativePlan {
  const request = clean(options.request ?? project.brief.request);
  const effectiveBrief: Brief = { ...project.brief, request };
  const scoped: Project = { ...project, brief: effectiveBrief };
  const seed = hash([project.brief.category, project.brief.style, project.brief.audience, request,
    project.skus.map((sku) => sku.name).join(','), project.sourceImages.length].join('|')).slice(0, 16);
  const profile = categoryProfile(project.brief.category);
  const dna = buildDna(scoped, seed, profile);
  const copy = buildLocalCopy(scoped, dna);
  const hero = recommendHero(project);
  const automationMode = options.automationMode ?? project.automationMode;
  const consistencyMode = options.consistencyMode ?? project.consistencyMode;
  const capabilities = capabilitiesOf(config);
  const warnings: string[] = [];
  if (!capabilities.visionAi) warnings.push('未配置视觉模型：方案按类目与文字资料生成，未分析图片内容');
  else warnings.push('视觉模型已配置，但本版本仍以文字方案为准，未读取图片像素');
  if (!capabilities.textAi) warnings.push('文字 AI 未配置：当前使用本地规则方案，可直接编辑后使用');
  return {
    version: 1,
    createdAt: new Date().toISOString(),
    source: 'local',
    seed,
    analysisNote: '按类目、风格、SKU 名称与已确认事实生成；未读取图片像素，材质/尺寸/价格等未确认信息已从文案中省略。',
    automationMode,
    consistencyMode,
    designDna: dna,
    heroSkuId: hero.heroSkuId,
    heroReason: hero.heroReason,
    assetPlan: { ...project.assetPlan },
    storyboard: buildStoryboard(scoped, dna, copy, seed),
    copy,
    omissions: buildOmissions(project),
    warnings,
    capabilities,
  };
}

function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  return start >= 0 && end > start ? trimmed.slice(start, end + 1) : trimmed;
}

/**
 * 可选文字 AI 精修：只发送文字与 JSON，绝不携带图片，也不让模型补写商品事实。
 * 任何失败都回退本地方案，并在 warnings 中说明。
 */
export async function refinePlanWithTextAi(project: Project, plan: CreativePlan, config: RuntimeConfig): Promise<CreativePlan> {
  if (!config.textConfigured || !config.textModel || !config.apiKey) return plan;
  const facts = project.skus.map((sku) => ({
    name: sku.name,
    color: confirmedFacts(sku, 'color'),
    material: confirmedFacts(sku, 'material'),
    size: confirmedFacts(sku, 'size'),
    unconfirmed: sku.unconfirmedFields,
  }));
  const system = [
    '你是淘宝商品素材的创意策划。只输出 JSON，不要 Markdown。',
    '不得编造材质、尺寸、价格、品牌、功效、认证或库存；未提供的信息必须省略或写成选购提示。',
    '文案面向中文买家，语气克制具体，不写绝对化用语。',
  ].join('');
  const user = JSON.stringify({
    task: '在本地方案基础上润色设计 DNA 与上架文案',
    brief: project.brief,
    skus: facts,
    localPlan: { designDna: plan.designDna, copy: plan.copy },
    output: {
      designDna: { name: '2-6字', concept: '一句话概念', copyAngle: '4-8字' },
      copy: {
        titles: ['<=30字，1-5条'], selectedTitle: '<=30字',
        sellingPoints: [{ title: '<=20字', description: '<=160字' }],
        detailSections: [{ heading: '<=30字', body: '<=600字' }],
        keywords: ['<=20字'], skuSuggestions: ['<=50字'],
      },
    },
  });
  try {
    const response = await fetch(config.baseUrl + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.apiKey },
      body: JSON.stringify({
        model: config.textModel,
        temperature: 0.7,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      }),
      signal: AbortSignal.timeout(Math.min(config.requestTimeoutMs, 60_000)),
    });
    if (!response.ok) throw new Error('文字模型返回 ' + response.status);
    const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
    const raw = payload.choices?.[0]?.message?.content;
    if (!raw) throw new Error('文字模型没有返回内容');
    const parsed = JSON.parse(stripCodeFence(raw)) as {
      designDna?: { name?: unknown; concept?: unknown; copyAngle?: unknown };
      copy?: unknown;
    };
    const copy = listingCopySchema.parse(parsed.copy);
    const dna = parsed.designDna;
    const text = (value: unknown): string => typeof value === 'string' ? value.trim() : '';
    return {
      ...plan,
      source: 'text-ai',
      designDna: {
        ...plan.designDna,
        name: text(dna?.name).slice(0, 20) || plan.designDna.name,
        concept: text(dna?.concept).slice(0, 80) || plan.designDna.concept,
        copyAngle: text(dna?.copyAngle).slice(0, 20) || plan.designDna.copyAngle,
      },
      copy,
      warnings: [...plan.warnings, '文案由文字 AI 生成，发布前请核对材质、尺寸与其他商品事实'],
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : '未知错误';
    return { ...plan, warnings: [...plan.warnings, '文字 AI 不可用（' + message + '），已使用本地规则方案'] };
  }
}

export async function planProject(project: Project, config: RuntimeConfig, options: {
  request?: string;
  useTextAi?: boolean;
  automationMode?: AutomationMode;
  consistencyMode?: ConsistencyMode;
} = {}): Promise<CreativePlan> {
  const local = buildLocalPlan(project, config, options);
  if (!options.useTextAi) return local;
  return refinePlanWithTextAi(project, local, config);
}

/** 应用方案：写文案、主推款与每个未锁定素材的模板/文字；锁定素材保持原样。 */
export function applyPlan(project: Project, plan: CreativePlan): void {
  const autoRename = !project.brief.category && project.name === '未命名商品';
  if (autoRename) project.name = '商品 · ' + plan.designDna.name;
  const appliedPlan: CreativePlan = autoRename
    ? { ...plan, storyboard: plan.storyboard.map((item) => item.headline === '未命名商品' ? { ...item, headline: project.name } : item) }
    : plan;
  project.creativePlan = { ...appliedPlan, appliedAt: new Date().toISOString() };
  project.copy = appliedPlan.copy;
  project.automationMode = appliedPlan.automationMode;
  project.consistencyMode = appliedPlan.consistencyMode;
  if (appliedPlan.heroSkuId && project.skus.some((sku) => sku.id === appliedPlan.heroSkuId)) project.heroSkuId = appliedPlan.heroSkuId;
  project.assetPlan = { ...appliedPlan.assetPlan };
  const now = new Date().toISOString();
  for (const item of appliedPlan.storyboard) {
    const asset = project.assets.find((entry) => entry.id === item.assetId);
    if (!asset || asset.locked) continue;
    asset.layout = normalizeLayout({
      ...asset.layout,
      templateId: item.templateId,
      headline: item.headline,
      subline: item.subline,
    }, item.templateId, item.headline, item.subline);
    asset.layout.updatedAt = now;
  }
}

export function planTemplateLabel(templateId: 'clean' | 'editorial' | 'poster'): string {
  return templateId === 'clean' ? '净白主图' : templateId === 'editorial' ? '杂志分栏' : '氛围海报';
}
