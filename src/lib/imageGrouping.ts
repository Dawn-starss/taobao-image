export interface ImageFeature { width: number; height: number; histogram: number[]; colorHistogram: number[]; hash: string; backgroundRatio: number }

function hex(r: number, g: number, b: number) { return '#' + [r, g, b].map(value => Math.round(value).toString(16).padStart(2, '0')).join('') }

/** Local-only visual features for conservative product grouping. */
export async function inspectImage(file: File): Promise<ImageFeature> {
  const url = URL.createObjectURL(file)
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image(); element.onload = () => resolve(element); element.onerror = () => reject(new Error('图片读取失败')); element.src = url
    })
    const canvas = document.createElement('canvas'); canvas.width = 48; canvas.height = 48
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('当前浏览器不支持本地图片分析')
    context.drawImage(image, 0, 0, 48, 48)
    const { data } = context.getImageData(0, 0, 48, 48)
    const histogram = Array<number>(24).fill(0); const colorHistogram = Array<number>(24).fill(0); const grays: number[] = []; let background = 0; let saturatedPixels = 0
    for (let index = 0; index < data.length; index += 4) {
      const [r, g, b, a] = [data[index], data[index + 1], data[index + 2], data[index + 3]]
      const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min
      histogram[Math.min(23, Math.floor((r + g + b) / 3 / 256 * 24))] += 1
      grays.push((r + g + b) / 3)
      if (a < 24 || (min > 238 && max - min < 18)) background += 1
      else if (delta > 0 && delta / Math.max(1, max) > .2) {
        const hue = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4
        colorHistogram[Math.min(23, Math.floor(((hue * 60 + 360) % 360) / 15))] += 1
        saturatedPixels += 1
      }
    }
    const total = grays.length; const mean = grays.reduce((sum, value) => sum + value, 0) / total
    let variance = 0; for (const value of grays) variance += (value - mean) ** 2
    const bits: string[] = []
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const index = (y * 6 + 2) * 48 + x * 6 + 2; bits.push(data[index * 4] + data[index * 4 + 1] * 2 + data[index * 4 + 2] * 4 > 255 ? '1' : '0')
    }
    const sum = histogram.reduce((value, count) => value + count, 0) || 1
    return { width: image.naturalWidth, height: image.naturalHeight, histogram: histogram.map(count => count / sum), colorHistogram: colorHistogram.map(count => count / Math.max(1, saturatedPixels)), hash: bits.join(''), backgroundRatio: background / total, note: hex(data[0], data[1], data[2]), variance } as ImageFeature & { note: string; variance: number }
  } finally { URL.revokeObjectURL(url) }
}

export function featureDistance(left: ImageFeature, right: ImageFeature) {
  let distance = 0
  for (let index = 0; index < left.histogram.length; index++) distance += Math.abs(left.histogram[index] - right.histogram[index])
  let colorDistance = 0
  for (let index = 0; index < left.colorHistogram.length; index++) colorDistance += Math.abs(left.colorHistogram[index] - right.colorHistogram[index])
  distance += colorDistance * 1.5
  let different = 0
  for (let index = 0; index < left.hash.length; index++) if (left.hash[index] !== right.hash[index]) different += 1
  const aspectDelta = Math.abs(left.width / left.height - right.width / right.height)
  return distance * 2 + different / 64 + Math.min(1, aspectDelta) * .25
}

export function suggestGroups<T extends { feature: ImageFeature }>(items: T[]): string[] {
  const parent = items.map((_, index) => index)
  const find = (index: number): number => parent[index] === index ? index : (parent[index] = find(parent[index]))
  const union = (a: number, b: number) => { a = find(a); b = find(b); if (a !== b) parent[b] = a }
  for (let left = 0; left < items.length; left++) for (let right = left + 1; right < items.length; right++) {
    // Different dominant hue/brightness distributions are not merged just for sharing a white background.
    if (featureDistance(items[left].feature, items[right].feature) < 1.15) union(left, right)
  }
  return items.map((_, index) => 'group-' + find(index))
}
