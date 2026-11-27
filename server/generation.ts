import { generateAiCopy, generateAiImage } from './ai.ts';
import { getRuntimeConfig, type RuntimeConfig } from './config.ts';
import { generateSafeCopy } from './copy.ts';
import { AiNotConfiguredError, ConflictError } from './errors.ts';
import { renderOfflineAsset } from './image.ts';
import { resolveAssetSource, resolveHeroSource } from './project.ts';
import { buildAssetPrompt } from './prompts.ts';
import { NotFoundError, ProjectStore } from './store.ts';
import type { Asset, ListingCopy, Project } from './types.ts';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '生成过程中发生未知错误';
}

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
        // Text generation is optional; always retain a safe, usable offline result.
        console.warn('[copy] AI 文案生成失败，已回退本地模板：', error instanceof Error ? error.message : error);
      }
    }
    return generateSafeCopy(project.brief);
  }

  private useAi(project: Project): boolean {
    return project.generationMode === 'ai' || (project.generationMode === 'auto' && this.config().aiConfigured);
  }

  private async render(project: Project, asset: Asset): Promise<string> {
    const outputPath = this.store.assetPath(project.id, asset.id);
    const sourcePath = this.store.sourcePath(project, resolveAssetSource(project, asset));
    if (this.useAi(project)) {
      await generateAiImage(sourcePath, outputPath, asset, this.config());
      return `ai:${this.config().imageModel}`;
    }
    await renderOfflineAsset({ sourcePath, outputPath, asset, brief: project.brief });
    return 'sharp-offline';
  }

  private async runAll(id: string): Promise<void> {
    try {
      const initial = await this.store.get(id);
      const copy = await this.makeCopy(initial);
      await this.store.update(id, (project) => { project.copy = copy; });

      for (let index = 0; index < initial.assets.length; index += 1) {
        const current = await this.store.get(id);
        const assetId = current.assets[index].id;
        const generating = await this.store.update(id, (project) => {
          const asset = project.assets.find((item) => item.id === assetId)!;
          asset.status = 'generating';
          asset.provider = this.useAi(project) ? `ai:${this.config().imageModel}` : 'sharp-offline';
          delete asset.error;
          project.progress = Math.round((index / project.assets.length) * 100);
        });
        const asset = generating.assets.find((item) => item.id === assetId)!;
        try {
          const provider = await this.render(generating, asset);
          await this.store.update(id, (project) => {
            const target = project.assets.find((item) => item.id === assetId)!;
            target.status = 'completed';
            target.provider = provider;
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
        if (failures.length) project.error = `${failures.length} 张图片生成失败，可逐张重试。`;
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
      const provider = await this.render(project, asset);
      await this.store.update(projectId, (latest) => {
        const target = latest.assets.find((item) => item.id === assetId)!;
        target.status = 'completed';
        target.provider = provider;
        latest.progress = Math.round((latest.assets.filter((item) => item.status === 'completed').length / latest.assets.length) * 100);
        latest.status = latest.assets.every((item) => item.status === 'completed') ? 'completed' : 'draft';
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
