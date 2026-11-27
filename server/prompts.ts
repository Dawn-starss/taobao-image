import type { Asset, AssetKind, Brief, DesignDna } from './types.ts';
import { ARK_PROMPT_CHAR_LIMIT } from './ark.ts';

export const ASSET_DEFINITIONS: Array<{ kind: AssetKind; role: string; width: number; height: number }> = [
  { kind: 'main', role: '白底主图', width: 800, height: 800 },
  { kind: 'main', role: '场景主图', width: 800, height: 800 },
  { kind: 'main', role: '卖点主图', width: 800, height: 800 },
  { kind: 'main', role: '细节主图', width: 800, height: 800 },
  { kind: 'main', role: '信任主图', width: 800, height: 800 },
  { kind: 'detail', role: '首屏海报', width: 750, height: 1000 },
  { kind: 'detail', role: '核心卖点', width: 750, height: 1000 },
  { kind: 'detail', role: '款式全貌', width: 750, height: 1000 },
  { kind: 'detail', role: '细节展示', width: 750, height: 1000 },
  { kind: 'detail', role: '工艺细节', width: 750, height: 1000 },
  { kind: 'detail', role: '色彩展示', width: 750, height: 1000 },
  { kind: 'detail', role: '场景搭配', width: 750, height: 1000 },
  { kind: 'detail', role: '规格说明', width: 750, height: 1000 },
  { kind: 'detail', role: '实物参考', width: 750, height: 1000 },
  { kind: 'detail', role: '购买保障', width: 750, height: 1000 },
];

const roleDirections: Record<string, string> = {
  白底主图: '商品完整居中摆放在纯净白色背景上，边缘清晰，四周留白充足，没有投影和杂物',
  场景主图: '商品摆放在与类目协调的生活化场景中，作为画面视觉中心，背景简洁而有层次',
  卖点主图: '采用杂志式分区构图，突出商品造型与设计细节，形成清晰的视觉动线',
  细节主图: '近距离拍摄商品局部，清晰呈现表面纹理与做工，焦点明确',
  信任主图: '以克制整洁的方式陈列商品，呈现规格确认与实物参考的理性购物质感',
  首屏海报: '商品作为主体占据视觉中心，大面积留白，适合后期叠加简短标题',
  核心卖点: '用分区画面呈现商品的外观设计和搭配特点',
  款式全貌: '完整展示商品轮廓与整体比例，背景克制，避免裁切商品主体',
  细节展示: '以多角度或局部特写的布局，清晰呈现商品真实可见的细节',
  工艺细节: '近距离呈现真实可见的表面结构与边缘处理，不补充无法确认的工艺说明',
  色彩展示: '在均匀柔和的光线下呈现商品真实配色，避免添加其他颜色款式',
  场景搭配: '将商品置于自然的生活方式场景中，搭配物不抢夺商品主体',
  规格说明: '采用整齐的信息图式构图，预留规格信息的排版区域',
  实物参考: '以克制、清晰的实物展示收尾，避免夸张修饰，预留人工核对说明的位置',
  购买保障: '以简洁可信赖的画面收尾，预留售后说明的排版区域',
  'SKU 展示': '完整居中展示当前 SKU，背景纯净统一，边缘清晰，不出现其他款式',
};

// 提示词遵循火山方舟《Doubao Seedream 4.0/5.0 提示词指南》：
// 用简洁连贯的自然语言写明「参考对象 + 目标画面 + 保持不变的部分」，明确图像用途，
// 避免碎片化标签和华丽词汇堆砌（4.0 尤其偏好简洁精确）；需要画面文字时须放在双引号里。
// 详见 docs/prompt-guidelines.md。
const clip = (text: string, max: number): string => {
  const value = text.trim();
  return value.length > max ? value.slice(0, max) + '…' : value;
};

