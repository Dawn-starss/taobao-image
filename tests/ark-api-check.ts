// 纯静态校验：不联网、不调用图像生成接口、不消耗额度。
// 运行：node --experimental-strip-types tests/ark-api-check.ts
import assert from "node:assert/strict";
import {
  ARK_MIN_PIXELS, ARK_MAX_PIXELS, ARK_MIN_RATIO, ARK_MAX_RATIO, ARK_PROMPT_CHAR_LIMIT,
  requestImageSize, arkRequestExtras, isSeedream4, referenceImageMime,
} from "../server/ark.ts";
import { buildAssetPrompt } from "../server/prompts.ts";
import type { Brief } from "../server/types.ts";

function checkSize(size: string): number {
  const [w, h] = size.split("x").map(Number);
  assert.ok(Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0, `非法尺寸 ${size}`);
  const ratio = w / h;
  assert.ok(ratio >= ARK_MIN_RATIO && ratio <= ARK_MAX_RATIO, `宽高比越界 ${size}`);
  const pixels = w * h;
  assert.ok(pixels >= ARK_MIN_PIXELS, `低于像素下限 ${size}`);
  assert.ok(pixels <= ARK_MAX_PIXELS, `超过像素上限 ${size}`);
  return pixels;
}

console.log("--- requestImageSize");
for (const [w, h] of [[800, 800], [750, 1000], [100, 100], [4000, 4000], [100, 10000], [10000, 100], [10000, 10000], [16, 16]] as const) {
  const size = requestImageSize(w, h);
  console.log(`  (${w},${h}) -> ${size} = ${checkSize(size)} px`);
}

console.log("--- model extras");
assert.equal(isSeedream4("volcengine/doubao-seedream-4-0-20260415"), true);
assert.equal(isSeedream4("doubao-seedream-4-0-250828"), true);
assert.equal(isSeedream4("volcengine/doubao-seedream-5-5-261028"), false);
const extras4 = arkRequestExtras("volcengine/doubao-seedream-4-0-20260415");
assert.equal(extras4.watermark, false, "水印必须显式关闭");
assert.equal(extras4.sequential_image_generation, "disabled", "4.0 必须显式禁用组图");
const extras5 = arkRequestExtras("volcengine/doubao-seedream-5-5-261028");
assert.equal(extras5.watermark, false);
assert.equal("sequential_image_generation" in extras5, false, "5.x 不支持该参数");
console.log("  4.0:", JSON.stringify(extras4));
console.log("  5.x:", JSON.stringify(extras5));

console.log("--- reference image mime");
for (const [ext, mime] of [
  [".jpg", "image/jpeg"], [".PNG", "image/png"], [".webp", "image/webp"],
  [".bmp", "image/bmp"], [".tif", "image/tiff"], [".heic", "image/heic"], [".xyz", "image/jpeg"],
] as const) {
  assert.equal(referenceImageMime(ext), mime, `mime ${ext}`);
}
console.log("  OK");

console.log("--- prompt length budget");
const brief: Brief = {
  brand: "", category: "碎花珍珠发夹", style: "简约通勤", audience: "通勤女性",
  extraInfo: "手工制作，适合日常佩戴".repeat(20),
};
const prompt = buildAssetPrompt("main", "白底主图", brief, "把背景换成浅米色".repeat(20));
console.log(`  length = ${prompt.length} / ${ARK_PROMPT_CHAR_LIMIT}`);
assert.ok(prompt.length <= ARK_PROMPT_CHAR_LIMIT, "提示词超过 300 字建议上限");
assert.ok(prompt.includes("生成一张"), "必须明确写「生成一张」，避免组图语义");
console.log(prompt);

console.log("ARK-API-STATIC-PASS");
