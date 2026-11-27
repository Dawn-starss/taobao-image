import assert from "node:assert/strict";
import type { FreeformRequest } from "../server/schemas.ts";
import {
  appendAspectRatio, arkRequestExtras, maxGroupImages, modelCapabilities,
  normalizeTier, requestImageSize, validateReferenceImage,
} from "../server/ark.ts";
import { buildFreeformRequest, summarizeRequest } from "../server/freeform.ts";

const model4 = "volcengine/doubao-seedream-4-0-20260415";
const model55 = "doubao-seedream-5-5-261028";
const base: FreeformRequest = {
  prompt: "一只橘猫趴在洒满阳光的窗台上，暖色调胶片摄影",
  sizeMode: "tier",
  tier: "1K",
  aspectRatio: "16:9",
  optimizeMode: "standard",
  groupImages: false,
  maxImages: 4,
  watermark: false,
};

// 1. 能力矩阵
const c4 = modelCapabilities(model4);
assert.equal(c4.family, "4.0");
assert.deepEqual(c4.tiers, ["1K", "2K", "4K"]);
assert.equal(c4.maxPixels, 16_777_216);
assert.equal(c4.maxReferences, 14);
assert.equal(c4.groupImages, true);
assert.equal(c4.stream, true);
assert.equal(c4.fastPrompt, true);
assert.equal(c4.outputFormat, false);
assert.equal(c4.arkExtras, true);
const c55 = modelCapabilities(model55);
assert.equal(c55.family, "5.5");
assert.equal(c55.fastPrompt, false);
assert.equal(c55.maxReferences, 10);
assert.equal(c55.transparentBackground, true);
assert.equal(modelCapabilities("gpt-image-1").arkExtras, false);

// 2. 档位模式：自然语言宽高比、水印关闭、单图显式 disabled
const one = buildFreeformRequest(base, model4, []);
assert.equal(one.size, "1K");
assert.equal(one.body.model, model4);
assert.equal(one.body.response_format, "b64_json");
assert.equal(one.body.watermark, false);
assert.equal(one.body.sequential_image_generation, "disabled");
assert.ok(one.prompt.includes("宽高比为16:9"));
assert.equal(one.maxImages, 1);
assert.equal(appendAspectRatio("画面里有比例说明", "1:1"), "画面里有比例说明");
assert.equal(normalizeTier("4K", model4), "4K");
assert.equal(normalizeTier("1.5K", model4), "1K");

// 3. 精确尺寸换算
assert.equal(requestImageSize(800, 800), "1016x1016");
assert.equal(requestImageSize(750, 1000), "880x1176");
assert.equal(requestImageSize(10000, 10000), "4016x4016");
const exact = buildFreeformRequest({ ...base, sizeMode: "exact", exactWidth: 750, exactHeight: 1000 }, model4, []);
assert.equal(exact.size, "880x1176");
const capped = requestImageSize(4000, 4000, 4_624_220);
const [cw, ch] = capped.split("x").map(Number);
assert.ok(cw * ch <= 4_624_220 && cw * ch >= 921_600);

// 4. 组图 + 多参考图 + fast + 水印
const refs = ["data:image/png;base64,AAA", "data:image/png;base64,BBB"];
const group = buildFreeformRequest({ ...base, groupImages: true, maxImages: 8, optimizeMode: "fast", watermark: true }, model4, refs);
assert.deepEqual(group.body.image, refs);
assert.equal(group.body.sequential_image_generation, "auto");
assert.equal((group.body.sequential_image_generation_options as { max_images: number }).max_images, 8);
assert.equal((group.body.optimize_prompt_options as { mode: string }).mode, "fast");
assert.equal(group.body.watermark, true);
assert.ok(group.warnings.some(item => item.includes("消耗对应张数的额度")));
assert.equal(maxGroupImages(model4, 12, 10), 3);

// 5. 5.5 不支持组图与 fast，会降级并给出提示
const b55 = buildFreeformRequest({ ...base, groupImages: true, optimizeMode: "fast" }, model55, [refs[0]]);
assert.equal(b55.body.sequential_image_generation, undefined);
assert.equal(b55.body.optimize_prompt_options, undefined);
assert.equal(b55.maxImages, 1);
assert.ok(b55.warnings.some(item => item.includes("不支持组图")));
assert.ok(b55.warnings.some(item => item.includes("不支持极速")));

// 6. 未知模型只发送基础字段，避免塞入无效参数
const unknown = buildFreeformRequest(base, "gpt-image-1", []);
assert.equal(unknown.body.watermark, undefined);
assert.equal(unknown.body.sequential_image_generation, undefined);
assert.deepEqual(arkRequestExtras("gpt-image-1"), {});

// 7. 输入图本地校验
assert.equal(validateReferenceImage(100, 100, 1000), null);
assert.match(validateReferenceImage(10, 10, 1000) ?? "", /14 像素/);
assert.match(validateReferenceImage(100, 100, 31 * 1024 * 1024) ?? "", /30MB/);
assert.match(validateReferenceImage(10000, 10000, 1000) ?? "", /3600 万/);

// 8. 历史记录不落 base64
const summary = summarizeRequest(group.body);
assert.equal(typeof summary.image, "string");
assert.ok(!JSON.stringify(summary).includes("base64,AAA"));

console.log("FREEFORM-STATIC-PASS", JSON.stringify({
  model4: c4.family, tierMode: one.size, exactMode: exact.size, capped, groupMax: group.maxImages,
  extras4: arkRequestExtras(model4), extras55: arkRequestExtras(model55),
}));