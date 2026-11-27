# 阶段 5 验收记录：AI 自主管理与审稿

日期：2026-11-27  
范围：`taobao-listing-studio-update-plan.md` 阶段 5。  
外部图像/视觉模型调用：0 次；验收全部使用本地 mock 服务。

## 1. 交付内容

| 模块 | 文件 | 说明 |
| --- | --- | --- |
| 审稿引擎 | `taobao-listing-studio/server/review.ts` | 视觉模型审稿 + 本地结构检查；视觉失败明确回退，不伪造通过 |
| 生成编排 | `taobao-listing-studio/server/generation.ts` | 主推 SKU 优先、图像预算、自动审稿、锚点、失败即停 |
| 领域与迁移 | `taobao-listing-studio/server/types.ts`、`project.ts`、`store.ts` | 审稿结果、用量、锚点；旧项目迁移补 usage |
| 接口 | `taobao-listing-studio/server/app.ts`、`schemas.ts` | `POST /api/projects/:id/review`；健康检查暴露 `imageBudget`；设置增加视觉模型 |
| 客户端 | `taobao-listing-studio/src/components/Studio.tsx`、`AssetCard.tsx`、`SettingsPanel.tsx` | 审稿按钮/汇总条/卡片徽标/预览问题/用量；视觉模型设置 |
| 测试 | `taobao-listing-studio/tests/phase5.test.ts` | 视觉审稿、回退、预算与主推优先 |

## 2. 行为约定

- AI 自主模式下先生成主推 SKU 的 SKU 图，再生成共享主图/详情，最后生成其他 SKU；首个完成的 AI 素材写入 `project.heroAnchor`。
- 图像模型每次尝试都计入 `usage.imageCalls`，达到 `AI_IMAGE_BUDGET`（默认 60）后不再发起调用：AI 素材失败并给出明确上限提示，严格一致素材回退本地背景。
- 批量生成结束后自动审稿；单张重新生成只自动审该素材；无视觉模型时 AI 创意图只能 `needs-human`。
- 本地重排、切换素材策略、改蒙版等会作废旧审稿，避免过期结论继续显示。
- 文案/名称/基础信息锁优先于创意方案，锁定内容不会被覆盖。

## 3. 验收证据

1. 完整测试：`tsc --noEmit` 通过；`node --test --test-isolation=none tests/*.test.ts` 共 33 项全部通过。
2. 真实 UI（隔离端口 8800，数据目录 `.acceptance-phase5`，本地 mock 8799）：两个 SKU、4 张素材在 AI 自主模式下全部生成，卡片显示 `AI 创意图` 与 `待人工`。
3. 用量：图像尝试 4 次（上限 4），视觉审稿 10 次，合计 4160 tokens；顶部汇总条显示 `通过 0 · 待人工 4 · 失败 0 · 未检查 0`，模型为 `mock-vision`。
4. 预览显示评分 72、审稿摘要与两条具体问题（文字安全区、材质尺寸待确认），并明确提示 AI 创意图可能改变商品外形、颜色或配件。
5. 单张复审后顶部汇总仍为 4 张已审，不会因为只复审一张而误显示其他素材未检查。
6. 预算与主推优先由 `tests/phase5.test.ts` 覆盖：预算为 2 时只发生 2 次图像请求，第 3 张失败并带 `上限` 原因，`heroAnchor` 指向主推 SKU 素材。
7. 视觉接口 500 时回退本地检查，审稿结果标记为 `local-check` 并带 `视觉审稿失败` 警告，不会伪装成通过。
8. 生产构建通过：`dist/assets/index-Ds1opny9.css` 56.53 kB、`dist/assets/index-CETs2xKZ.js` 316.52 kB（41 modules）。

## 4. 验收中发现并修复的问题

- 单张复审会把 `project.review` 汇总替换成仅本次素材的数量，顶部看起来像其他素材未检查。已改为始终按全部已审素材聚合，并加入回归断言。

## 5. 已知限制

- 视觉审稿输入是最终 JPG 与单张来源图，无法证明复杂遮挡或细节完全一致；发布前仍需人工确认。
- 未实现自动重试；按既定决定只提供手动重试，预算用尽后明确停止。
- 未配置视觉模型时，严格一致只能做本地结构检查；AI 创意图一律待人工。
- 视觉审稿与图像生成共用设置中的 API 地址与密钥（可分别填写模型名），尚未拆分独立供应商。
- Seedream 5.x 能力仍未做真实调用验证，能力矩阵不因本文档升级。

## 6. 下一步

阶段 6：高级编辑、可选合体与交付（三 SKU 端到端、重启续编、自由创作与启动器回归）。