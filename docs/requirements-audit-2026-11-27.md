# 需求审计与整改复验（2026-11-27）

## 结论

当前应用已按《当前讨论成果整理》十节要求完成第二轮整改。结论为：**在离线能力与本机可选模型依赖已满足的范围内，十节均符合**。

本轮未调用任何真实图像生成、视觉分析或文案 API；所有验收均使用本地 Sharp 合成、本地像素分析、本地自动蒙版与生产构建完成。

## 验收快照

| 项目 | 结果 |
| --- | --- |
| TypeScript 类型检查 | 通过，退出码 0 |
| 自动化测试 | 78/78 通过 |
| 生产构建 | 通过：45 modules；CSS 77.08 kB；JS 357.20 kB |
| 浏览器验收项目 | `81a960ae-ce23-4363-ab8f-52f92a94d38b` |
| 浏览器生成结果 | 1 SKU、16/16 素材；provider=`sharp-offline`；review 全为 `local-check` |
| 真实外部调用 | 0 |
| 严格一致商品层 | `maskStatus=confirmed`，`maskKind=auto-edge`，已生成 `productLayerHash` |
| 用量口径 | 页面显示“成功出图 16 张 · 模型调用 0 次” |

## 十节逐项复验

### 1. 产品定位：符合

- 导入后自动分组、分析、生成方案与全套素材；一句话需求可用于轻量定制。
- 工作台保留蒙版、提示词、文案、排版、字体、配色、图层、历史与字段锁的完整编辑入口。
- 证据：`src/components/UploadStudio.tsx`、`src/components/Studio.tsx`、`src/components/MaskEditor.tsx`、`src/components/PromptGroupPanel.tsx`。

### 2. 三种自动化模式：符合

- 一键自动：创建项目 → 自动分组 SKU → `POST /prepare` → 创意方案 → 应用 → 生成。
- 轻量定制：一句话需求扩写方案，其余自动；可在工作台确认后继续生成。
- 高级编辑：只建项目，由用户手动完成蒙版、提示词、文案、背景、模板与图层编辑。
- 已配置文字模型时一键/轻量模式会启用文字 AI；未配置时诚实回退本地规则并给出 warning。
- 证据：`src/components/UploadStudio.tsx:67-105`、`src/components/UploadStudio.tsx:161-186`、`server/app.ts` 的 `creative/plan` 路由。

### 3. 完整生产流程：符合

导入 → 自动/手工蒙版 → 锁定原商品层 → 像素分析 → 创意方案/文案/背景提示词 → 数量/分镜/模板 → 无商品无文字背景 → 本地程序合成 → 检查/修改/导出。

- `POST /api/projects/:id/prepare` 会分析全部来源图、自动蒙版，并按安全覆盖率确认商品层。
- 严格一致生成前会预检所有实际生成素材关联 SKU 的商品层；未确认直接返回 409，不再回退原图。
- 背景、文字、阴影、商品层由 Sharp/SVG 本地合成。
- 证据：`server/preparation.ts`、`server/generation.ts:125-150`、`server/image.ts`、`server/layout.ts`。

### 4. 严格一致与商品层锁定：符合（高级分割依赖本机可选模型）

- 商品层只做缩放、平移、必要旋转，不重绘、不改 RGB。
- 透明图使用 Alpha；白底/简单背景使用本地阈值；复杂背景可选用本机 rembg/BiRefNet；多物体可选本机 SAM 点选/框选。
- 编辑器支持缩放、保留/擦除、羽化、结果/原图/蒙版视图与棋盘格预览。
- 蒙版确认后生成不可变商品层，保存哈希并在整套素材中复用。
- 高级本地分割只调用本机已安装的 Python 包与权重；缺包/缺权重会明确失败，不联网下载。
- 蒙版保存与确认会拒绝全白/全黑、保留区域过小或接近整图，以及与原图尺寸不一致的蒙版，防止背景被锁进商品层。
- EXIF 旋转图片会先转正再分割，确保 SAM 点选/框选坐标与最终商品层方向一致；RGB/RGBA 蒙版合并统一转为单通道灰度。
- 证据：`server/productLayer.ts`、`server/local_segmentation.py`、`server/segmentation.ts`、`server/masks.ts`、`src/components/MaskEditor.tsx`、`src/styles.css:213`。

### 5. 文案、排版与本地重合成：符合

- 文案覆盖标题、副标题、卖点、详情、使用场景、保养说明与用户规格；未确认 SKU 颜色/尺寸不会写成事实。
- 白底主图默认无标题、无副标题、无页脚；场景主图可显示少量标题。
- 详情包含首屏、卖点、细节、规格、使用场景与保养说明。
- SVG + Sharp 渲染文字；模板内置文字区、字体、字号、行距、边距、换行与溢出提醒。
- 修改文案、字体、配色、排版、图层顺序或位置只触发本地重合成，复用已有背景，不请求图像模型。
- 证据：`server/creative.ts`、`server/generation.ts:152-180`、`server/layout.ts`、`server/image.ts`、`src/components/CopyPanel.tsx`。

