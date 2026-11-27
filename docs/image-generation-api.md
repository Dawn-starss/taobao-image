# 图片生成 API 应用笔记（火山方舟 Seedream）

来源：火山方舟《图片生成 API》，用户于 2026-11-27 提供。索引 `https://ark.volcengine.com/llms.txt`（页面地址加 `.md` 可取 Markdown）。
本应用经 magpie 的 `/v1/images/generations` 转发到 `POST https://ark.cn-beijing.volces.com/api/v3/images/generations`，鉴权为 `Authorization: Bearer <API Key>`。

> **额度约束**：用户明确说明额度有限。本文及配套改动全程**零生成、零额度消耗**。
> 验证只做静态检查：`tsc --noEmit`、`node --experimental-strip-types tests/ark-api-check.ts`、直接打印 `buildAssetPrompt`。
> `tests/magpie-ai-e2e.mjs`、`tests/magpie-image-check.mjs` 会真实出图，未经允许不要运行。

## 模型能力矩阵（决定哪些参数能发）

| 能力 | Seedream 4.0 | 5.0 pro / 5.0 flash | 5.5 |
| --- | --- | --- | --- |
| 文生图 / 单图生图 | 支持 | 支持 | 支持 |
| 多图生图 | 2–14 张参考图 | 2–10 张 | 2–10 张 |
| 组图输出 | 支持，需 `sequential_image_generation: auto` | 不支持 | 不支持 |
| 流式输出 | 支持 | 不支持 | 不支持 |
| 图层拆分 `layer_decomposition` | 不支持 | 支持（≤16 图层） | 支持（≤99 图层） |
| 交互编辑（坐标/框选/箭头） | — | 支持 | 支持 |
| `sequential_image_generation` 参数 | 可用 | **不可传** | **不可传** |

本应用当前模型 `volcengine/doubao-seedream-4-0-20260415`（直连方舟时默认 `doubao-seedream-4-0-250828`），属于 4.0。

## 本应用实际发送的请求体

`server/ai.ts` 的 `generateAiImage()`：

```jsonc
{
  "prompt": "<buildAssetPrompt 生成的单段自然语言，≤300 字>",
  "model": "<imageModel>",
  "size": "<requestImageSize(asset.width, asset.height)>",
  "response_format": "b64_json",
  "image": "data:image/jpeg;base64,...",
  // 以下由 arkRequestExtras(model) 追加：
  "watermark": false,
  "sequential_image_generation": "disabled"  // 仅 4.0
}
```

| 字段 | 为什么这样填 |
| --- | --- |
| `prompt` | 官方建议中文 ≤300 字，字数过多信息分散、模型会忽略细节。`buildAssetPrompt` 先裁剪用户输入，仍超限时从后往前丢弃可选信息，始终保留「参考对象 / 生成画面 / 保持不变 / 合规约束」。 |
| `image` | 单图生图（参考图生图）。支持 URL 或 Base64；Base64 必须 `data:image/<小写格式>;base64,<...>`。`referenceImageMime()` 覆盖 jpeg/png/webp/bmp/tiff/gif/heic/heif，格式需小写。 |
| `size` | 4.0「方式 2」精确像素：总像素 `[1280x720=921600, 4096x4096=16777216]` 且宽高比 `[1/16, 16]`，默认 `2048x2048`。`800x800`、`750x1000` 都低于下限，`requestImageSize()` 自动等比放大，Sharp 再缩回目标规格。也可用「方式 1」档位 `1K/2K/4K` + 提示词描述宽高比，但本应用要精确尺寸，故用方式 2。 |
| `response_format` | 默认 `url`，**链接 24 小时后失效**；用 `b64_json` 直接拿字节，省一次下载也更可靠。代码仍保留 url 兼容分支并立即下载。 |
| `watermark` | **默认 `true` 会在右下角添加「AI 生成」水印**。提示词里写「不出现水印」管不到模型自加的水印，只能靠参数关闭 → 必须显式 `false`。 |
| `sequential_image_generation` | 4.0 默认 `disabled`，但提示词出现「一系列 / 一套 / 组图 / 生成四张图」会触发组图；显式设为 `disabled` 兜底，保证 `data` 只有一张。5.x 不支持该参数，`arkRequestExtras()` 按模型判断不发。 |

**不发送的字段**：`output_format`、`background`、`safety_identifier`、`layer_decomposition*` 的「模型支持」列表都不含 4.0；`stream` 保持默认 `false`；`sequential_image_generation_options` 仅在 `auto` 时生效。发给不支持的模型可能 400，因此一律不传。

## 参考图约束（导入原图时需满足）

- 格式：jpeg、png、webp、bmp、tiff、gif、heic、heif；宽高比 `[1/16, 16]`；宽高 >14px；≤30MB；总像素 `[196, 6000x6000=36M]`。
- 图层拆分场景另要求 png/jpeg 且总像素 ≥`512x512`，且只能传 1 张；本应用不启用图层拆分。
- 多图输入用数组，并在提示词里写清「图一/图二」各自作用；本应用目前只传 1 张原图。

## 响应结构与本应用的解析

```
{
  "model": "...", "created": ...,
  "data": [
    { "b64_json": "...", "size": "<宽x高>", "output_format": "jpeg", "background": "opaque" }
    // 组图时某张失败：{ "error": { "code": "...", "message": "..." } }
  ],
  "error": { "code": "...", "message": "..." },   // 整请求一张都没生成时返回
  "usage": { "generated_images": 1, "input_images": 1, "output_tokens": 16280, "total_tokens": 16280 }
}
```

`server/ai.ts` 依次处理：顶层 `error` → `data` 为空 → `data.length > 1`（告警，只取第 1 张）→ `data[0].error` → 取 `b64_json`/`url` → Sharp 缩成精确规格。
`usage` 会打印到服务端日志：`output_tokens = sum(宽*高)/256`，**只对成功生成的图片按张计费**，方便核对额度消耗。

## 已知坑

1. **水印默认值**：不传 `watermark` 就会带「AI 生成」字样，与「画面中不出现任何文字、水印」的提示词目标冲突。
2. **组图静默丢图**：`payload.data?.[0]` 只取第一张；4.0 必须显式 `disabled`，提示词里也保持「生成一张…」。
3. **url 24 小时失效**：默认 `response_format` 是 `url`，必须用 `b64_json`，或拿到链接立刻下载。
4. **尺寸下限**：`800x800` 是官方点名的无效示例（640000 < 921600），会 400。
5. **未知字段**：`sequential_image_generation` 在 5.x 上不可传；`output_format` / `background` 等 4.0 不支持。按模型版本条件发送。
6. **magpie 透传**：网关会把 body 里的扩展字段原样转发给上游（已由非标准字段 `image` 生效验证）。若将来网关改为严格校验未知字段，把 `arkRequestExtras()` 的返回值从请求体移除即可，不影响主流程。

## 不要做的事

- 不要在本项目里开启组图、图层拆分或流式输出：11 张素材是逐张串行渲染的，多图返回会破坏 `data[0]` 的取图逻辑。
- 不要在未确认额度时运行任何真实出图脚本。

相关文档：[提示词规范](prompt-guidelines.md)
