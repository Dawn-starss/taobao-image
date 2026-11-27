import type { Brief, ListingCopy } from './types.ts';
import { MAX_TITLE_LENGTH } from './schemas.ts';

function clean(value: string, fallback = ''): string {
  return value.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim() || fallback;
}

export function truncateText(value: string, maxLength: number): string {
  return Array.from(value).slice(0, maxLength).join('');
}

/**
 * Offline copy deliberately ignores extraInfo: free-form claims about materials,
 * certifications or efficacy must not be repeated as facts without verification.
 */
export function generateSafeCopy(brief: Brief): ListingCopy {
  const category = truncateText(clean(brief.category, '商品'), 20);
  const brand = truncateText(clean(brief.brand), 16);
  const style = truncateText(clean(brief.style, '简约'), 20);
  const audience = truncateText(clean(brief.audience, '日常消费者'), 20);
  const title = (parts: Array<string | undefined>) => truncateText(
    parts.filter(Boolean).join(' ').replace(/\s{2,}/g, ' ').trim(), MAX_TITLE_LENGTH,
  );

  const titles = [
    title([brand, category, style, '日常搭配']),
    title([category, style, '外观设计 细节展示']),
    title([audience, category, '多场景搭配参考']),
    title([brand, category, '商品细节 选购参考']),
    title([category, '外观展示 规格信息 购买须知']),
  ].filter((item, index, all) => item.length > 0 && all.indexOf(item) === index);

  return {
    titles,
    selectedTitle: titles[0],
    sellingPoints: [
      { title: '风格呈现', description: `以${style}为视觉方向，展示商品外观与搭配效果，具体呈现以实物为准。` },
      { title: '细节展示', description: '通过多角度图片呈现外观与细节，帮助选购前更直观地了解商品。' },
      { title: '场景参考', description: `面向${audience}提供日常搭配灵感，图片场景仅作展示参考。` },
      { title: '选购提示', description: '颜色、尺寸、规格及包装内容请以商品规格说明和实际收到的商品为准。' },
    ],
    detailSections: [
      { heading: '商品外观', body: `本组图片展示${category}的整体外观、局部细节与搭配场景，便于浏览和比较。` },
      { heading: '风格与搭配', body: `整体视觉以${style}为方向，场景搭配仅用于展示，不包含未在规格中列明的其他商品。` },
      { heading: '规格说明', body: '请在下单前确认颜色、尺寸、数量及包装清单；如页面信息与实物存在差异，以实际商品为准。' },
      { heading: '购买保障', body: '如遇商品信息或售后问题，请通过平台订单联系商家沟通，具体服务范围以店铺公示和平台规则为准。' },
    ],
    keywords: [...new Set([category, brand, style, audience, '外观展示', '细节参考'].filter(Boolean))].slice(0, 12),
    skuSuggestions: [
      `${category}｜颜色请按实际库存填写`,
      `${category}｜尺寸请按实际规格填写`,
    ].map((item) => truncateText(item, 50)),
  };
}
