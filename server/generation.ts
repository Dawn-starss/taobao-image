import { existsSync } from 'node:fs';
import { generateAiCopy, generateAiImage } from './ai.ts';
import { getRuntimeConfig, type RuntimeConfig } from './config.ts';
import { generateSafeCopy } from './copy.ts';
import { AiNotConfiguredError, ConflictError } from './errors.ts';
import { renderOfflineAsset } from './image.ts';
import type { AssetLayout, LayoutOverride } from './layout.ts';
import { resolveAssetSource, resolveHeroSource } from './project.ts';
import { buildAssetPrompt } from './prompts.ts';
import { NotFoundError, ProjectStore } from './store.ts';
import type { Asset, ListingCopy, Project, Sku } from './types.ts';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '生成过程中发生未知错误';
}

interface RenderResult { provider: string; layout?: AssetLayout; reload?: true }

export class GenerationService {
  private readonly active = new Set<string>();
  private readonly store: ProjectStore;
  private readonly config: () => RuntimeConfig;

  constructor(store: ProjectStore, config: () => RuntimeConfig = getRuntimeConfig) {
    this.store = store;
    this.config = config;
  }

  private assertCanStart(project: Project): void {
    if (project.generationMode === 'ai' && !this.config().aiConfigured) {
      throw new AiNotConfiguredError('AI 图片生成未配置。请设置 AI_API_KEY（或 OPENAI_API_KEY / ARK_API_KEY）及 AI_IMAGE_MODEL，或改用 auto / offline 模式。');
    }
    if (this.active.has(project.id)) throw new ConflictError('该项目正在生成，请勿重复提交');
  }

  private useAi(project: Project): boolean {
    return project.generationMode === 'ai' || (project.generationMode === 'auto' && this.config().aiConfigured);
  }

  private skuForAsset(project: Project, asset: Asset): Sku {
    const skuId = asset.skuIds?.[0] ?? project.heroSkuId;
    const sku = project.skus.find((item) => item.id === skuId) ?? project.skus.find((item) => item.id === project.heroSkuId) ?? project.skus[0];
    if (!sku) throw new Error('素材没有关联有效 SKU，请先检查 SKU 分组');
    return sku;
  }

  /** 严格模式下优先使用已确认的不可变商品层；未确认时回退到原图（离线合成仍不改写原图）。 */
  private productPath(project: Project, asset: Asset): string {
    const sku = this.skuForAsset(project, asset);
    if (sku.maskStatus === 'confirmed' && sku.productLayerPath) {
      const layerPath = this.store.productLayerDiskPath(project.id, sku.id);
      if (existsSync(layerPath)) return layerPath;
    }
    return this.store.sourcePath(project, resolveAssetSource(project, asset));
  }

  private defaultText(project: Project, asset: Asset): { headline: string; subline: string } {
    const sku = this.skuForAsset(project, asset);
    if (asset.kind === 'sku') {
      const detail = [sku.facts.color, sku.facts.size].filter(Boolean).join(' · ');
      return { headline: sku.name, subline: detail || '颜色与规格以下单选项为准' };
    }
    const style = project.brief.style || '日常搭配';
    if (asset.kind === 'main') {
      return {
        headline: project.name || project.brief.category || '商品展示',
        subline: [asset.role, style].filter(Boolean).join(' · '),
      };
    }
    const firstPoint = project.copy?.sellingPoints?.[0]?.title;
    return {
      headline: firstPoint || asset.role,
      subline: [asset.role, style].filter(Boolean).join(' · '),
    };
  }

  private async render(project: Project, asset: Asset): Promise<RenderResult> {
    const outputPath = this.store.assetPath(project.id, asset.id);
    if (this.useAi(project)) {
      const sourcePath = this.store.sourcePath(project, resolveAssetSource(project, asset));
      await generateAiImage(sourcePath, outputPath, asset, this.config());
      return { provider: 'ai:' + this.config().imageModel };
    }
    const text = this.defaultText(project, asset);
    const result = await renderOfflineAsset({
      productPath: this.productPath(project, asset),
      outputPath,
      asset,
      brief: project.brief,
      headline: text.headline,
      subline: text.subline,
    });
    return { provider: 'sharp-offline', layout: result.layout };
  }

