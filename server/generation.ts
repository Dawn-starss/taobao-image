import { existsSync } from 'node:fs';
import { generateAiBackgroundImage, generateAiCopy, generateAiCreativeImage } from './ai.ts';
import { getRuntimeConfig, type RuntimeConfig } from './config.ts';
import { generateSafeCopy } from './copy.ts';
import { recordHistory } from './editing.ts';
import { AiNotConfiguredError, BadRequestError, ConflictError } from './errors.ts';
import { renderOfflineAsset } from './image.ts';
import type { ImageReference } from './imageAdapter.ts';
import type { AssetLayout, LayoutOverride } from './layout.ts';
import { resolveHeroSource } from './project.ts';
import { reviewProject } from './review.ts';
import { buildAssetPrompt, buildBackgroundPrompt } from './prompts.ts';
import { NotFoundError, ProjectStore } from './store.ts';
import type { Asset, AssetBackground, AssetBatch, AssetRequestLog, AssetStrategy, AssetUsage, ListingCopy, Project, Sku } from './types.ts';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '生成过程中发生未知错误';
}

interface RenderResult {
  provider: string;
  layout?: AssetLayout;
  reload?: true;
  aiCreative?: boolean;
  model?: string;
  usage?: AssetUsage;
  background?: AssetBackground;
  request?: AssetRequestLog;
}

const BATCH_ORDER: Record<AssetBatch, number> = { main: 0, detail: 1, sku: 2, single: 3 };

export class GenerationService {
  private readonly active = new Set<string>();
  private readonly store: ProjectStore;
  private readonly config: () => RuntimeConfig;

  constructor(store: ProjectStore, config: () => RuntimeConfig = getRuntimeConfig) {
    this.store = store;
    this.config = config;
  }

  private assertCanStart(project: Project, target?: Asset): void {
    const config = this.config();
    const candidates = target ? [target] : project.assets;
    const aiAssets = candidates.filter((asset) => !asset.locked && this.effectiveStrategy(project, asset) === 'ai-creative');
    if (aiAssets.length && project.generationMode === 'offline') {
      throw new BadRequestError('有素材设置为「AI 自主」，但当前生成方式是离线合成。请把这些素材切回「严格一致」，或把生成方式改为 auto / ai。');
    }
    if (aiAssets.length && !config.aiConfigured) {
      throw new AiNotConfiguredError('「AI 自主」素材需要图像生成模型。请设置 AI_API_KEY（或 OPENAI_API_KEY / ARK_API_KEY）及 AI_IMAGE_MODEL，或将素材切回「严格一致」。');
    }
    const used = project.usage?.imageCalls ?? 0;
    if (aiAssets.length && used >= config.imageBudget) {
      throw new BadRequestError('本项目图像生成次数已达上限（' + config.imageBudget + ' 次）。请改用严格一致，或提高 AI_IMAGE_BUDGET 后重试。');
    }
    if (this.active.has(project.id)) throw new ConflictError('该项目正在生成，请勿重复提交');
  }

  private effectiveStrategy(project: Project, asset: Asset): AssetStrategy {
    return asset.strategy ?? project.consistencyMode;
  }

  /** 只有素材级或项目级明确选择 AI 自主时才允许把商品交给生成模型；严格一致永远本地合成。 */
  private useAi(project: Project, asset: Asset): boolean {
    return this.effectiveStrategy(project, asset) === 'ai-creative';
  }

  /** 严格一致也能用图像模型，但只用于生成空背景；离线模式绝不请求模型。 */
  private backgroundEnabled(project: Project): boolean {
    return project.generationMode !== 'offline' && this.config().aiConfigured;
  }

  private batchFor(asset: Asset): AssetBatch {
    return asset.kind;
  }

  /** AI 自主先出主推 SKU 的图建立视觉基准，再出共享主图/详情，最后其他 SKU。 */
  private orderForRun(project: Project): Asset[] {
    const ordered = [...project.assets].sort((a, b) => BATCH_ORDER[this.batchFor(a)] - BATCH_ORDER[this.batchFor(b)]);
    if (project.consistencyMode !== 'ai-creative') return ordered;
    const isHero = (asset: Asset) => asset.kind === 'sku' && asset.skuIds?.[0] === project.heroSkuId;
    const hero = ordered.filter(isHero);
    const shared = ordered.filter((asset) => asset.kind !== 'sku');
    const others = ordered.filter((asset) => asset.kind === 'sku' && !isHero(asset));
    return [...hero, ...shared, ...others];
  }

