import type { Project } from './types.ts';

/** 交付前把需要人工核对的事实与 AI 参与范围写清楚，避免被当成严格一致图直接发布。 */
export function buildRiskReport(project: Project): string {
  const lines: string[] = [
    '上架素材风险说明',
    '项目：' + project.name,
    '生成时间：' + new Date().toISOString(),
    '',
    '一、AI 参与范围',
  ];
  const aiAssets = project.assets.filter((asset) => asset.aiCreative);
  const backgroundAssets = project.assets.filter((asset) => asset.background && !asset.aiCreative);
  const customAssets = project.assets.filter((asset) => asset.customBackground && !asset.aiCreative);
  if (aiAssets.length) {
    lines.push('以下素材的商品像素由图像模型参与重绘，属于 AI 创意图，不是严格一致图：');
    for (const asset of aiAssets) lines.push('- ' + asset.name + '（' + asset.role + '），模型 ' + (asset.model || '未记录'));
    lines.push('发布前必须逐张核对商品外形、颜色、材质、数量、配件与文字，必要时改用严格一致重新生成。');
  } else {
    lines.push('没有 AI 创意图；商品像素来自原图或已确认的不可变商品层。');
  }
  if (backgroundAssets.length) {
    lines.push('以下素材只有背景由图像模型生成，商品与文字均由本地合成：');
    for (const asset of backgroundAssets) lines.push('- ' + asset.name + '，背景模型 ' + (asset.background?.model || '未记录'));
  }
  if (customAssets.length) {
    lines.push('以下素材使用你上传的本地背景，没有请求图像模型：');
    for (const asset of customAssets) lines.push('- ' + asset.name);
  }
  lines.push('', '二、商品事实待确认');
  const unconfirmed = project.skus.filter((sku) => sku.unconfirmedFields.length > 0);
  if (unconfirmed.length) {
    for (const sku of unconfirmed) lines.push('- ' + sku.name + '：' + sku.unconfirmedFields.join('、') + ' 未确认，发布前请按实物或供应链资料填写。');
  } else {
    lines.push('- 所有 SKU 的待确认字段均已清空；仍请核对价格、库存与服务承诺。');
  }
  lines.push('', '三、商品层与蒙版');
  const pending = project.skus.filter((sku) => sku.maskStatus !== 'confirmed' || !sku.productLayerPath);
  if (pending.length) {
    for (const sku of pending) lines.push('- ' + sku.name + '：尚未确认商品层；严格一致生成会被阻断，需先人工确认。');
  } else {
    lines.push('- 所有 SKU 均已确认不可变商品层，合体图只使用这些商品层。');
  }
  lines.push('', '四、审稿结果');
  const reviewed = project.assets.filter((asset) => asset.review);
  const problematic = reviewed.filter((asset) => asset.review!.status !== 'passed');
  if (!reviewed.length) {
    lines.push('- 尚未执行审稿；建议在导出前运行一次 AI 审稿或人工检查。');
  } else if (!problematic.length) {
    lines.push('- 已审 ' + reviewed.length + ' 张，均标记通过；通过不代表商品事实已验证。');
  } else {
    for (const asset of problematic) {
      lines.push('- ' + asset.name + '：' + asset.review!.status + '，' + asset.review!.summary);
      for (const issue of asset.review!.issues) lines.push('  · ' + issue.message);
    }
  }
  lines.push('', '五、多 SKU 合体图');
  if (project.composites.length) {
    lines.push('合体图只在你显式选择多个 SKU 后生成，仅进入公共素材库，不替换主图、详情图或 SKU 图；商品身份不混用。');
    for (const composite of project.composites) {
      const names = composite.skuIds.map((id) => project.skus.find((sku) => sku.id === id)?.name || id).join(' + ');
      lines.push('- ' + composite.name + '：' + names + (composite.stale ? '（商品层已变化，需重新合成）' : ''));
    }
  } else {
    lines.push('未生成合体图；系统不会自动拼接多 SKU。');
  }
  lines.push('', '六、发布前必须人工核对',
    '- 材质、尺寸、颜色、数量、配件、品牌与产地是否与实物一致；',
    '- 价格、库存、发货时效与售后承诺是否与实际店铺一致；',
    '- 图中文字是否完整、未被裁切，且没有夸大或绝对化用语。',
    '', '本说明由本地规则生成，不是平台合规审核结论。');
  return lines.join('\n');
}

/** 用量记录只保留可核对的模型与请求元数据，不写入密钥、原图路径或完整提示词。 */
export function buildUsageRecord(project: Project) {
  return {
    project: { id: project.id, name: project.name, exportedAt: new Date().toISOString() },
    usage: project.usage ?? { imageCalls: 0, successfulImages: 0, visionCalls: 0, totalTokens: 0 },
    assets: project.assets.map((asset) => ({
      id: asset.id,
      name: asset.name,
      kind: asset.kind,
      role: asset.role,
      status: asset.status,
      provider: asset.provider,
      aiCreative: !!asset.aiCreative,
      model: asset.model,
      usage: asset.usage,
      background: asset.background ? { model: asset.background.model, size: asset.background.size, usage: asset.background.usage } : undefined,
      customBackground: !!asset.customBackground,
      request: asset.request,
      review: asset.review ? { status: asset.review.status, source: asset.review.source, model: asset.review.model, score: asset.review.score } : undefined,
      locked: !!asset.locked,
      strategy: asset.strategy,
    })),
    composites: project.composites.map((composite) => ({
      id: composite.id,
      name: composite.name,
      skuIds: composite.skuIds,
      layout: composite.layout,
      width: composite.width,
      height: composite.height,
      templateId: composite.templateId,
      stale: !!composite.stale,
    })),
  };
}