export function buildAssetPrompt(kind: AssetKind, role: string, brief: Brief, customPrompt?: string): string {
  const direction = roleDirections[role] ?? '商品主体清晰完整，画面简洁有层次，预留必要的文案安全区';
  const subject = [brief.brand, brief.category].filter(Boolean).join(' ') || '这件商品';
  const usage = kind === 'main'
    ? '淘宝商品主图（800x800 方形）'
    : kind === 'detail'
      ? '淘宝商品详情页长图（750x1000 竖版）'
      : '淘宝 SKU 展示图（800x800 方形）';
  const context = [brief.style ? '整体采用' + brief.style + '的视觉风格' : '', brief.audience ? '面向' + brief.audience : '']
    .filter(Boolean).join('，');
  const supplement = brief.extraInfo ? '用户补充信息仅供参考，不将未验证的描述当作事实：' + clip(brief.extraInfo, 120) : '';
  const custom = customPrompt ? '本次修改要求：' + clip(customPrompt, 100) : '';
  const head = [
    '参考用户上传的商品原图，提取并保留图中' + subject + '的真实外形、配色、材质、结构与主要特征，不替换成其他商品。',
    '生成一张' + usage + '，版式为' + role + '：' + direction + '。',
  ];
  const tail = [
    '只调整背景、构图与版式，商品本身保持不变。',
    '画面中不出现任何文字、水印、二维码，也不添加无法验证的材质、功效或认证标志。',
  ];
  const optional = [context ? context + '。' : '', supplement ? supplement + '。' : '', custom ? custom + '。' : ''].filter(Boolean);
  const join = (parts: string[]) => parts.filter(Boolean).join(' ');
  let prompt = join([...head, ...optional, ...tail]);
  while (prompt.length > ARK_PROMPT_CHAR_LIMIT && optional.length) {
    optional.pop();
    prompt = join([...head, ...optional, ...tail]);
  }
  return prompt;
}

function backgroundDirection(asset: Asset): string {
  if (asset.kind === 'sku' || asset.layout?.templateId === 'clean' || asset.role === '白底主图') {
    return '纯净的浅色无缝背景，柔和均匀的顶光，台面干净，不出现任何投影杂物';
  }
  if (asset.layout?.templateId === 'poster' || asset.role === '首屏海报' || asset.role === '场景主图') {
    return '有层次的氛围场景背景，暖色光感，台面与远处景深分明，主体区域保持空旷';
  }
  return '简洁的杂志式背景，留出大面积干净台面与文字安全区，光影克制';
}

/**
 * 严格一致模式的空背景提示词：只生成背景，不把商品图交给模型。
 * 明确禁止商品、人手、文字与品牌标识，避免模型把场景物件误当成商品或编造信息。
 */
export function buildBackgroundPrompt(asset: Asset, brief: Brief, dna?: DesignDna, customPrompt?: string): string {
  const usage = asset.kind === 'main'
    ? '淘宝商品主图（800x800 方形）'
    : asset.kind === 'detail'
      ? '淘宝详情页（750x1000 竖版）'
      : '淘宝 SKU 图（800x800 方形）';
  const style = brief.style ? '整体风格为' + brief.style : '整体风格简洁克制';
  const scene = dna ? '场景方向：' + clip(dna.scene + '，' + dna.lighting, 90) : '';
  const custom = customPrompt ? '补充要求：' + clip(customPrompt, 80) : '';
  const head = '生成一张只包含空场景的背景图，用于' + usage + '。' + backgroundDirection(asset) + '。' + style + '。';
  const tail = '画面中不出现商品、包装、人物、手部、文字、水印、二维码、logo 或品牌标识；不要添加任何具体商品，不要编造材质、规格或功效。';
  const parts = [head, scene, custom, tail].filter(Boolean);
  let prompt = parts.join(' ');
  while (prompt.length > ARK_PROMPT_CHAR_LIMIT && custom) {
    parts.pop();
    prompt = parts.join(' ');
    break;
  }
  return prompt;
}