  /** 判断本次是否会请求图像模型；预算按尝试次数计，失败也算一次。 */
  private planCall(project: Project, asset: Asset): { willCall: boolean; allowed: boolean; used: number; budget: number } {
    // 用户已上传本地背景时严格一致完全离线，不再请求空背景，避免无意义计费。
    const needsBackground = !this.useAi(project, asset) && this.backgroundEnabled(project) && !asset.customBackground;
    const willCall = this.useAi(project, asset) || needsBackground;
    const used = project.usage?.imageCalls ?? 0;
    const budget = this.config().imageBudget;
    return { willCall, allowed: !willCall || used < budget, used, budget };
  }

  /** 真正发起模型请求前先记一次尝试；失败也已被计入预算。 */
  private countCall(project: Project, asset: Asset): boolean {
    const call = this.planCall(project, asset);
    if (!call.willCall || !call.allowed) return false;
    if (!project.usage) project.usage = { imageCalls: 0, successfulImages: 0, visionCalls: 0, totalTokens: 0 };
    project.usage.successfulImages ??= project.assets.filter((asset) => asset.status === 'completed').length;
    project.usage.imageCalls += 1;
    return true;
  }

  /** 主推 SKU 的第一张 AI 图记录为视觉基准，后续素材可对照。 */
  private markHeroAnchor(project: Project, target: Asset): void {
    if (target.kind !== 'sku' || !target.aiCreative) return;
    if (target.skuIds?.[0] !== project.heroSkuId || project.heroAnchor) return;
    project.heroAnchor = { assetId: target.id, url: target.url, skuId: target.skuIds[0], at: new Date().toISOString() };
  }

  private requestLog(record: Omit<AssetRequestLog, 'batch' | 'at'>, asset: Asset, fallback?: string): AssetRequestLog {
    return { ...record, batch: this.batchFor(asset), at: new Date().toISOString(), ...(fallback ? { fallback } : {}) };
  }

  private skuForAsset(project: Project, asset: Asset): Sku {
    const skuId = asset.skuIds?.[0] ?? project.heroSkuId;
    const sku = project.skus.find((item) => item.id === skuId) ?? project.skus.find((item) => item.id === project.heroSkuId) ?? project.skus[0];
    if (!sku) throw new Error('素材没有关联有效 SKU，请先检查 SKU 分组');
    return sku;
  }

  /** 严格模式只允许已确认且仍存在的不可变商品层，绝不回退原图。 */
  private productPath(project: Project, asset: Asset): string {
    const sku = this.skuForAsset(project, asset);
    const layerPath = sku.productLayerPath ? this.store.productLayerDiskPath(project.id, sku.id) : undefined;
    if (sku.maskStatus === 'confirmed' && layerPath && existsSync(layerPath)) return layerPath;
    throw new ConflictError('严格一致生成前请先确认商品层：' + sku.name);
  }

  /** 只预检本次真正生成的严格一致素材所关联的全部 SKU；AI 自主素材豁免。 */
  private assertProductLayers(project: Project, assets: Asset[]): void {
    const pending = new Set<string>();
    for (const asset of assets) {
      if (this.effectiveStrategy(project, asset) === 'ai-creative') continue;
      const ids = asset.skuIds?.length ? asset.skuIds : [project.heroSkuId];
      for (const skuId of ids) {
        const sku = project.skus.find((item) => item.id === skuId);
        if (!sku) {
          pending.add(skuId);
          continue;
        }
        const layerPath = sku.productLayerPath ? this.store.productLayerDiskPath(project.id, sku.id) : undefined;
        if (sku.maskStatus !== 'confirmed' || !layerPath || !existsSync(layerPath)) pending.add(sku.name);
      }
    }
    if (pending.size) throw new ConflictError('严格一致生成前请先确认商品层：' + [...pending].join('、'));
  }