  async startAll(id: string): Promise<Project> {
    const existing = await this.store.get(id);
    this.assertCanStart(existing);
    this.active.add(id);
    let snapshot: Project;
    try {
      snapshot = await this.store.update(id, (project) => {
        project.status = 'generating';
        project.progress = 0;
        delete project.error;
        for (const asset of project.assets) {
          if (asset.locked) continue;
          asset.status = 'pending';
          asset.provider = 'pending';
          delete asset.error;
        }
      });
    } catch (error) {
      this.active.delete(id);
      throw error;
    }
    void this.runAll(id).finally(() => this.active.delete(id));
    return snapshot;
  }

  private async makeCopy(project: Project): Promise<ListingCopy> {
    const config = this.config();
    if (config.textConfigured) {
      try {
        return await generateAiCopy(project, this.store.sourcePath(project, resolveHeroSource(project)), config);
      } catch (error) {
        console.warn('[copy] AI 文案生成失败，已回退本地模板：', error instanceof Error ? error.message : error);
      }
    }
    return generateSafeCopy(project.brief);
  }

  private async runAll(id: string): Promise<void> {
    try {
      const initial = await this.store.get(id);
      // 已应用创意方案时保留方案文案，批量生成只补图片，不覆盖人工/方案文案。
      if (!initial.copy) {
        const copy = await this.makeCopy(initial);
        await this.store.update(id, (project) => { project.copy = copy; });
      }

      for (let index = 0; index < initial.assets.length; index += 1) {
        const current = await this.store.get(id);
        const assetId = current.assets[index].id;
        if (current.assets[index].locked) {
          await this.store.update(id, (project) => {
            project.progress = Math.round(((index + 1) / project.assets.length) * 100);
          });
          continue;
        }
        const generating = await this.store.update(id, (project) => {
          const asset = project.assets.find((item) => item.id === assetId)!;
          asset.status = 'generating';
          asset.provider = this.useAi(project) ? 'ai:' + this.config().imageModel : 'sharp-offline';
          delete asset.error;
          project.progress = Math.round((index / project.assets.length) * 100);
        });
        const asset = generating.assets.find((item) => item.id === assetId)!;
        try {
          const result = await this.render(generating, asset);
          await this.store.update(id, (project) => {
            const target = project.assets.find((item) => item.id === assetId)!;
            target.status = 'completed';
            target.provider = result.provider;
            if (result.layout) target.layout = result.layout;
            project.progress = Math.round(((index + 1) / project.assets.length) * 100);
          });
        } catch (error) {
          await this.store.update(id, (project) => {
            const target = project.assets.find((item) => item.id === assetId)!;
            target.status = 'failed';
            target.error = errorMessage(error);
            project.progress = Math.round(((index + 1) / project.assets.length) * 100);
          });
        }
      }
      await this.store.update(id, (project) => {
        const failures = project.assets.filter((asset) => asset.status === 'failed');
        project.status = failures.length ? 'failed' : 'completed';
        project.progress = 100;
        if (failures.length) project.error = failures.length + ' 张图片生成失败，可逐张重试。';
        else delete project.error;
      });
    } catch (error) {
      await this.store.update(id, (project) => {
        project.status = 'failed';
        project.error = errorMessage(error);
      }).catch(() => undefined);
    }
  }