### 6. 同套一致与不同质化：符合

- 创意 DNA 包含商品色彩/形状特征、风格、主辅背景与文字色、光线场景、构图道具占比、字体排版密度与文案角度。
- 同套共享商品层、配色、字体与风格；不同素材改变构图、背景、道具、占比、文案重点与详情版式。
- 生成方案时只读取最近 10 个已应用方案（未应用草案不参与），生成 6 个确定性候选，按模板/配色/背景/标题相似度自动避重；全部过近时选择重复度最低方案并加 warning。
- 商品本体始终不变。
- 证据：`server/creative.ts:370-407`、`server/creative.ts:567-618`、`server/app.ts` 的 `recentCreativePlans` 接入、`tests/creative-duplicate.test.ts`。

### 7. 数量、提示词组与分批：符合

- 主图、详情、SKU 数量独立设置，0 表示跳过；支持自定义增删分镜与比例。
- 提供精简/标准/自定义方案预设。
- 提示词按主图/详情/SKU 分组预览、保存和修改；保存只更新提示词，不生成图片。
- 混合项目中提示词用途按单素材有效策略判定，素材级 strict 不会被项目级 ai-creative 误标为自主创意。
- 主图 → 详情 → SKU 串行分批；每批共享风格锚点但使用不同分镜。
- `ProjectUsage.successfulImages` 只统计实际成功落库图片；模型调用仍按尝试次数统计，便于预算控制。
- 缺图不自动重复耗额度，可手动补图或单图重试。
- 证据：`src/components/CreativePanel.tsx`、`src/components/PromptGroupPanel.tsx`、`server/promptGroups.ts`、`server/generation.ts:88-105`、`server/types.ts`。

### 8. 编辑、保存、历史与锁：符合

- 项目保存原图、哈希、蒙版、商品层、变换参数、DNA、文案、提示词、背景、模板、字体、颜色、图层、排版、用量与修改记录。
- 历史快照覆盖素材、文案、方案、分析、自定义分镜、删除标记、尺寸、锁、SKU、需求、名称与模式。
- 支持恢复历史；恢复会补回被删除的自定义分镜定义。
- 11 类字段锁：文案、名称、需求、标题、副标题、排版、配色、字体、图层、分析、分镜。
- 支持只改文案、只换背景、只调商品大小、保留满意图重生其他素材。
- 证据：`server/editing.ts`、`server/types.ts`、`src/components/Studio.tsx:137-259`。

### 9. 能力边界：符合

- 严格一致不承诺任意图片都能全自动完美分割；模特佩戴、新视角、拆卸等不纳入严格一致承诺。
- 事实不足时省略，不编造。
- 本地分割不耗图片额度，但占本机资源；高级模型需要预先安装，可能首次加载较慢。
- 自动分析、文案预览、排版与本地重合成不生成图片；只有背景等图像请求才消耗图像额度。
- 当前 UI 与文档均保留上述边界说明。
- 证据：`src/components/Studio.tsx` 的引擎状态与审稿提示、`docs/handoff-2026-11-27.md`、`server/prompts.ts`。

### 10. 当前状态：符合

旧文档中“新自动化/商品锁定/分层排版尚未开始改造”的状态已过时。当前已完成自动化、商品锁定、分层排版、提示词组、自动避重、成功用量、历史扩展与可选本地分割适配。

## 审查后硬化

- 前端蒙版编辑器在蒙版加载完成前禁用保存/确认；提示词组面板会随提示词或锁状态变化刷新，避免陈旧表单覆盖新值。
- 历史恢复后名称、需求与模式输入会同步最新快照，避免旧输入在失焦时写回。
- 背景元数据保存成功但本地重排失败时，UI 会明确提示“已保存但重排失败”，不再误报为上传/移除失败。
- AI 自主同 SKU 的后续素材会读取主推锚点作为额外参考图；单张 strict 重生成只检查目标素材预算，不会被无关 AI 素材阻断。

## 仍需保留的边界

1. rembg/BiRefNet/SAM 是可选本机能力；未安装包或权重时应用会明确报错，不会联网下载，也不会伪造分割成功。
2. 当前浏览器验收未安装 Pillow/rembg，因此只验证了“缺依赖时诚实失败”，没有运行真实本地大模型推理。
3. 本轮没有调用真实 Seedream 或视觉 API；相关提示词与请求规范由静态测试覆盖。
4. 构建工具 esbuild 在默认宿主沙箱下可能触发 `spawn EPERM`；需要在允许执行 esbuild 子进程的环境中构建，这不是源码错误。

## 复验命令

```bash
/d/Node/node.exe node_modules/typescript/bin/tsc --noEmit
/d/Node/node.exe --test --test-isolation=none tests/*.test.ts
/d/Node/node.exe node_modules/vite/bin/vite.js build
```
