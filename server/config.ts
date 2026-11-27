export interface RuntimeConfig {
  apiKey?: string;
  baseUrl: string;
  imageModel: string;
  textModel?: string;
  aiConfigured: boolean;
  textConfigured: boolean;
  /** 只有显式配置视觉模型时才认为可读图；否则创意方案只能走文字/本地降级。 */
  visionConfigured: boolean;
  requestTimeoutMs: number;
}

export function getRuntimeConfig(env: NodeJS.ProcessEnv = process.env): RuntimeConfig {
  const apiKey = env.AI_API_KEY || env.OPENAI_API_KEY || env.ARK_API_KEY;
  const usesArk = Boolean(env.ARK_API_KEY && !env.AI_BASE_URL && !env.OPENAI_BASE_URL);
  const baseUrl = (env.AI_BASE_URL || env.OPENAI_BASE_URL ||
    (usesArk ? 'https://ark.cn-beijing.volces.com/api/v3' : 'https://api.openai.com/v1')).replace(/\/+$/, '');
  // An image model must be set explicitly: a key alone should not silently route every asset to AI.
  const explicitImageModel = Boolean(env.AI_IMAGE_MODEL || env.OPENAI_IMAGE_MODEL);
  const imageModel = env.AI_IMAGE_MODEL || env.OPENAI_IMAGE_MODEL || 'doubao-seedream-4-0-250828';
  const textModel = env.AI_TEXT_MODEL || env.OPENAI_TEXT_MODEL;
  const parsedTimeout = Number(env.AI_TIMEOUT_MS);
  return {
    apiKey,
    baseUrl,
    imageModel,
    textModel,
    aiConfigured: Boolean(apiKey && explicitImageModel),
    textConfigured: Boolean(apiKey && textModel),
    visionConfigured: Boolean(apiKey && (env.AI_VISION_MODEL || env.OPENAI_VISION_MODEL)),
    requestTimeoutMs: Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : 180_000,
  };
}
