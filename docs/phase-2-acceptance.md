# 阶段 2 验收记录

日期：2026-11-27
范围：蒙版编辑、不可变商品层、本地分层渲染、素材锁定与本地重排。未调用任何真实图像生成接口（用量 0）。

## 1. 交付内容

| 位置 | 内容 |
| --- | --- |
| `server/productLayer.ts` | `autoMask`（Alpha / 白底亮度阈值）、`buildProductLayer`（原图 RGB + 蒙版 Alpha）、`orientedSource`、`validateMaskPng`、sha256 |
| `server/masks.ts` | 自动分割预览、保存草稿（灰度 PNG，白=保留）、确认商品层、失效文件读取保护 |
| `server/layout.ts` | clean/editorial/poster 模板、调色板、安全区换行与溢出检查、默认模板与排版参数归一化 |
| `server/image.ts` | 分层合成：背景 SVG → 独立阴影 → 锁定商品 PNG → SVG 文字；商品超界按可视范围裁剪并记录 warning |
| `server/generation.ts` | 渲染优先用已确认商品层；锁定素材跳过批量生成、拒绝重新生成；`relayout` 本地重排；`setAssetLock` |
| `server/app.ts` | 新增蒙版自动/保存/确认/读取、商品层读取、素材锁定与本地重排接口 |
| `server/project.ts` | 换封面或改来源后蒙版与商品层自动失效；重建素材时保留 layout 与 locked |
| `src/components/MaskEditor.tsx` | 保留/擦除笔刷、笔刷大小、重新自动分割、保存草稿、确认并锁定、商品层预览与哈希 |
| `src/components/AssetCard.tsx`、`Studio.tsx`、`Icon.tsx`、`styles.css` | 锁定徽标与禁用重新生成、预览内本地排版面板、批量生成跳过锁定的提示 |

接口：

- `POST /api/projects/:id/skus/:skuId/mask/auto` → 草稿蒙版 data URL、覆盖率、类型。
- `PUT /api/projects/:id/skus/:skuId/mask`（`image/png` 原始字节，25MB）→ 保存草稿并标记待确认。
- `POST /api/projects/:id/skus/:skuId/mask/confirm` → 生成不可变商品层与哈希。
- `GET /api/projects/:id/skus/:skuId/mask.png`、`.../product-layer.png` → 仅在项目仍记录该文件时返回，否则 404。
- `PATCH /api/projects/:id/assets/:assetId` `{locked}`；`POST /api/projects/:id/assets/:assetId/relayout` 本地重排。

## 2. 验收证据

1. **原商品 RGB 不被修改（像素级）**：320×320 白底 + 120×120 色块，自动蒙版、保存、确认后读取商品层：中心像素 `[182,91,80,255]` 与源色一致，角落 alpha < 20；商品层 sha256 与 `productLayerHash` 完全一致。
2. **蒙版复用与失效**：确认后再次生成沿用商品层；换 SKU 封面后 `maskStatus` 回到 `pending`、路径清空，旧商品层接口返回 404，不会误用旧蒙版。
3. **本地重排无图像请求**：预览内选「氛围海报」、商品 110%、水平 12、垂直 -8，点击重新合成后 provider 从 `sharp-offline` 变为 `sharp-local`，layout 落盘；接口 200，图片字节变化。
4. **素材锁**：锁定后重新生成接口 409、本地重排 409、按钮禁用；批量生成只处理未锁定素材，提示「已开始生成 2 张图片，1 张已锁定会跳过」，锁定素材保持 `sharp-local` 与原 layout。
5. **三 SKU 离线验收**：3 个 SKU、素材计划 main 1 / detail 1 / SKU 1 → 5 张素材；3 张 SKU 图各自只绑定一个 SKU，中心像素分别为红/蓝/绿主色，无串款。
6. **蒙版编辑实测**：真实商品图（非白底）自动蒙版为「白底阈值 · 保留约 100%」，属预期；擦除笔刷可从画布上擦出透明区并保存为灰度蒙版，确认后显示「商品层已确认」、蒙版哈希 `349aee560ec8…`、商品层哈希 `5b1e0625d61e…`。
7. **质量门**：`node --test --test-isolation=none tests/*.test.ts` → 18 pass / 0 fail；`tsc --noEmit` 通过；Vite 生产构建通过（39 modules，dist CSS 44.99 kB / JS 297.62 kB）。
8. **隔离**：验收使用 `PORT=8792` 与独立 `DATA_DIR`，未触碰日常数据；结束后停止服务并清理临时数据、脚本与截图。

## 3. 已知限制

- **自动分割只覆盖透明 PNG 与白底图**：真实拍摄场景（桌面、布景）默认保留约 100%，需要手工擦除；本地学习型分割（rembg/BiRefNet/SAM）留作后续增量，不阻塞基础链路。
- **蒙版编辑器暂无缩放、撤销、羽化滑杆**：笔刷本身是径向渐变软边；细节（镂空、反光、发丝）需放大后逐笔处理，当前只能靠浏览器缩放。
- **模板只有三套**（净白、杂志、海报），安全区换行与裁剪提示已生效；商品超界会裁剪并写 warning，不做自动缩放纠偏。
- **AI 链路尚未消费商品层**：严格模式的空背景生成与 AI 合成在阶段 4 接入；当前 `ai` 生成仍走整图参考，商品层只服务本地分层渲染。
- **SKU 换封面/改来源会使蒙版失效**：这是有意的安全行为，需重新确认；同一来源图内改商品名、价格不会失效。

## 4. 建议下一步

进入阶段 3：一键自动 / 轻量定制 / 高级编辑三种模式与创意规划，让零输入也能形成素材计划；随后阶段 4 把空背景生成接到商品层上，保持「商品像素只来自原图」这条红线。
