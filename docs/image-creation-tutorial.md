# 火山方舟《图像创作教程》学习笔记

来源：https://console.volcengine.com/ark/region:cn-beijing/docs/image-generation-tutorial.md
由用户于 2026-11-27 提供，要求「综合学习，把有用功能添加进应用」，并明确「不要尝试生成，我没多少额度了」。
**本轮全部工作为零生成、零额度消耗**：只读写文件、跑 TypeScript 静态检查与纯函数断言，没有调用过任何出图接口。

## 1. 端点与模型

- 端点：`POST https://ark.cn-beijing.volces.com/api/v3/images/generations`（本应用经 magpie 的 `/v1/images/generations` 透传）。
- 模型 ID：`doubao-seedream-5-5-261028`、`doubao-seedream-5-0-pro-260628`、`doubao-seedream-5-0-flash-260915`、`doubao-seedream-4-0-260415`（亦兼容 `doubao-seedream-4-0-20260415`）。

## 2. 模型能力矩阵（教程《模型能力》表）

| 能力 | 4.0 | 5.0 pro | 5.0 flash | 5.5 |
| --- | --- | --- | --- | --- |
| 文生组图 / 单图生组图 / 多图生组图 | 支持 | 不支持 | 不支持 | 不支持 |
| 流式输出 `stream` | 支持 | 不支持 | 不支持 | 不支持 |
| `optimize_prompt_options.mode=fast` | 支持 | 支持 | 仅 standard | 仅 standard |
| 交互编辑 / 图层拆分 | 不支持 | 支持 | 支持 | 支持 |
| 原生 RGBA / 文生透明底 | 不支持 | 部分 | 部分 | 支持（含富文本 OCR） |
| `output_format` | 固定 jpeg | png/jpeg | png/jpeg | 默认 png |
| `background` | 不支持 | transparent/opaque | transparent/opaque | auto/transparent/opaque |
| 分辨率档位 | 1K / 2K / 4K | 1K / 1.5K / 2K | 同左 | 同左 |
| 精确像素总像素上限 | 16777216 | 4624220 | 4624220 | 8294400 |
| 最大参考图 | 14 张 | 10 张 | 10 张 | 10 张 |

4.0 额外约束：**输入参考图数量 + 生成图片数量 ≤ 15**。

## 3. 请求参数速查

- `watermark` 默认 `true`（右下角「AI 生成」水印），必须显式设为 `false` 才能拿到干净图。`server/ark.ts` 的 `arkRequestExtras` 默认发 `false`。
- `response_format` 默认 `url`，链接 **24 小时失效**；本应用一律发 `b64_json` 并立即落盘。
- `size` 两种方式：① 档位（`1K`/`2K`/`4K`/`1.5K`），教程推荐同时在 prompt 里用自然语言描述宽高比与用途；② 精确像素 `宽x高`。
- 精确像素硬限制：总像素 `[921600, 上限]`（4.0 上限 16777216），宽高比 `[1/16, 16]`。官方明确把 `800x800` 列为无效示例（640000 像素不足）。`requestImageSize()` 会等比放大到下限、按模型上限缩小、宽高按 8 取整。
- 组图仅 4.0：`sequential_image_generation: "auto"` + `sequential_image_generation_options.max_images`；单图显式 `"disabled"`，避免提示词触发组图后 `payload.data[0]` 静默丢图。
- 极速模式：`optimize_prompt_options: { mode: "fast" }`，速度更快、细节略降；仅 4.0 与 5.0 pro 可用。
- 多参考图：`image` 是**数组**（单图是字符串），教程 420–448 行的 Curl 示例为 `"image": ["url1", "url2"]`；参考图也可写 `data:image/<小写格式>;base64,...`。
- 输入图限制：格式 jpeg/png/webp/bmp/tiff/gif/heic/heif；总像素 `[196, 36000000]`；单边 > 14px；宽高比 `[1/16,16]`；单张 ≤ 30MB。
- 中文 prompt ≤ 300 字，英文 ≤ 600 词。IPM 限流 500 张/分钟。
- 响应含顶层 `error`、`data[].error`、`usage{generated_images,input_images,output_tokens,total_tokens}`，`output_tokens = sum(宽*高)/256`，只对成功张数计费。

## 4. 本应用落地了什么

| 教程能力 | 落地位置 | 说明 |
| --- | --- | --- |
| 能力矩阵 | `server/ark.ts` `modelCapabilities()`、前端「当前模型能力」卡片 | 前端按 family 禁用不支持的控件 |
| 档位 + 自然语言宽高比 | `server/ark.ts` `ASPECT_RATIOS` / `appendAspectRatio()` | 档位模式下把宽高比写进提示词 |
| 精确像素自动换算 | `server/ark.ts` `requestImageSize(width, height, maxPixels)` | 按模型上限缩放；`800x800 → 1016x1016` |
| 组图 | `server/ark.ts` `arkRequestExtras()` / `maxGroupImages()` | 默认关闭，开启时明确提示会消耗 N 张额度 |
| 极速模式 | 同上 `optimize_prompt_options.mode=fast` | 仅可用模型开放 |
| 多参考图融合 | `server/freeform.ts` `image` 数组 | 最多按模型能力 14 / 10 张 |
| 水印开关 | `arkRequestExtras()` `watermark` | 默认关闭，UI 可勾选 |
| 输入图本地校验 | `validateReferenceImage()` | 发请求前拦下不合格图片，避免扣费 |
| `usage` 展示 | 结果区 | 显示生成张数与 tokens，方便掌握额度 |
| 实际请求参数 | 结果区「查看实际请求参数」 | 不含 base64，便于核对与复现 |

## 5. 明确没有落地的能力与原因

- **流式输出 `stream`**：仅 4.0 支持，且 magpie 是否透传 SSE 未验证；本应用按一次性 JSON 响应处理。
- **交互编辑 / 图层拆分 / 原生 RGBA / 透明背景**：属 5.x 能力，需要多轮交互或 png 透明通道；4.0 不支持，且不能实测耗额度，先只记录规则。
- **`output_format` / `background`**：4.0 固定 jpeg，本栏目统一按 jpeg 落盘。
- **自动重试**：一律不做。每次点击都是真实调用并计费，失败只提示、由用户决定是否重发。
- **离线回退**：自由创作没有离线合成；未配置图像模型时后端直接报错。

## 6. 额度保护约定（重要）

所有能在本地判断的限制（提示词长度、参考图格式/尺寸/数量、模型能力、组图张数上限、尺寸换算）都在发请求之前完成。
**未经用户允许，不要运行** `tests/magpie-ai-e2e.mjs`、`tests/magpie-image-check.mjs` 或任何会真实出图的脚本；本轮新增的 `tests/freeform-static.ts` 是纯函数断言，可以安全运行。