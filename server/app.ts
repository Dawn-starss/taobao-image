import archiver from 'archiver';
import express, { type NextFunction, type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { ZodError } from 'zod';
import { readFileSync, writeFileSync, existsSync as fsExistsSync } from 'node:fs';
import { getRuntimeConfig, type RuntimeConfig } from './config.ts';
import { AiNotConfiguredError, BadRequestError, ConflictError } from './errors.ts';
import { GenerationService } from './generation.ts';
import { assetPatchSchema, assetPlanSchema, automationModeSchema, compositeCreateSchema, compositePatchSchema, consistencyModeSchema, createBriefSchema, firstValidationMessage, freeformRequestSchema, generationModeSchema, layoutOverrideSchema, localSegmentationSchema, patchProjectSchema, planApplySchema, planRequestSchema, promptGroupSaveSchema, regenerateAssetSchema, reviewRequestSchema, storyboardCreateSchema } from './schemas.ts';
import { applyPlan, planProject, recentCreativePlans } from './creative.ts';
import { autoSkuMask, confirmSkuMask, maskFile, productLayerFile, saveSkuMask } from './masks.ts';
import { customBackgroundFile, removeCustomBackground, saveCustomBackground } from './backgrounds.ts';
import { createComposite, removeComposite, updateComposite } from './composite.ts';
import { buildRiskReport, buildUsageRecord } from './delivery.ts';
import { applyProjectStructure, resolveSkuSource } from './project.ts';
import { addStoryboard, recordHistory, removeStoryboard, restoreHistory } from './editing.ts';
import { analyzeProductPixels } from './analysis.ts'
import { segmentProductLocally } from './segmentation.ts';
import { prepareProject } from './preparation.ts';
import { reviewProject } from './review.ts';
import { listPromptGroups, updatePromptGroup } from './promptGroups.ts';
import { NotFoundError, ProjectStore } from './store.ts';
import type { Project, SkuMaskKind, SkuMaskSource } from './types.ts';
import { ARK_INPUT_MIMES, ARK_PROMPT_CHAR_LIMIT, ASPECT_RATIOS, modelCapabilities } from './ark.ts';
import { FREEFORM_INPUT_LIMITS, generateFreeform, listFreeformHistory, removeFreeform } from './freeform.ts';

export interface AppOptions {
  dataRoot?: string;
  runtimeConfig?: () => RuntimeConfig;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 8, fileSize: 10 * 1024 * 1024, fields: 8 },
  fileFilter: (_req, file, callback) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
      callback(new BadRequestError('仅支持 JPG、PNG、WebP 图片'));
    } else {
      callback(null, true);
    }
  },
});

// 自由创作允许更多参考图与更大的单图（方舟硬上限 14 张 / 30MB）。
const freeformUpload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 14, fileSize: 30 * 1024 * 1024, fields: 20 },
  fileFilter: (_req, file, callback) => {
    if (!ARK_INPUT_MIMES.includes(file.mimetype.toLowerCase())) {
      callback(new BadRequestError('参考图仅支持 JPG、PNG、WebP、BMP、TIFF、GIF 等常见格式'));
    } else {
      callback(null, true);
    }
  },
});

function parseBrief(raw: unknown) {
  if (typeof raw !== 'string') throw new BadRequestError('brief 字段必须是 JSON 字符串');
  try {
    return createBriefSchema.parse(JSON.parse(raw));
  } catch (error) {
    if (error instanceof ZodError) throw error;
    throw new BadRequestError('brief 字段不是有效的 JSON 字符串');
  }
}

function parseAssetPlan(raw: unknown) {
  if (typeof raw !== 'string') throw new BadRequestError('assetPlan 字段必须是 JSON 字符串');
  try {
    return assetPlanSchema.parse(JSON.parse(raw));
  } catch (error) {
    if (error instanceof ZodError) throw error;
    throw new BadRequestError('assetPlan 字段不是有效的 JSON 字符串');
  }
}

function assertNotGenerating(project: Project): void {
  if (project.status === 'generating') throw new ConflictError('项目正在生成，请完成后再编辑');
}

