# 阶段 4 验收记录：统一模型路由与严格 AI 生成

日期：2026-11-27

## 目标

按路线图阶段 4 实现共享图像适配器：严格一致只请求空背景，商品像素与文字继续本地合成；AI 自主只发送当前 SKU 的参考图；主图、详情、SKU 分批执行；每张素材记录模型、参数、参考图与 usage；本地重排复用背景，不重复调用模型。

全程未调用真实外部图像 API，usage 为 0；验收使用本机 mock 图像服务。

## 交付

| 位置 | 内容 |
| --- | --- |
| server/imageAdapter.ts | 统一模型路由；未知模型最多 1 张参考图、不发送未验证扩展字段；跨 SKU 参考图直接拒绝；空背景请求完全不带 image 字段 |
| server/ai.ts | AI 自主重绘与空背景生成两条入口，返回模型、尺寸、usage 与请求记录 |
| server/generation.ts | 严格一致优先空背景；AI 自主按 SKU 取图（共享素材用主推款）；按主图→详情→SKU 顺序串行；写入 background/request/model/usage；本地重排复用背景 |
| server/image.ts | 支持外部空背景作为底层，再叠加阴影、不可变商品层与 SVG 文字 |
| server/project.ts | 素材重建保留 background/request/promptKind，不丢生成记录 |
| server/app.ts | 导出包在存在 AI 空背景时追加 `AI空背景说明.txt`；健康检查暴露图像/文字/视觉能力 |
| src/types.ts、AssetCard.tsx、Studio.tsx | 展示 `AI 空背景` 标识、模型与参考图数量；预览说明本地合成；空背景提示词单独标注 |
| tests/phase4.test.ts | 三组验收测试：严格空背景、跨 SKU 隔离与批次、未知模型能力收敛 |

## 素材记录

每张素材新增：

- `background`：背景 URL、模型、提示词、请求尺寸、生成时间、usage。
- `request`：`mode`（local / empty-background / creative）、`batch`、模型、尺寸、参考图数量与 SKU、实际发送的扩展字段、提示词字数、时间、回退原因。
- `promptKind`：product / background / creative。

严格一致 + 图像模型可用时，`provider` 为 `ai-bg:<model>`；离线或未配置时为 `sharp-offline`；本地重排为 `sharp-local`。

## 验证证据

1. 测试：`/d/Node/node.exe --test --test-isolation=none tests/*.test.ts` → 30 通过 / 0 失败；`tsc --noEmit` 通过。
2. 生产构建：41 modules，`dist/assets/index-mlBqI9zR.css` 54.40 kB，`dist/assets/index-Docvd_AZ.js` 313.04 kB。
3. 严格一致真实 UI（隔离端口 8798，mock 模型）：两张素材完成，卡片显示 `AI 空背景 · mock-image-model · 商品本地合成`，引擎状态为 `严格一致 · AI 空背景 + 本地合成`。
4. mock 服务记录 2 次请求，请求体键仅为 `prompt/model/size/response_format`，`hasImage=false`；空背景提示词 143/145 字。
5. 预览中显示背景尺寸、参考图 0 张、商品像素本地合成；提示词标签为 `空背景提示词`。
6. 点击「按当前排版重新合成」后 mock 调用仍为 2 次；该素材 provider 变为 `sharp-local`，background 保留，证明本地重排不重复计费。
7. 导出包包含 `AI空背景说明.txt`，说明只有背景由模型生成、商品像素来自原图或已确认商品层。
8. 测试覆盖：多 SKU AI 自主每次请求只带自身 SKU 的一张参考图，共享主图/详情使用主推款；未知模型请求不含 watermark 或组图字段，参考图上限 1。

## 已知边界

- 空背景请求尺寸按模型下限取整（800 方图实测请求 1016×1016），返回后等比裁切到素材尺寸。
- 5.5 的图层拆解与原生 RGBA 仍未接入生产链路；能力矩阵仅用于路由与限制，未经真实调用验证前不放开发送。
- 批量生成按主图、详情、SKU 顺序串行；失败只标记当张，等待手动重试，没有自动重试。
- 空背景失败自动回退本地背景，并在 `request.fallback` 记录原因，不静默成功。
- AI 自主仍可能改变商品外观，产物始终标注 `AI 创意图`，不能当作严格一致图。

## 下一步

阶段 5：AI 自主管理与审稿（视觉审稿、失败分类、有限重试与用量预算）。