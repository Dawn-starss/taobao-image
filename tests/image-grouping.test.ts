import test from 'node:test';
import assert from 'node:assert/strict';
import { featureDistance, suggestGroups, type ImageFeature } from '../src/lib/imageGrouping.ts';

function feature(colorBin: number, hashOffset = 0): ImageFeature {
  const histogram = Array<number>(24).fill(0); histogram[12] = 1;
  const colorHistogram = Array<number>(24).fill(0); colorHistogram[colorBin] = 1;
  const hash = Array<number>(64).fill(0); for (let index = 0; index < hash.length; index++) hash[index] = (index + hashOffset) % 2;
  return { width: 640, height: 640, histogram, colorHistogram, hash: hash.join(''), backgroundRatio: .65 };
}

test('auto grouping keeps the same dominant hue together', () => {
  const groups = suggestGroups([{ feature: feature(2) }, { feature: feature(2, 3) }]);
  assert.equal(groups[0], groups[1]);
});

test('auto grouping separates products with different dominant hues', () => {
  const groups = suggestGroups([{ feature: feature(2) }, { feature: feature(12) }, { feature: feature(19) }]);
  assert.equal(new Set(groups).size, 3);
});

test('color histogram distance dominates a shared white background', () => {
  assert.ok(featureDistance(feature(2), feature(12)) > 1.15);
});
