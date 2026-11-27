# 阶段 0 + 阶段 1 验收记录

日期：2026-11-27
范围：项目/SKU 领域模型、迁移、素材计划、SKU 管理与离线端到端验收。未调用任何真实图像生成接口（用量 0）。

## 1. 交付内容

| 位置 | 内容 |
| --- | --- |
| `server/types.ts` | Project.schemaVersion=2、skus、heroSkuId、assetPlan、automationMode、consistencyMode；AssetKind 增加 `sku`；Asset.skuIds |
| `server/project.ts` | `migrateProject`、`rebuildAssets`、`resolveSkuSource`、`resolveAssetSource`、`resolveHeroSource`、`applyProjectStructure` |
| `server/schemas.ts` | assetPlan 校验（主图 0–10、详情 0–30、每 SKU 0–5）、SKU 输入与结构补丁 |
| `server/prompts.ts` | 5 主图 + 10 详情屏标准角色，新增 SKU 提示词 |
| `server/image.ts` | SKU 图独立 800×800 版式（商品 650×550 内含，文字进安全区） |
| `src/components/SkuManager.tsx` | 拆分/合并/改名/排序/封面/来源分配/素材数量 |
| `src/components/Studio.tsx` | main/detail/sku 分组、结构变更后阻止误生成、SKU 来源标识 |
| `src/App.tsx` | 修复刷新后项目不回填（localStorage 读取与清理竞态） |

## 2. 验收证据

1. **两 SKU 端到端**：一张链接内两个 SKU，各 1 张 SKU 图 + 共享主图/详情（绑定主推 SKU），共 4 张素材全部 completed。
2. **不串款（像素级）**：在商品固定放置区（left 75, top 62, 650×550）比对，款一图与原图 1 差异 3.31、与原图 2 差异 21.76；款二相反（21.72 / 3.27）。
3. **手动重试**：点击单张素材的"重新生成"后，仅该文件被重写（mtime 07:12:10 vs 其余 07:11:51），其余素材不变，计数 4/4 → 3/4 → 4/4。
4. **导出**：`GET /api/projects/:id/export.zip` 返回 200 / application/zip / `listing-<id>.zip`。
5. **测试**：`node --test --test-isolation=none tests/*.test.ts` → 15 pass / 0 fail；`tsc --noEmit` 通过；Vite 生产构建通过。
6. **隔离**：验收使用 `PORT=8790` 与独立 `DATA_DIR`，未触碰日常数据；结束后已停止服务并清理临时数据与脚本。

## 3. 已知限制

- **代理浏览器里的文件上传**：通过 CDP 注入的本地文件在页面内 `fetch` 时无法被读取（`TypeError: Failed to fetch`），属于本验证环境的限制，不是应用缺陷；同一接口用真实字节的 multipart 请求正常。普通用户在系统文件对话框选图不受影响。
- **当前渲染仍是整体贴图**：商品像素直接来自原图，但没有"蒙版隔离 + 独立背景 + 独立阴影/倒影"的分层，严格一致性链条要到阶段 2 才成立。
- **未实现**：蒙版编辑器、商品层锁定、AI 空背景生成、三种操作模式、模型能力矩阵落地、AI 自主管理与审稿、高级编辑。

## 4. 建议下一步

进入阶段 2：先做蒙版确认与不可变商品 PNG，再做模板化分层渲染，最后接空背景生成。理由是它是"不改变商品本身"这条红线的唯一硬保证，也是后续所有自动化的前置条件。