  async startAsset(projectId: string, assetId: string, customPrompt?: string): Promise<Project> {
    const existing = await this.store.get(projectId);
    this.assertCanStart(existing);
    const original = existing.assets.find((asset) => asset.id === assetId);
    if (!original) throw new NotFoundError('素材不存在');
    if (original.locked) throw new ConflictError('该素材已锁定，请先解锁再重新生成');
    this.active.add(projectId);
    let snapshot: Project;
    try {
      snapshot = await this.store.update(projectId, (project) => {
        const asset = project.assets.find((item) => item.id === assetId)!;
        if (customPrompt) asset.prompt = buildAssetPrompt(asset.kind, asset.role, project.brief, customPrompt);
        asset.status = 'generating';
        delete asset.error;
        project.status = 'generating';
        delete project.error;
      });
    } catch (error) {
      this.active.delete(projectId);
      throw error;
    }
    void this.runAsset(projectId, assetId).catch(() => undefined).finally(() => this.active.delete(projectId));
    return snapshot;
  }

  private async runAsset(projectId: string, assetId: string): Promise<void> {
    const project = await this.store.get(projectId);
    const asset = project.assets.find((item) => item.id === assetId)!;
    try {
      const result = await this.render(project, asset);
      await this.store.update(projectId, (latest) => {
        const target = latest.assets.find((item) => item.id === assetId)!;
        target.status = 'completed';
        target.provider = result.provider;
        if (result.layout) target.layout = result.layout;
        latest.progress = Math.round((latest.assets.filter((item) => item.status === 'completed').length / latest.assets.length) * 100);
        latest.status = latest.assets.every((item) => item.status === 'completed' || item.locked) ? 'completed' : 'draft';
      });
    } catch (error) {
      await this.store.update(projectId, (latest) => {
        const target = latest.assets.find((item) => item.id === assetId)!;
        target.status = 'failed';
        target.error = errorMessage(error);
        latest.status = 'failed';
        latest.error = errorMessage(error);
      });
    }
  }

  /** 本地重排：只重新合成背景、阴影、锁定商品层与文字，不请求任何图像模型。 */
  async relayout(projectId: string, assetId: string, override: LayoutOverride): Promise<Project> {
    const project = await this.store.get(projectId);
    if (this.active.has(projectId)) throw new ConflictError('该项目正在生成，请稍后再调整排版');
    const asset = project.assets.find((item) => item.id === assetId);
    if (!asset) throw new NotFoundError('素材不存在');
    if (asset.locked) throw new ConflictError('该素材已锁定，请先解锁再调整排版');
    const text = this.defaultText(project, asset);
    const result = await renderOfflineAsset({
      productPath: this.productPath(project, asset),
      outputPath: this.store.assetPath(project.id, asset.id),
      asset,
      brief: project.brief,
      headline: text.headline,
      subline: text.subline,
      layoutOverride: override,
    });
    return this.store.update(projectId, (latest) => {
      const target = latest.assets.find((item) => item.id === assetId)!;
      target.layout = result.layout;
      target.status = 'completed';
      target.provider = 'sharp-local';
      delete target.error;
      if (latest.status !== 'generating') {
        latest.status = latest.assets.every((item) => item.status === 'completed' || item.locked) ? 'completed' : 'draft';
      }
    });
  }

  async setAssetLock(projectId: string, assetId: string, locked: boolean): Promise<Project> {
    const project = await this.store.get(projectId);
    if (!project.assets.some((item) => item.id === assetId)) throw new NotFoundError('素材不存在');
    return this.store.update(projectId, (latest) => {
      const target = latest.assets.find((item) => item.id === assetId)!;
      if (locked) target.locked = true; else delete target.locked;
    });
  }

  async deleteProject(projectId: string): Promise<void> {
    if (this.active.has(projectId)) throw new ConflictError('该项目正在生成，请完成后再删除');
    await this.store.delete(projectId);
  }

  async regenerateCopy(projectId: string): Promise<Project> {
    const project = await this.store.get(projectId);
    if (this.active.has(projectId)) throw new ConflictError('该项目正在生成，请稍后重试');
    this.active.add(projectId);
    try {
      const copy = await this.makeCopy(project);
      return await this.store.update(projectId, (latest) => { latest.copy = copy; });
    } finally {
      this.active.delete(projectId);
    }
  }
}
