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
import { assetPatchSchema, assetPlanSchema, automationModeSchema, consistencyModeSchema, createBriefSchema, firstValidationMessage, freeformRequestSchema, generationModeSchema, layoutOverrideSchema, patchProjectSchema, planApplySchema, planRequestSchema, regenerateAssetSchema } from './schemas.ts';
import { applyPlan, planProject } from './creative.ts';
import { autoSkuMask, confirmSkuMask, maskFile, productLayerFile, saveSkuMask } from './masks.ts';
import { applyProjectStructure } from './project.ts';
import { NotFoundError, ProjectStore } from './store.ts';
import type { Project } from './types.ts';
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
    const changesStructure = patch.skus !== undefined || patch.heroSkuId !== undefined || patch.assetPlan !== undefined;
    if (changesStructure) {
      const current = await store.get(req.params.id);
      if (current.status === 'generating') throw new ConflictError('项目正在生成，不能调整 SKU 或素材数量');
    }
    res.json(await store.update(req.params.id, (project) => {
      if (patch.name !== undefined) project.name = patch.name;
      if (patch.brief !== undefined) project.brief = patch.brief;
      if (patch.copy !== undefined) project.copy = patch.copy;
      if (patch.automationMode !== undefined) project.automationMode = patch.automationMode;
      if (patch.consistencyMode !== undefined) {
        if (patch.consistencyMode === 'ai-creative' && !config().aiConfigured) {
          throw new BadRequestError('AI 自主模式需要先配置图像生成模型；否则请选择严格一致或离线合成，不能静默降级。');
        }
        project.consistencyMode = patch.consistencyMode;
      }
      if (changesStructure) applyProjectStructure(project, {
        skus: patch.skus,
        heroSkuId: patch.heroSkuId,
        assetPlan: patch.assetPlan,
      });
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
    const plan = await planProject(project, config(), { request: body.request, useTextAi: body.useTextAi });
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
    res.json(await store.update(req.params.id, (latest) => applyPlan(latest, plan)));
  });

  // 阶段二：SKU 蒙版与不可变商品层。蒙版为 PNG（白=保留，黑=透明），不走 JSON。
  app.post('/api/projects/:id/skus/:skuId/mask/auto', async (req, res) => {
    res.json(await autoSkuMask(store, req.params.id, req.params.skuId));
  });

  app.put('/api/projects/:id/skus/:skuId/mask', express.raw({ type: 'image/png', limit: '25mb' }), async (req, res) => {
    const body = req.body;
    if (!Buffer.isBuffer(body) || body.length === 0) throw new BadRequestError('请上传 PNG 格式的蒙版');
    res.json(await saveSkuMask(store, req.params.id, req.params.skuId, body));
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
    res.json(await generation.setAssetLock(req.params.id, req.params.assetId, body.locked));
  });

  // 本地重排：只重合成文字、背景与位置，不调用任何图像模型。
  app.post('/api/projects/:id/assets/:assetId/relayout', async (req, res) => {
    const override = layoutOverrideSchema.parse(req.body ?? {});
    res.json(await generation.relayout(req.params.id, req.params.assetId, override));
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
    archive.append(JSON.stringify(project, null, 2), { name: 'listing.json' });
    archive.append(copyAsText(project), { name: '上架文案.txt' });
    archive.append([
      '上架素材包',
      `项目：${project.name}`,
      `导出时间：${new Date().toISOString()}`,
      '',
      '目录说明：',
      `- assets/main：${project.assets.filter((asset) => asset.kind === 'main').length} 张 800x800 JPG 主图`,
      `- assets/detail：${project.assets.filter((asset) => asset.kind === 'detail').length} 张 750x1000 JPG 详情图`,
      `- assets/sku：${project.assets.filter((asset) => asset.kind === 'sku').length} 张 800x800 JPG SKU 图`,
      '- listing.json：项目、素材与文案结构化数据',
      '- 上架文案.txt：可直接编辑的文案',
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
  const defaultSettings = { imageApiBaseUrl: '', imageApiKey: '', imageModel: '', textApiBaseUrl: '', textApiKey: '', textModel: '', generationMode: 'auto' as const };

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
    const setOrClear = (envKey: string, value: string) => {
      if (value) process.env[envKey] = value;
      else delete process.env[envKey];
    };
    setOrClear('AI_API_KEY', apiKey);
    setOrClear('AI_BASE_URL', baseUrl);
    setOrClear('AI_IMAGE_MODEL', imageModel);
    setOrClear('AI_TEXT_MODEL', textModel);
  }

  app.get('/api/settings', (_req, res) => {
    const s = readSettings();
    res.json({ ...s, imageApiKey: s.imageApiKey ? '••••••••' : '', textApiKey: s.textApiKey ? '••••••••' : '' });
  });

  app.put('/api/settings', (req, res) => {
    const body = req.body ?? {};
    const current = readSettings();
    const next = { ...current };
    const textFields = ['imageApiBaseUrl','imageModel','textApiBaseUrl','textModel','generationMode'] as const;
    for (const f of textFields) { if (typeof body[f] === 'string') next[f] = body[f]; }
    if (typeof body.imageApiKey === 'string' && !body.imageApiKey.startsWith('•••')) next.imageApiKey = body.imageApiKey;
    if (typeof body.textApiKey === 'string' && !body.textApiKey.startsWith('•••')) next.textApiKey = body.textApiKey;
    writeFileSync(settingsFile, JSON.stringify(next, null, 2));
    applySettingsToEnv(next as Record<string, string>);
    res.json({ ok: true });
  });

  applySettingsToEnv(readSettings() as Record<string, string>);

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
