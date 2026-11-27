# 阶段 6 验收记录：高级编辑、可选合体与交付

日期：2026-11-27  
范围：`taobao-listing-studio-update-plan.md` 阶段 6。  
外部图像/视觉模型调用：0 次；验收全部使用离线渲染与本地 mock，`usage` 保持 `{ imageCalls: 0, visionCalls: 0, totalTokens: 0 }`。

## 1. 交付内容

| 模块 | 文件 | 说明 |
| --- | --- | --- |
| 高级排版 | `taobao-listing-studio/server/layout.ts`、`server/image.ts` | 新增商品旋转（-20°~20°）、投影/文字/页脚图层开关；商品仍只做缩放、位移、裁剪与必要旋转 |
| 自定义背景 | `taobao-listing-studio/server/backgrounds.ts`、`server/generation.ts`、`server/app.ts` | 上传 JPEG/PNG/WebP 后裁切到素材尺寸，本地合成，不请求图像模型；生成与重排优先复用 |
| 合体图 | `taobao-listing-studio/server/composite.ts`、`server/project.ts` | 仅拼接已确认的不可变商品层；至少 2 个、最多 6 个 SKU；横排/竖排/叠放；商品层变化后标记过期 |
| 交付导出 | `taobao-listing-studio/server/delivery.ts`、`server/app.ts` | ZIP 增加 `composites/`、`风险说明.txt`、`用量记录.json`，README 同步说明 |
| 领域与迁移 | `taobao-listing-studio/server/types.ts`、`store.ts`、`schemas.ts` | `schemaVersion` 升至 4；新增 `composites`、`customBackground`、排版新字段；旧项目自动迁移并标记过期合体图 |
| 客户端 | `taobao-listing-studio/src/components/Studio.tsx`、`CompositePanel.tsx`、`src/lib/api.ts`、`src/phase6.css` | 预览面板新增旋转与图层开关、自定义背景上传/清除、合体图面板与素材库 |
| 测试 | `taobao-listing-studio/tests/phase6.test.ts` | 自定义背景不请求模型、旋转与图层开关、合体图准入与过期、ZIP 内容、重新确认商品层后过期与恢复 |

## 2. 行为约定

- 高级排版与重排全部在本地完成（provider `sharp-local` / `sharp-custom-bg` / `sharp-offline`），只写入 `asset.layout`，不产生图像请求。
- 自定义背景保存在 `projects/<id>/backgrounds/<assetId>-custom.jpg`，优先于 AI 空背景；上传后会立即本地重排一次。锁定素材、AI 创意图、生成中的项目拒绝上传。
- 合体图是项目级公共素材，不替换任何素材，也不改变 `assets` 数量；只接受 `maskStatus = confirmed` 且存在不可变商品层的 SKU，绝不使用原图或 AI 重绘。
- 变更 SKU 主图/来源或重新确认商品层时，受影响合体图标记 `stale`，保留文件并在界面提示“需重新合成”；重新合成后恢复。
- 导出 ZIP 结构：`assets/{main,detail,sku}/*.jpg`、`composites/*.jpg`、`listing.json`、`上架文案.txt`、`用量记录.json`、`风险说明.txt`、`README.txt`，以及按需出现的 `AI创意图说明.txt`、`AI空背景说明.txt`。

## 3. 自动化验收证据

- `tsc --noEmit`：0 错误。
- `node --test --test-isolation=none tests/*.test.ts`：36 项全部通过（新增阶段 6 三项）。
- 阶段 6 关键断言：上传 640×480 背景后生成 provider 为 `sharp-custom-bg`、`request.mode = local`、图像调用 0 次；旋转 12° 且关闭投影/文字/页脚后布局持久化；合体图仅接受已确认商品层，文件为 1000×1000 JPEG；重新确认商品层后 `stale = true`，重新合成后描边 hash 与服务端一致；导出 ZIP 含合体图与风险/用量文件。
- 生产构建：`dist/assets/index-A2C84SjN.css` 63.32 kB、`dist/assets/index-B0H1eQLW.js` 327.80 kB（43 模块）。构建需放宽沙箱仅因本机 esbuild 子进程 EPERM，与应用代码无关。

## 4. 真实界面验收（隔离服务 PORT=8801，无外部模型）

- 三 SKU 项目（款一/款二/款三，计划 2 主图 + 2 详情 + 每款 1 张 SKU 图 = 7 张）离线生成 7/7 完成，审稿条显示通过 7 / 待人工 0 / 失败 0。
- 高级排版：标题“阶段六排版验证”、副标题“旋转十二度，关闭投影文字与页脚”、旋转 12°、关闭投影/文字/页脚后重排成功，`layout` 落盘，`usage.imageCalls` 仍为 0。
- 自定义背景：上传 1200×1200 渐变背景后素材记录 `customBackground`（800×800），provider 变为 `sharp-custom-bg`，无图像请求。
- 合体图：选择款一 + 款三生成 `多款组合 · 款一 + 款三`，横排 1000×1000，素材数量保持 7，用量不变；合体图卡片显示“合体图”徽标与文件大小。
- 过期与恢复：重新编辑款一蒙版并确认商品层后，合体图出现“需重新合成”，点击后恢复并刷新商品层 hash。
- 导出：ZIP 实际包含 `listing.json`、`上架文案.txt`、`用量记录.json`、`风险说明.txt`、`README.txt`、`assets/{main,detail,sku}/*.jpg`、`composites/<id>.jpg`。
- 重启：服务重启后项目素材、排版与合体图完整保留，可继续编辑。

## 5. 回归验收

- 自由创作：落地页入口正常，`/api/freeform/capabilities` 返回 `configured: false` 时不伪造生成，界面显示“尚未选择图像模型”，历史为空。
- 图形启动器：`启动上架工厂.vbs` 启动后窗口正常；点“启动应用”后台服务在 8787 就绪（`/api/health` 含 `imageBudget`），进程 ID 与状态文件一致；点“停止应用”并确认后服务下线、进程退出、状态文件清除；退出启动器不影响已停止状态。关闭浏览器不等于停止应用的行为未改变。
- 旧项目：`schemaVersion` 3 项目迁移到 4，补 `composites: []`、排版默认图层字段，不删除原素材。

## 6. 已知限制

- 合体图提供 3 种排列、3 种尺寸预设与模板配色；不支持逐款手动旋转或自定义画布尺寸。
- 合体图过期后需手动点击“重新合成”，不会自动重建，也不会计入图像用量。
- 自定义背景统一裁切为素材尺寸；不提供背景内商品阴影方向微调。
- AI 创意图仍不支持本地重排（保持既有约束）；视觉审稿在验收中使用本地 mock，视觉服务真实可用性未在本轮验证。
- 自动分割蒙版仍只有透明通道与白底阈值两种策略，复杂实拍图需要手工擦除。

## 7. 结论

阶段 6 验收通过：三 SKU 项目可完成导入、生成、编辑（排版/背景/图层/旋转）、合体、重排与导出，重启后可继续编辑，自由创作与图形启动器无回归，严格一致素材像素始终来自原图与已确认商品层。