function copyAsText(project: Project): string {
  const copy = project.copy;
  if (!copy) return '尚未生成文案。\n';
  return [
    `《${project.name}》上架文案`,
    '',
    '一、标题备选',
    ...copy.titles.map((title, index) => `${index + 1}. ${title}`),
    `当前选用：${copy.selectedTitle}`,
    '',
    '二、核心卖点',
    ...copy.sellingPoints.flatMap((point) => [`【${point.title}】`, point.description, '']),
    '三、详情文案',
    ...copy.detailSections.flatMap((section) => [`【${section.heading}】`, section.body, '']),
    '四、关键词',
    copy.keywords.join(' / '),
    '',
    '五、SKU 建议（请按实际库存修改）',
    ...copy.skuSuggestions.map((sku) => `- ${sku}`),
    '',
    '提示：文案中的规格与服务说明需结合实际商品及店铺规则确认。',
  ].join('\n');
}

export function createApp(options: AppOptions = {}) {
  const dataRoot = path.resolve(options.dataRoot ?? process.env.DATA_DIR ?? path.join(process.cwd(), 'data'));
  const config = options.runtimeConfig ?? getRuntimeConfig;
  const store = new ProjectStore(dataRoot);
  const generation = new GenerationService(store, config);
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  const shutdownToken = process.env.LISTING_STUDIO_SHUTDOWN_TOKEN?.trim();
  let shutdownRequested = false;
  app.post('/api/shutdown', (req, res) => {
    const remote = req.socket.remoteAddress ?? '';
    const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
    const supplied = req.get('X-Listing-Studio-Shutdown');
    if (!loopback || !shutdownToken || supplied !== shutdownToken) {
      return res.status(403).json({ error: '只有本机启动器可以关闭应用' });
    }
    if (shutdownRequested) return res.status(202).json({ ok: true, stopping: true });
    shutdownRequested = true;
    res.json({ ok: true, stopping: true });
    setImmediate(() => app.emit('shutdown'));
  });

  app.get('/api/health', (_req, res) => {
    const current = config();
    res.json({
      ok: true,
      aiConfigured: current.aiConfigured,
      textConfigured: current.textConfigured,
      visionConfigured: current.visionConfigured,
      imageBudget: current.imageBudget,
      mode: current.aiConfigured ? 'ai' : 'offline',
    });
  });

  app.get('/api/projects', async (_req, res) => {
    res.json(await store.list());
  });

  app.post('/api/projects', upload.array('images', 8), async (req, res, next) => {
    try {
      const brief = parseBrief(req.body.brief);
      const generationMode = generationModeSchema.parse(req.body.generationMode || 'auto');
      const automationMode = automationModeSchema.parse(req.body.automationMode || 'one-click');
      const consistencyMode = consistencyModeSchema.parse(req.body.consistencyMode || 'strict');
      if (consistencyMode === 'ai-creative' && !config().aiConfigured) {
        throw new BadRequestError('AI 自主模式需要先配置图像生成模型；否则请选择严格一致或离线合成，不能静默降级。');
      }
      const assetPlan = req.body.assetPlan ? parseAssetPlan(req.body.assetPlan) : undefined;
      const files = (req.files ?? []) as Express.Multer.File[];
      const project = await store.create({ files, brief, generationMode, assetPlan, automationMode, consistencyMode });
      res.status(201).json(project);
    } catch (error) {
      if (error instanceof ZodError || error instanceof BadRequestError) return next(error);
      next(new BadRequestError(error instanceof Error ? error.message : '项目创建失败'));
    }
  });

  app.get('/api/projects/:id', async (req, res) => {
    res.json(await store.get(req.params.id));
  });

  app.patch('/api/projects/:id', async (req, res) => {
    const patch = patchProjectSchema.parse(req.body);
    const changesStructure = patch.skus !== undefined || patch.heroSkuId !== undefined
      || patch.assetPlan !== undefined || patch.sizes !== undefined || patch.customStoryboards !== undefined;
    if (changesStructure) {
      const current = await store.get(req.params.id);
      if (current.status === 'generating') throw new ConflictError('项目正在生成，不能调整 SKU、分镜或素材数量');
    }
    res.json(await store.update(req.params.id, (project) => {
      const editedFields = ['name', 'brief', 'copy', 'skus', 'heroSkuId', 'assetPlan', 'sizes', 'customStoryboards']
        .filter((field) => patch[field as keyof typeof patch] !== undefined)
      if (editedFields.length) recordHistory(project, 'update-project', '更新字段：' + editedFields.join('、'))
      if (patch.name !== undefined) project.name = patch.name;
      if (patch.brief !== undefined) project.brief = patch.brief;
      if (patch.copy !== undefined) project.copy = patch.copy;
      if (patch.automationMode !== undefined) project.automationMode = patch.automationMode;
      if (patch.lockedFields !== undefined) project.lockedFields = [...new Set(patch.lockedFields)];
      if (patch.consistencyMode !== undefined) {
        if (patch.consistencyMode === 'ai-creative' && project.generationMode === 'offline') {
          throw new BadRequestError('当前项目使用离线合成，不能切到「AI 自主」；请新建项目时选择智能选择或 AI 图像生成。');
        }
        if (patch.consistencyMode === 'ai-creative' && !config().aiConfigured) {
          throw new BadRequestError('AI 自主模式需要先配置图像生成模型；否则请选择严格一致或离线合成，不能静默降级。');
        }
        project.consistencyMode = patch.consistencyMode;
      }
      if (changesStructure) applyProjectStructure(project, {
        skus: patch.skus,
        heroSkuId: patch.heroSkuId,
        assetPlan: patch.assetPlan,
        sizes: patch.sizes,
        customStoryboards: patch.customStoryboards,
      });
    }));
  });

  app.post('/api/projects/:id/prepare', async (req, res) => {
    res.json(await prepareProject(store, req.params.id));
  });

  app.post('/api/projects/:id/analysis', async (req, res) => {
    const project = await store.get(req.params.id);
    assertNotGenerating(project);
    const analysis: NonNullable<Project['analysis']> = {};
    for (const source of project.sourceImages) {
      analysis[source.id] = await analyzeProductPixels(source, store.sourcePath(project, source));
    }
    res.json(await store.update(req.params.id, (latest) => {
      assertNotGenerating(latest);
      latest.analysis = analysis;
      return latest;
    }));
  });

  app.post('/api/projects/:id/storyboards', async (req, res) => {
    const body = storyboardCreateSchema.parse(req.body ?? {});
    res.status(201).json(await store.update(req.params.id, (project) => {
      assertNotGenerating(project);
      addStoryboard(project, body);
      return project;
    }));
  });

  app.delete('/api/projects/:id/storyboards/:storyboardId', async (req, res) => {
    res.json(await store.update(req.params.id, (project) => {
      assertNotGenerating(project);
      removeStoryboard(project, req.params.storyboardId);
      return project;
    }));
  });

  app.post('/api/projects/:id/history/:historyId/restore', async (req, res) => {
    res.json(await store.update(req.params.id, (project) => {
      assertNotGenerating(project);
      restoreHistory(project, req.params.historyId);
      return project;
    }));
  });

  app.post('/api/projects/:id/generate', async (req, res) => {
    res.status(202).json(await generation.startAll(req.params.id));
  });

  app.post('/api/projects/:id/assets/:assetId/regenerate', async (req, res) => {
    const body = regenerateAssetSchema.parse(req.body ?? {});
    res.status(202).json(await generation.startAsset(req.params.id, req.params.assetId, body.prompt));
  });

  app.post('/api/projects/:id/copy/regenerate', async (req, res) => {
    res.json(await generation.regenerateCopy(req.params.id));
  });

  // 阶段三：创意方案（设计 DNA、主推款、分镜、文案）与能力检测。
  app.get('/api/projects/:id/creative/capabilities', async (req, res) => {
    await store.get(req.params.id);
    const current = config();
    res.json({ textAi: current.textConfigured, visionAi: current.visionConfigured, imageAi: current.aiConfigured });
  });

  app.post('/api/projects/:id/creative/plan', async (req, res) => {
    const body = planRequestSchema.parse(req.body ?? {});
    const project = await store.get(req.params.id);
    if (project.status === 'generating') throw new ConflictError('项目正在生成，请稍后再生成创意方案');
    const recentPlans = recentCreativePlans(await store.list(), project.id, 10);
    const plan = await planProject(project, config(), { request: body.request, useTextAi: body.useTextAi, recentPlans });
    res.json(await store.update(req.params.id, (latest) => {
      latest.creativePlan = plan;
      if (body.request !== undefined) latest.brief.request = body.request;
    }));
  });

  app.post('/api/projects/:id/creative/apply', async (req, res) => {
    planApplySchema.parse(req.body ?? {});
    const project = await store.get(req.params.id);
    if (project.status === 'generating') throw new ConflictError('项目正在生成，请稍后再应用创意方案');
    if (!project.creativePlan) throw new BadRequestError('尚未生成创意方案，请先生成方案');
    const plan = project.creativePlan;
    res.json(await store.update(req.params.id, (latest) => {
      recordHistory(latest, 'apply-creative-plan', '应用创意方案');
      applyPlan(latest, plan);
      return latest;
    }));
  });

  // 提示词按主图/详情/SKU 分组保存，只改提示词，不触发图片生成。
  app.get('/api/projects/:id/prompt-groups', async (req, res) => {
    res.json(listPromptGroups(await store.get(req.params.id)));
  });

  app.patch('/api/projects/:id/prompt-groups/:groupId', async (req, res) => {
    const body = promptGroupSaveSchema.parse(req.body ?? {});
    const project = await store.get(req.params.id);
    if (project.status === 'generating') throw new ConflictError('项目正在生成，请稍后再修改提示词');
    res.json(await store.update(req.params.id, (latest) => {
      recordHistory(latest, 'update-prompt-group', '修改提示词组');
      updatePromptGroup(latest, req.params.groupId, body.prompts);
      return latest;
    }));
  });

  // 阶段五：视觉审稿。未配置视觉模型时退回本地结构检查，不会伪造“通过”。
  app.post('/api/projects/:id/review', async (req, res) => {
    const body = reviewRequestSchema.parse(req.body ?? {});
    res.json(await reviewProject(store, config(), req.params.id, { assetIds: body.assetIds, auto: body.auto }));
  });

  // 阶段二：SKU 蒙版与不可变商品层。蒙版为 PNG（白=保留，黑=透明），不走 JSON。
  app.post('/api/projects/:id/skus/:skuId/mask/auto', async (req, res) => {
    res.json(await autoSkuMask(store, req.params.id, req.params.skuId));
  });

  // 可选高级本地分割：只调用本机已安装的 rembg/BiRefNet/SAM，绝不联网下载权重。
  app.post('/api/projects/:id/skus/:skuId/mask/local-segment', async (req, res) => {
    const body = localSegmentationSchema.parse(req.body ?? {});
    const project = await store.get(req.params.id);
    const sku = project.skus.find(item => item.id === req.params.skuId);
    if (!sku) throw new NotFoundError('SKU 不存在');
    if (project.status === 'generating') throw new ConflictError('项目正在生成，请稍后再编辑蒙版');
    const source = resolveSkuSource(project, sku);
    const maskDiskPath = store.maskDiskPath(project.id, sku.id);
    const existingMaskPath = body.mergeExisting && sku.maskPath && fsExistsSync(maskDiskPath) ? maskDiskPath : undefined;
    res.json(await segmentProductLocally(store.sourcePath(project, source), {
      method: body.method,
      points: body.points,
      box: body.box,
      mergeExisting: body.mergeExisting,
      existingMaskPath,
    }));
  });

  app.put('/api/projects/:id/skus/:skuId/mask', express.raw({ type: 'image/png', limit: '25mb' }), async (req, res) => {
    const body = req.body;
    if (!Buffer.isBuffer(body) || body.length === 0) throw new BadRequestError('请上传 PNG 格式的蒙版');
    const allowedKinds: SkuMaskKind[] = ['alpha', 'white-background', 'auto-edge', 'local-rembg', 'local-birefnet', 'local-sam'];
    const rawKind = req.get('X-Mask-Kind');
    const rawSource = req.get('X-Mask-Source');
    const allowedSources: SkuMaskSource[] = ['auto', 'manual', 'local-model'];
    const metadata = {
      ...(rawKind && allowedKinds.includes(rawKind as SkuMaskKind) ? { kind: rawKind as SkuMaskKind } : {}),
      ...(rawSource && allowedSources.includes(rawSource as SkuMaskSource) ? { source: rawSource as SkuMaskSource } : { source: 'manual' as const }),
    };
    res.json(await saveSkuMask(store, req.params.id, req.params.skuId, body, metadata));
  });

  app.post('/api/projects/:id/skus/:skuId/mask/confirm', async (req, res) => {
    res.json(await confirmSkuMask(store, req.params.id, req.params.skuId));
  });

  app.get('/api/projects/:id/skus/:skuId/mask.png', async (req, res) => {
    const project = await store.get(req.params.id);
    res.setHeader('Cache-Control', 'no-store');
    res.type('png').sendFile(maskFile(store, project, req.params.skuId));
  });

  app.get('/api/projects/:id/skus/:skuId/product-layer.png', async (req, res) => {
    const project = await store.get(req.params.id);
    res.setHeader('Cache-Control', 'no-store');
    res.type('png').sendFile(productLayerFile(store, project, req.params.skuId));
  });

  app.patch('/api/projects/:id/assets/:assetId', async (req, res) => {
    const body = assetPatchSchema.parse(req.body ?? {});
    res.json(await generation.patchAsset(req.params.id, req.params.assetId, { locked: body.locked, strategy: body.strategy }));
  });

  // 本地重排：只重合成文字、背景与位置，不调用任何图像模型。
  app.post('/api/projects/:id/assets/:assetId/relayout', async (req, res) => {
    const override = layoutOverrideSchema.parse(req.body ?? {});
    res.json(await generation.relayout(req.params.id, req.params.assetId, override));
  });


  // 自定义背景：只是本地裁切与存储，不调用图像模型；前端随后调用本地重排。
  app.post('/api/projects/:id/assets/:assetId/background', express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '25mb' }), async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new BadRequestError('请上传 JPG、PNG 或 WebP 背景图');
    await saveCustomBackground(store, req.params.id, req.params.assetId, req.body);
    res.json(await store.get(req.params.id));
  });

  app.delete('/api/projects/:id/assets/:assetId/background', async (req, res) => {
    await removeCustomBackground(store, req.params.id, req.params.assetId);
    res.json(await store.get(req.params.id));
  });

  app.get('/api/projects/:id/assets/:assetId/background.jpg', async (req, res) => {
    const project = await store.get(req.params.id);
    res.setHeader('Cache-Control', 'no-store');
    res.type('jpeg').sendFile(customBackgroundFile(store, project, req.params.assetId));
  });

  // 合体图必须由用户显式选择至少两个已确认商品层的 SKU，只进入公共素材库。
  app.post('/api/projects/:id/composites', async (req, res) => {
    const body = compositeCreateSchema.parse(req.body ?? {});
    res.json(await createComposite(store, req.params.id, body));
  });

  app.patch('/api/projects/:id/composites/:compositeId', async (req, res) => {
    const body = compositePatchSchema.parse(req.body ?? {});
    res.json(await updateComposite(store, req.params.id, req.params.compositeId, body));
  });

  app.delete('/api/projects/:id/composites/:compositeId', async (req, res) => {
    await removeComposite(store, req.params.id, req.params.compositeId);
    res.status(204).end();
  });

  app.get('/api/projects/:id/export.zip', async (req, res, next) => {
    const project = await store.get(req.params.id);
    res.status(200);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="listing-${project.id}.zip"`);
    const archive = archiver('zip', { zlib: { level: 9 } });
    archive.on('error', next);
    archive.pipe(res);
    for (const asset of project.assets.filter((item) => item.status === 'completed')) {
      const filename = store.assetPath(project.id, asset.id);
      if (existsSync(filename)) archive.file(filename, { name: `assets/${asset.kind}/${asset.name}` });
    }
    for (const composite of project.composites) {
      const filename = store.compositeDiskPath(project.id, composite.id);
      if (existsSync(filename)) archive.file(filename, { name: 'composites/' + composite.id + '.jpg' });
    }
    archive.append(JSON.stringify(project, null, 2), { name: 'listing.json' });
    archive.append(copyAsText(project), { name: '上架文案.txt' });
    archive.append(JSON.stringify(buildUsageRecord(project), null, 2), { name: '用量记录.json' });
    archive.append(buildRiskReport(project), { name: '风险说明.txt' });
    const aiAssets = project.assets.filter((asset) => asset.aiCreative);
    if (aiAssets.length) {
      archive.append([
        'AI 创意图说明',
        '以下素材的商品像素由图像生成模型参与重绘，不是「严格一致」原图合成；发布前请逐张核对商品外形、颜色、材质、数量与配件。',
        '',
        ...aiAssets.map((asset) => '- ' + asset.name + '：角色「' + asset.role + '」，策略 AI 自主，模型 ' + (asset.model || '未记录')),
      ].join('\n'), { name: 'AI创意图说明.txt' });
    }
    const backgroundAssets = project.assets.filter((asset) => asset.background && !asset.aiCreative);
    if (backgroundAssets.length) {
      archive.append([
        'AI 空背景说明',
        '以下素材中只有背景由图像模型生成；商品像素来自你的原图或已确认的不可变商品层，文字与版式由本地合成，没有交给模型重画。',
        '',
        ...backgroundAssets.map((asset) => '- ' + asset.name + '：模型 ' + (asset.background?.model || '未记录')
          + '，背景尺寸 ' + (asset.background?.size || '未记录')
          + '，参考图 ' + (asset.request?.referenceCount ?? 0) + ' 张'),
      ].join('\n'), { name: 'AI空背景说明.txt' });
    }
    archive.append([
      '上架素材包',
      `项目：${project.name}`,
      `导出时间：${new Date().toISOString()}`,
      '',
      '目录说明：',
      `- assets/main：${project.assets.filter((asset) => asset.kind === 'main').length} 张 800x800 JPG 主图`,
      `- assets/detail：${project.assets.filter((asset) => asset.kind === 'detail').length} 张 750x1000 JPG 详情图`,
      `- assets/sku：${project.assets.filter((asset) => asset.kind === 'sku').length} 张 800x800 JPG SKU 图`,
      `- composites：${project.composites.length} 张多 SKU 合体图（仅公共素材库，不替换上架素材）`,
      '- listing.json：项目、素材与文案结构化数据',
      '- 上架文案.txt：可直接编辑的文案',
      '- 风险说明.txt：AI 参与范围、待确认事实与发布前核对项',
      '- 用量记录.json：项目与素材的模型、请求、审稿与合体记录',
      '',
      '发布前请核对商品规格、图片与店铺服务说明。',
    ].join('\n'), { name: 'README.txt' });
    await archive.finalize();
  });

  app.delete('/api/projects/:id', async (req, res) => {
    await generation.deleteProject(req.params.id);
    res.status(204).end();
  });

  const settingsFile = path.join(dataRoot, 'settings.json');
  const defaultSettings = { imageApiBaseUrl: '', imageApiKey: '', imageModel: '', textApiBaseUrl: '', textApiKey: '', textModel: '', visionModel: '', generationMode: 'auto' as const };

  function readSettings() {
    try {
      if (fsExistsSync(settingsFile)) return { ...defaultSettings, ...JSON.parse(readFileSync(settingsFile, 'utf-8')) };
    } catch { /* ignore */ }
    return { ...defaultSettings };
  }

  function applySettingsToEnv(settings: Record<string, string>) {
    const apiKey = settings.imageApiKey || settings.textApiKey || '';
    const baseUrl = settings.imageApiBaseUrl || settings.textApiBaseUrl || '';
    const imageModel = settings.imageModel || '';
    const textModel = settings.textModel || '';
    const visionModel = settings.visionModel || '';
    const setOrClear = (envKey: string, value: string) => {
      if (value) process.env[envKey] = value;
      else delete process.env[envKey];
    };
    setOrClear('AI_API_KEY', apiKey);
    setOrClear('AI_BASE_URL', baseUrl);
    setOrClear('AI_IMAGE_MODEL', imageModel);
    setOrClear('AI_TEXT_MODEL', textModel);
    setOrClear('AI_VISION_MODEL', visionModel);
  }

  app.get('/api/settings', (_req, res) => {
    const s = readSettings();
    res.json({ ...s, imageApiKey: s.imageApiKey ? '••••••••' : '', textApiKey: s.textApiKey ? '••••••••' : '' });
  });

  app.put('/api/settings', (req, res) => {
    const body = req.body ?? {};
    const current = readSettings();
    const next = { ...current };
    const textFields = ['imageApiBaseUrl','imageModel','textApiBaseUrl','textModel','visionModel','generationMode'] as const;
    for (const f of textFields) { if (typeof body[f] === 'string') next[f] = body[f]; }
    if (typeof body.imageApiKey === 'string' && !body.imageApiKey.startsWith('•••')) next.imageApiKey = body.imageApiKey;
    if (typeof body.textApiKey === 'string' && !body.textApiKey.startsWith('•••')) next.textApiKey = body.textApiKey;
    writeFileSync(settingsFile, JSON.stringify(next, null, 2));
    applySettingsToEnv(next as Record<string, string>);
    res.json({ ok: true });
  });

  // 只有设置文件里实际写过的字段才覆盖环境变量；否则首次启动会把 .env / 启动器注入的配置清空。
  function applyStoredSettings() {
    if (!fsExistsSync(settingsFile)) return;
    let stored: Record<string, unknown>;
    try {
      stored = JSON.parse(readFileSync(settingsFile, 'utf-8')) as Record<string, unknown>;
    } catch {
      return;
    }
    const has = (key: string) => Object.prototype.hasOwnProperty.call(stored, key);
    const text = (key: string) => (typeof stored[key] === 'string' ? stored[key] as string : '');
    const setOrClear = (envKey: string, value: string) => {
      if (value) process.env[envKey] = value;
      else delete process.env[envKey];
    };
    if (has('imageApiKey') || has('textApiKey')) setOrClear('AI_API_KEY', text('imageApiKey') || text('textApiKey'));
    if (has('imageApiBaseUrl') || has('textApiBaseUrl')) setOrClear('AI_BASE_URL', text('imageApiBaseUrl') || text('textApiBaseUrl'));
    if (has('imageModel')) setOrClear('AI_IMAGE_MODEL', text('imageModel'));
    if (has('textModel')) setOrClear('AI_TEXT_MODEL', text('textModel'));
    if (has('visionModel')) setOrClear('AI_VISION_MODEL', text('visionModel'));
  }

  applyStoredSettings();

  app.get('/api/magpie/probe', async (req, res) => {
    const rawBase = typeof req.query.baseUrl === 'string' && req.query.baseUrl.trim()
      ? req.query.baseUrl.trim().replace(/\/+$/, '')
      : 'http://127.0.0.1:3425/v1';
    const root = rawBase.replace(/\/v1$/, '');
    const headers = { Authorization: 'Bearer magpie-listing-studio' };
    const getJson = async (url: string): Promise<Record<string, unknown>> => {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error(`网关返回 ${response.status}`);
      return response.json() as Promise<Record<string, unknown>>;
    };
    try {
      const hello = await getJson(root + '/api/hello').catch((): Record<string, unknown> => ({}));
      const [chat, image] = await Promise.all([
        getJson(root + '/v1/models'),
        getJson(root + '/v1/models?kind=image').catch(() => ({ data: [] })),
      ]);
      const ids = (value: unknown): string[] => Array.isArray(value)
        ? value.map((model) => typeof model === 'object' && model && 'id' in model ? String((model as { id: unknown }).id) : '').filter(Boolean)
        : [];
      res.json({
        online: true,
        version: typeof hello.version === 'string' ? hello.version : '未知版本',
        baseUrl: rawBase,
        chatModels: ids(chat.data),
        imageModels: ids(image.data),
      });
    } catch (error) {
      res.json({ online: false, baseUrl: rawBase, chatModels: [], imageModels: [], error: error instanceof Error ? error.message : '无法连接网关' });
    }
  });

  // 「自由创作」：独立于淘宝上架的通用图像生成，参数按当前 Seedream 模型能力动态开放。
  const freeformDir = path.join(dataRoot, "freeform");

  app.get("/api/freeform/capabilities", (_req, res) => {
    const current = config();
    const model = current.imageModel;
    res.json({
      model,
      configured: current.aiConfigured,
      capabilities: modelCapabilities(model),
      aspectRatios: ASPECT_RATIOS,
      promptCharLimit: ARK_PROMPT_CHAR_LIMIT,
      inputLimits: FREEFORM_INPUT_LIMITS,
      supportedMimes: ARK_INPUT_MIMES,
    });
  });

  app.post("/api/freeform/generate", freeformUpload.array("references", 14), async (req, res, next) => {
    try {
      const raw = req.body ?? {};
      const input = freeformRequestSchema.parse({
        prompt: String(raw.prompt ?? ""),
        model: raw.model ? String(raw.model) : undefined,
        sizeMode: raw.sizeMode === "exact" ? "exact" : "tier",
        tier: raw.tier ? String(raw.tier) : undefined,
        aspectRatio: raw.aspectRatio ? String(raw.aspectRatio) : undefined,
        exactWidth: raw.exactWidth ? Number(raw.exactWidth) : undefined,
        exactHeight: raw.exactHeight ? Number(raw.exactHeight) : undefined,
        optimizeMode: raw.optimizeMode === "fast" ? "fast" : "standard",
        groupImages: raw.groupImages === "true" || raw.groupImages === true,
        maxImages: raw.maxImages ? Number(raw.maxImages) : 4,
        watermark: raw.watermark === "true" || raw.watermark === true,
      });
      const files = (req.files ?? []) as Express.Multer.File[];
      const result = await generateFreeform(input, config(), freeformDir, files);
      res.status(201).json(result);
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/freeform/history", async (_req, res, next) => {
    try {
      res.json(await listFreeformHistory(freeformDir));
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/freeform/:id", async (req, res, next) => {
    try {
      await removeFreeform(freeformDir, req.params.id);
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });
  app.use('/api', (_req, res) => res.status(404).json({ error: '接口不存在' }));
  app.use('/data', express.static(dataRoot, { fallthrough: true, index: false }));
  app.use('/data', (_req, res) => res.status(404).json({ error: '文件不存在' }));

  const dist = path.resolve(process.cwd(), 'dist');
  if (existsSync(dist)) {
    app.use(express.static(dist));
    app.get(/^(?!\/(?:api|data)(?:\/|$)).*/, (_req, res) => {
      res.sendFile(path.join(dist, 'index.html'));
    });
  }

  app.use((_req, res) => res.status(404).json({ error: '资源不存在' }));

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;
    let status = 500;
    let message = '服务器内部错误';
    if (error instanceof ZodError) {
      status = 400;
      message = firstValidationMessage(error);
    } else if (error instanceof NotFoundError) {
      status = 404;
      message = error.message;
    } else if (error instanceof ConflictError || error instanceof AiNotConfiguredError) {
      status = 409;
      message = error.message;
    } else if (error instanceof BadRequestError || error instanceof multer.MulterError || (error instanceof SyntaxError && 'body' in error)) {
      status = 400;
      message = error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE'
        ? '每张图片不能超过 10MB'
        : error instanceof multer.MulterError && error.code === 'LIMIT_FILE_COUNT'
          ? '最多上传 8 张图片'
          : error instanceof Error ? error.message : '请求格式错误';
    } else if (error instanceof Error) {
      message = error.message;
    }
    res.status(status).json({ error: message });
  });

  return app;
}