  /** AI 自主只发送当前素材所属 SKU 的参考图，封面优先；共享素材使用主推 SKU。 */
  private referencesFor(project: Project, asset: Asset): ImageReference[] {
    const sku = this.skuForAsset(project, asset);
    const order = [sku.coverImageId, ...sku.sourceImageIds.filter((id) => id !== sku.coverImageId)];
    const seen = new Set<string>();
    const references: ImageReference[] = [];
    for (const id of order) {
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const source = project.sourceImages.find((item) => item.id === id);
      if (!source) continue;
      references.push({ path: this.store.sourcePath(project, source), skuId: sku.id, sourceId: source.id });
    }
    if (!references.length) throw new Error('当前 SKU 没有可用原图，无法生成 AI 自主图');
    if (project.heroAnchor?.skuId === sku.id) {
      const anchorPath = this.store.assetPath(project.id, project.heroAnchor.assetId);
      if (existsSync(anchorPath)) references.push({ path: anchorPath, skuId: sku.id, sourceId: 'hero-anchor' });
    }
    return references;
  }

  private confirmedSkuFact(sku: Sku, key: 'color' | 'size'): string {
    const label = key === 'color' ? '颜色' : '尺寸';
    const value = (sku.facts[key] ?? '').replace(/\s+/g, ' ').trim();
    return (sku.unconfirmedFields ?? []).some((field) => field.includes(label)) ? '' : value;
  }

  private isWhiteMain(asset: Asset): boolean {
    return asset.kind === 'main' && asset.role.includes('白底');
  }

  private whiteLayoutOverride(asset: Asset, override?: LayoutOverride): LayoutOverride | undefined {
    if (!this.isWhiteMain(asset)) return override;
    return {
      // 已保存的显式 true 视为手动开启；新素材默认无文字/无页脚。
      showText: asset.layout?.showText ?? false,
      showFooter: asset.layout?.showFooter ?? false,
      headline: asset.layout?.headline ?? '',
      subline: asset.layout?.subline ?? '',
      ...override,
    };
  }

