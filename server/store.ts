import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { DEFAULT_ASSET_PLAN, migrateProject, PROJECT_SCHEMA_VERSION, rebuildAssets } from './project.ts';
import type { AssetPlan, AutomationMode, Brief, ConsistencyMode, GenerationMode, Project, UploadedImage } from './types.ts';

export class NotFoundError extends Error {
  constructor(message = '项目不存在') {
    super(message);
    this.name = 'NotFoundError';
  }
}

interface CreateProjectInput {
  files: Express.Multer.File[];
  brief: Brief;
  generationMode: GenerationMode;
  assetPlan?: AssetPlan;
  automationMode?: AutomationMode;
  consistencyMode?: ConsistencyMode;
}

const RETRYABLE_RENAME = new Set(['EPERM', 'EBUSY', 'EACCES', 'EEXIST']);

/** Windows 上杀毒或索引服务可能短暂占用目标文件，原子替换需要少量重试。 */
async function replaceWithRetry(from: string, to: string): Promise<void> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (!code || !RETRYABLE_RENAME.has(code)) throw error;
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
    }
  }
  await rm(from, { force: true }).catch(() => undefined);
  throw lastError;
}

function safeId(id: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,79}$/.test(id)) {
    throw new NotFoundError();
  }
  return id;
}

function mimeForFormat(format?: string): string {
  if (format === 'jpeg') return 'image/jpeg';
  if (format === 'png') return 'image/png';
  if (format === 'webp') return 'image/webp';
  throw new Error('图片内容必须为 JPG、PNG 或 WebP');
}

export class ProjectStore {
  readonly dataRoot: string;
  readonly projectsDir: string;

  constructor(dataRoot: string) {
    this.dataRoot = dataRoot;
    this.projectsDir = path.join(dataRoot, 'projects');
  }

  projectDir(id: string): string {
    return path.join(this.projectsDir, safeId(id));
  }

  projectJsonPath(id: string): string {
    return path.join(this.projectDir(id), 'project.json');
  }

  assetPath(projectId: string, assetId: string): string {
    return path.join(this.projectDir(projectId), 'assets', `${safeId(assetId)}.jpg`);
  }

  maskDiskPath(projectId: string, skuId: string): string {
    return path.join(this.projectDir(projectId), 'masks', `${safeId(skuId)}.png`);
  }

  productLayerDiskPath(projectId: string, skuId: string): string {
    return path.join(this.projectDir(projectId), 'product-layers', `${safeId(skuId)}.png`);
  }

  /** 严格一致模式下模型只产出空背景，单独存放，便于本地重排复用而不重复计费。 */
  backgroundDiskPath(projectId: string, assetId: string): string {
    return path.join(this.projectDir(projectId), 'backgrounds', `${safeId(assetId)}.jpg`);
  }

  /** 用户上传的本地背景优先于 AI 空背景，只存本地文件。 */
  customBackgroundDiskPath(projectId: string, assetId: string): string {
    return path.join(this.projectDir(projectId), 'backgrounds', `${safeId(assetId)}-custom.jpg`);
  }

  compositeDiskPath(projectId: string, compositeId: string): string {
    return path.join(this.projectDir(projectId), 'composites', `${safeId(compositeId)}.jpg`);
  }

  sourcePath(project: Project, source: UploadedImage): string {
    const filename = path.basename(new URL(source.url, 'http://local').pathname);
    return path.join(this.projectDir(project.id), 'source', filename);
  }

  async create(input: CreateProjectInput): Promise<Project> {
    if (input.files.length < 1) throw new Error('请至少上传 1 张商品图');
    const id = randomUUID();
    const now = new Date().toISOString();
    const directory = this.projectDir(id);
    const sourceDir = path.join(directory, 'source');
    await mkdir(path.join(directory, 'assets'), { recursive: true });
    await mkdir(sourceDir, { recursive: true });

    try {
      const sourceImages: UploadedImage[] = [];
      for (const [index, file] of input.files.entries()) {
        const metadata = await sharp(file.buffer, { limitInputPixels: 40_000_000 }).metadata();
        const mimeType = mimeForFormat(metadata.format);
        const extension = mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/png' ? 'png' : 'webp';
        const filename = `${String(index + 1).padStart(2, '0')}.${extension}`;
        await writeFile(path.join(sourceDir, filename), file.buffer);
        sourceImages.push({
          id: randomUUID(),
          name: file.originalname || `商品图-${index + 1}`,
          url: `/data/projects/${id}/source/${filename}`,
          size: file.size,
          mimeType,
        });
      }

      const skuId = randomUUID();
      const project: Project = {
        schemaVersion: PROJECT_SCHEMA_VERSION,
        id,
        name: [input.brief.brand, input.brief.category].filter(Boolean).join(' ') || '未命名商品',
        createdAt: now,
        updatedAt: now,
        status: 'draft',
        sourceImages,
        skus: [{
          id: skuId,
          name: input.brief.category || '默认 SKU',
          order: 0,
          sourceImageIds: sourceImages.map((image) => image.id),
          coverImageId: sourceImages[0].id,
          facts: { color: '', material: '', size: '', notes: '' },
          unconfirmedFields: ['材质', '尺寸', '价格', '库存'],
          maskStatus: 'pending',
        }],
        heroSkuId: skuId,
        assetPlan: input.assetPlan ?? { ...DEFAULT_ASSET_PLAN },
        automationMode: input.automationMode ?? 'one-click',
        consistencyMode: input.consistencyMode ?? 'strict',
        lockedFields: [],
        brief: input.brief,
        copy: null,
        assets: [],
        composites: [],
        usage: { imageCalls: 0, successfulImages: 0, visionCalls: 0, totalTokens: 0 },
        generationMode: input.generationMode,
        progress: 0,
      };
      rebuildAssets(project);
      await this.write(project);
      return project;
    } catch (error) {
      await rm(directory, { recursive: true, force: true });
      throw error;
    }
  }

  async get(id: string): Promise<Project> {
    try {
      const { project, changed } = migrateProject(JSON.parse(await readFile(this.projectJsonPath(id), 'utf8')) as Project);
      if (changed) await this.write(project, false);
      return project;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new NotFoundError();
      throw error;
    }
  }

  async list(): Promise<Project[]> {
    let entries;
    try {
      entries = await readdir(this.projectsDir, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    const projects = await Promise.all(entries.filter((entry) => entry.isDirectory()).map(async (entry) => {
      try {
        return await this.get(entry.name);
      } catch {
        return null;
      }
    }));
    return projects.filter((project): project is Project => project !== null)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async write(project: Project, touch = true): Promise<Project> {
    if (touch) project.updatedAt = new Date().toISOString();
    const filename = this.projectJsonPath(project.id);
    const temporary = `${filename}.${randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify(project, null, 2), 'utf8');
    await replaceWithRetry(temporary, filename);
    return project;
  }

  async update(id: string, update: (project: Project) => void): Promise<Project> {
    const project = await this.get(id);
    update(project);
    return this.write(project);
  }

  async delete(id: string): Promise<void> {
    await this.get(id);
    await rm(this.projectDir(id), { recursive: true, force: true });
  }
}
