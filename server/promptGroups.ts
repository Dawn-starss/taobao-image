import { ARK_PROMPT_CHAR_LIMIT } from './ark.ts';
import { BadRequestError } from './errors.ts';
import type { Asset, AssetKind, AssetPromptKind, Project, PromptGroup } from './types.ts';

const GROUP_META: Array<{ id: AssetKind; name: string }> = [
  { id: 'main', name: '主图提示词组' },
  { id: 'detail', name: '详情提示词组' },
  { id: 'sku', name: 'SKU 提示词组' },
];

function assertGroupId(value: string): asserts value is AssetKind {
  if (!GROUP_META.some((group) => group.id === value)) throw new BadRequestError('提示词组必须是 main、detail 或 sku');
}

function effectiveStrategy(project: Project, asset: Project['assets'][number]): Asset['strategy'] | NonNullable<Project['consistencyMode']> {
  return asset.strategy ?? project.consistencyMode;
}

function promptKindForStrategy(strategy: ReturnType<typeof effectiveStrategy>): AssetPromptKind {
  if (strategy === 'ai-creative') return 'creative';
  return strategy === 'strict' ? 'background' : 'product';
}

function promptKind(project: Project, asset: Project['assets'][number]): AssetPromptKind {
  return asset.promptKind ?? promptKindForStrategy(effectiveStrategy(project, asset));
}

export function listPromptGroups(project: Project): PromptGroup[] {
  return GROUP_META.map((group) => ({
    id: group.id,
    name: group.name,
    kind: group.id,
    assets: project.assets.filter((asset) => asset.kind === group.id).map((asset) => ({
      assetId: asset.id,
      name: asset.name,
      role: asset.role,
      prompt: asset.prompt,
      promptKind: promptKind(project, asset),
      locked: Boolean(asset.locked),
    })),
  }));
}

export function updatePromptGroup(project: Project, groupId: string, prompts: Record<string, string>): number {
  assertGroupId(groupId);
  const assets = project.assets.filter((asset) => asset.kind === groupId);
  if (!assets.length) throw new BadRequestError('该提示词组还没有素材');
  const entries = Object.entries(prompts);
  if (!entries.length) throw new BadRequestError('没有要保存的提示词');

  const updates = entries.map(([assetId, value]) => {
    const asset = assets.find((item) => item.id === assetId);
    if (!asset) throw new BadRequestError('素材不属于当前提示词组：' + assetId);
    if (asset.locked) throw new BadRequestError('素材已锁定，请先解锁再修改提示词：' + asset.name);
    if (typeof value !== 'string') throw new BadRequestError('提示词必须是文本：' + asset.name);
    const prompt = value.trim();
    if (!prompt) throw new BadRequestError('提示词不能为空：' + asset.name);
    if (prompt.length > ARK_PROMPT_CHAR_LIMIT) throw new BadRequestError(`提示词不能超过 ${ARK_PROMPT_CHAR_LIMIT} 字：${asset.name}`);
    return { asset, prompt };
  });

  for (const { asset, prompt } of updates) {
    asset.prompt = prompt;
    asset.promptKind = promptKindForStrategy(effectiveStrategy(project, asset));
  }
  return updates.length;
}