  private defaultText(project: Project, asset: Asset): { headline: string; subline: string } {
    const sku = this.skuForAsset(project, asset);
    if (asset.kind === 'sku') {
      const detail = [this.confirmedSkuFact(sku, 'color'), this.confirmedSkuFact(sku, 'size')].filter(Boolean).join(' · ');
      return { headline: sku.name, subline: detail || '颜色与规格以下单选项为准' };
    }
    if (this.isWhiteMain(asset)) return { headline: '', subline: '' };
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

  private backgroundPrompt(project: Project, asset: Asset): string {
    if (asset.promptKind === 'background' && asset.prompt.trim()) return asset.prompt;
    return buildBackgroundPrompt(asset, project.brief, project.creativePlan?.designDna);
  }

  private applyResult(target: Asset, result: RenderResult): void {
    target.status = 'completed';
    delete target.review;
    target.provider = result.provider;
    if (result.layout) target.layout = result.layout;
    if (result.request) target.request = result.request; else delete target.request;
    delete target.error;
    if (result.aiCreative) {
      target.aiCreative = true;
      target.strategy = 'ai-creative';
      target.promptKind = 'creative';
      delete target.background;
      if (result.model) target.model = result.model;
      if (result.usage) target.usage = result.usage;
      return;
    }
    delete target.aiCreative;
    if (result.background) {
      target.background = result.background;
      target.model = result.background.model;
      target.usage = result.background.usage;
      target.promptKind = 'background';
      target.prompt = result.background.prompt;
      return;
    }
    delete target.background;
    delete target.model;
    delete target.usage;
    if (target.promptKind === 'background') delete target.promptKind;
  }

  private resetForGeneration(target: Asset): void {
    target.status = 'pending';
    target.provider = 'pending';
    delete target.error;
    delete target.request;
    delete target.background;
    delete target.aiCreative;
    delete target.model;
    delete target.usage;
    delete target.review;
  }

  private async render(project: Project, asset: Asset, allowModel = true): Promise<RenderResult> {
    const outputPath = this.store.assetPath(project.id, asset.id);
    const config = this.config();
    if (this.useAi(project, asset)) {
      if (!allowModel) {
        throw new BadRequestError('本项目图像生成次数已达上限（' + config.imageBudget + ' 次）。请改用严格一致，或提高 AI_IMAGE_BUDGET 后重试。');
      }
      const result = await generateAiCreativeImage({
        outputPath,
        asset,
        references: this.referencesFor(project, asset),
        config,
      });
      return {
        provider: 'ai:' + result.model,
        aiCreative: true,
        model: result.model,
        usage: result.usage,
        request: this.requestLog(result.request, asset),
      };
    }

    const text = this.defaultText(project, asset);
    let backgroundPath: string | undefined;
    let customBackgroundPath: string | undefined;
    let background: AssetBackground | undefined;
    let request: AssetRequestLog | undefined;
    const backgroundPossible = this.backgroundEnabled(project);
    if (asset.customBackground) {
      const diskPath = this.store.customBackgroundDiskPath(project.id, asset.id);
      if (existsSync(diskPath)) {
        customBackgroundPath = diskPath;
        request = this.requestLog({ mode: 'local', referenceCount: 0, referenceSkuIds: [], extras: [], promptChars: 0 }, asset);
      } else {
        request = this.requestLog({ mode: 'local', referenceCount: 0, referenceSkuIds: [], extras: [], promptChars: 0 }, asset, '自定义背景文件缺失，已使用本地模板背景');
      }
    } else if (backgroundPossible && allowModel) {
      const prompt = this.backgroundPrompt(project, asset);
      const diskPath = this.store.backgroundDiskPath(project.id, asset.id);
      try {
        const result = await generateAiBackgroundImage({ backgroundPath: diskPath, asset, prompt, config });
        backgroundPath = diskPath;
        background = {
          url: '/data/projects/' + project.id + '/backgrounds/' + asset.id + '.jpg',
          model: result.model,
          prompt,
          size: result.size,
          generatedAt: new Date().toISOString(),
          usage: result.usage,
        };
        request = this.requestLog(result.request, asset);
      } catch (error) {
        const reason = errorMessage(error);
        console.warn('[ark] 空背景生成失败，已回退本地背景：', reason);
        request = this.requestLog({
          mode: 'empty-background',
          model: config.imageModel,
          referenceCount: 0,
          referenceSkuIds: [],
          extras: [],
          promptChars: prompt.length,
        }, asset, reason);
      }
    } else if (backgroundPossible) {
      request = this.requestLog(
        { mode: 'local', referenceCount: 0, referenceSkuIds: [], extras: [], promptChars: 0 },
        asset,
        '图像生成次数已达上限（' + config.imageBudget + ' 次），本次改用本地背景',
      );
    } else {
      request = this.requestLog({ mode: 'local', referenceCount: 0, referenceSkuIds: [], extras: [], promptChars: 0 }, asset);
    }

    const result = await renderOfflineAsset({
      productPath: this.productPath(project, asset),
      outputPath,
      asset,
      brief: project.brief,
      headline: text.headline,
      subline: text.subline,
      layoutOverride: this.whiteLayoutOverride(asset),
      designDna: project.creativePlan?.designDna,
      backgroundPath: customBackgroundPath ?? backgroundPath,
    });
    return {
      provider: background ? 'ai-bg:' + background.model : customBackgroundPath ? 'sharp-custom-bg' : 'sharp-offline',
      layout: result.layout,
      background,
      request,
    };
  }

  async startAll(id: string): Promise<Project> {
    const existing = await this.store.get(id);
    this.assertCanStart(existing);
    this.assertProductLayers(existing, existing.assets.filter((asset) => !asset.locked));
    this.active.add(id);
    let snapshot: Project;
    try {
      snapshot = await this.store.update(id, (project) => {
        project.status = 'generating';
        project.progress = 0;
        delete project.error;
        delete project.review;
        for (const asset of project.assets) {
          if (asset.locked) continue;
          this.resetForGeneration(asset);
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

      const ordered = this.orderForRun(initial);
      for (let index = 0; index < ordered.length; index += 1) {
        const assetId = ordered[index].id;
        const current = await this.store.get(id);
        const currentAsset = current.assets.find((item) => item.id === assetId);
        if (!currentAsset) continue;
        if (currentAsset.locked) {
          await this.store.update(id, (project) => {
            project.progress = Math.round(((index + 1) / ordered.length) * 100);
          });
          continue;
        }
        let allowModel = true;
        const generating = await this.store.update(id, (project) => {
          const asset = project.assets.find((item) => item.id === assetId)!;
          asset.status = 'generating';
          asset.provider = 'pending';
          delete asset.error;
          allowModel = this.countCall(project, asset);
          project.progress = Math.round((index / ordered.length) * 100);
        });
        const asset = generating.assets.find((item) => item.id === assetId)!;
        try {
          const result = await this.render(generating, asset, allowModel);
          await this.store.update(id, (project) => {
            const target = project.assets.find((item) => item.id === assetId)!;
            this.applyResult(target, result);
            this.markHeroAnchor(project, target);
            project.usage ??= { imageCalls: 0, successfulImages: 0, visionCalls: 0, totalTokens: 0 };
            project.usage.successfulImages += 1;
            project.progress = Math.round(((index + 1) / ordered.length) * 100);
          });
        } catch (error) {
          await this.store.update(id, (project) => {
            const target = project.assets.find((item) => item.id === assetId)!;
            target.status = 'failed';
            target.error = errorMessage(error);
            project.progress = Math.round(((index + 1) / ordered.length) * 100);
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
      // 批量出图已完成，先释放占用，避免自动审稿期间本地重排被误判为生成中。
      this.active.delete(id);
      await reviewProject(this.store, this.config(), id, { auto: true }).catch((error) => {
        console.warn('[review] 自动审稿失败：', error instanceof Error ? error.message : error);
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
    const original = existing.assets.find((asset) => asset.id === assetId);
    if (!original) throw new NotFoundError('素材不存在');
    if (original.locked) throw new ConflictError('该素材已锁定，请先解锁再重新生成');
    this.assertCanStart(existing, original);
    this.assertProductLayers(existing, [original]);
    this.active.add(projectId);
    let snapshot: Project;
    try {
      snapshot = await this.store.update(projectId, (project) => {
        const asset = project.assets.find((item) => item.id === assetId)!;
        if (customPrompt) {
          if (this.effectiveStrategy(project, asset) === 'strict') {
            asset.prompt = buildBackgroundPrompt(asset, project.brief, project.creativePlan?.designDna, customPrompt);
            asset.promptKind = 'background';
          } else {
            asset.prompt = buildAssetPrompt(asset.kind, asset.role, project.brief, customPrompt);
            asset.promptKind = 'creative';
          }
        }
        this.resetForGeneration(asset);
        asset.status = 'generating';
        project.status = 'generating';
        delete project.error;
        delete project.review;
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
    const call = this.planCall(project, asset);
    if (call.willCall && call.allowed) {
      await this.store.update(projectId, (latest) => {
        const target = latest.assets.find((item) => item.id === assetId)!;
        this.countCall(latest, target);
      });
    }
    const allowModel = !call.willCall || call.allowed;
    try {
      const result = await this.render(project, asset, allowModel);
      await this.store.update(projectId, (latest) => {
        const target = latest.assets.find((item) => item.id === assetId)!;
        this.applyResult(target, result);
        this.markHeroAnchor(latest, target);
        latest.usage ??= { imageCalls: 0, successfulImages: 0, visionCalls: 0, totalTokens: 0 };
        latest.usage.successfulImages += 1;
        latest.progress = Math.round((latest.assets.filter((item) => item.status === 'completed').length / latest.assets.length) * 100);
        latest.status = latest.assets.every((item) => item.status === 'completed' || item.locked) ? 'completed' : 'draft';
        delete latest.error;
      });
      this.active.delete(projectId);
      await reviewProject(this.store, this.config(), projectId, { assetIds: [assetId], auto: true }).catch((error) => {
        console.warn('[review] 自动审稿失败：', error instanceof Error ? error.message : error);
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

  /** 本地重排：优先复用已保存的 AI 空背景，只重新合成商品层与文字，不请求图像模型。 */
  async relayout(projectId: string, assetId: string, override: LayoutOverride): Promise<Project> {
    const project = await this.store.get(projectId);
    if (this.active.has(projectId)) throw new ConflictError('该项目正在生成，请稍后再调整排版');
    const asset = project.assets.find((item) => item.id === assetId);
    if (!asset) throw new NotFoundError('素材不存在');
    if (asset.locked) throw new ConflictError('该素材已锁定，请先解锁再调整排版');
    if (this.effectiveStrategy(project, asset) === 'ai-creative') {
      throw new ConflictError('AI 创意图不支持本地重排；请先切回「严格一致」并重新生成。');
    }
    const diskBackground = this.store.backgroundDiskPath(project.id, asset.id);
    const aiBackgroundPath = asset.background && existsSync(diskBackground) ? diskBackground : undefined;
    const customDisk = this.store.customBackgroundDiskPath(project.id, asset.id);
    const customPath = asset.customBackground && existsSync(customDisk) ? customDisk : undefined;
    const backgroundPath = customPath ?? aiBackgroundPath;
    const text = this.defaultText(project, asset);
    const result = await renderOfflineAsset({
      productPath: this.productPath(project, asset),
      outputPath: this.store.assetPath(project.id, asset.id),
      asset,
      brief: project.brief,
      headline: text.headline,
      subline: text.subline,
      layoutOverride: this.whiteLayoutOverride(asset, override),
      designDna: project.creativePlan?.designDna,
      backgroundPath,
    });
    return this.store.update(projectId, (latest) => {
      recordHistory(latest, 'relayout-asset', '调整单张素材排版');
      const target = latest.assets.find((item) => item.id === assetId)!;
      target.layout = result.layout;
      target.status = 'completed';
      latest.usage ??= { imageCalls: 0, successfulImages: 0, visionCalls: 0, totalTokens: 0 };
      latest.usage.successfulImages += 1;
      target.provider = customPath ? 'sharp-custom-bg' : 'sharp-local';
      delete target.aiCreative;
      delete target.error;
      delete target.review;
      delete latest.review;
      if (!aiBackgroundPath) {
        delete target.background;
        delete target.model;
        delete target.usage;
      }
      if (latest.status !== 'generating') {
        latest.status = latest.assets.every((item) => item.status === 'completed' || item.locked) ? 'completed' : 'draft';
      }
    });
  }

  async patchAsset(projectId: string, assetId: string, patch: { locked?: boolean; strategy?: AssetStrategy | null }): Promise<Project> {
    const project = await this.store.get(projectId);
    if (this.active.has(projectId)) throw new ConflictError('该项目正在生成，请稍后再修改素材设置');
    if (!project.assets.some((item) => item.id === assetId)) throw new NotFoundError('素材不存在');
    if (patch.strategy === 'ai-creative' && project.generationMode === 'offline') {
      throw new BadRequestError('当前项目使用离线合成，不能把素材设为「AI 自主」；请新建项目时选择智能选择或 AI 图像生成。');
    }
    return this.store.update(projectId, (latest) => {
      const target = latest.assets.find((item) => item.id === assetId)!;
      if (patch.locked !== undefined) {
        if (patch.locked) target.locked = true; else delete target.locked;
      }
      if (patch.strategy !== undefined) {
        const before = target.strategy ?? latest.consistencyMode;
        if (patch.strategy) target.strategy = patch.strategy; else delete target.strategy;
        const after = target.strategy ?? latest.consistencyMode;
        if (before !== after) {
          delete target.review;
          delete latest.review;
        }
      }
    });
  }

  async deleteProject(projectId: string): Promise<void> {
    if (this.active.has(projectId)) throw new ConflictError('该项目正在生成，请完成后再删除');
    await this.store.delete(projectId);
  }

  async regenerateCopy(projectId: string): Promise<Project> {
    const project = await this.store.get(projectId);
    if (project.lockedFields.some((field) => ['copy', 'title', 'subline'].includes(field))) throw new ConflictError('文案相关字段已锁定，请先解锁再重新生成');
    if (this.active.has(projectId)) throw new ConflictError('该项目正在生成，请稍后重试');
    this.active.add(projectId);
    try {
      const copy = await this.makeCopy(project);
      return await this.store.update(projectId, (latest) => {
        recordHistory(latest, 'regenerate-copy', '重新生成商品文案');
        latest.copy = copy;
      });
    } finally {
      this.active.delete(projectId);
    }
  }
}
