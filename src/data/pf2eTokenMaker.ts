// Zero-AI, pure client-side Foundry VTT pop-out token generator built around the user's PSD template.
// Features:
//  - Perceptual CIE Lab chroma-weighted geodesic background removal (multi-cluster K=5 border model + Sobel edge walls)
//  - Background-aware enclosed pocket removal (clears sky/grey gaps between hair & neck while protecting the face)
//  - O(N) Guided Image Filter for smooth, hair-hugging anti-aliased alpha mattes + edge fringe decontamination
//  - Smart portrait auto-framing (detects finished top/side details vs cropped bottom/side source borders)
//  - 3D pop-out composition over the PSD notched stone ring with subtle cast rim shadow & optional ring tinting
//  - Interactive session API for live 60 FPS pan/zoom, sensitivity, backdrop mode, and manual Restore/Erase brush

const ASSET_BASE = ((import.meta as any).env?.BASE_URL ?? '/') + 'assets/pf2e-token/'

export const TOKEN_SIZE = 512
// Geometry matching public/assets/pf2e-token/ring.webp & backdrop.webp (extracted from PSD 479x498)
const PSD_W = 479
const PSD_H = 498
const RING_SCALE = 472 / PSD_W
export const RING_DST_W = Math.round(PSD_W * RING_SCALE)
export const RING_DST_H = Math.round(PSD_H * RING_SCALE)
export const RING_OFF_X = Math.round((TOKEN_SIZE - RING_DST_W) / 2)
export const RING_OFF_Y = TOKEN_SIZE - RING_DST_H - 6
export const RING_CX = RING_OFF_X + 238.5 * RING_SCALE
export const RING_CY = RING_OFF_Y + 258.0 * RING_SCALE
export const RING_INNER_R = 197.5 * RING_SCALE
export const RING_OUTER_R = 238.0 * RING_SCALE

export type TokenBackdropMode = 'auto' | 'dark' | 'original' | 'color'

export interface TokenMakerOptions {
  backdropMode: TokenBackdropMode
  backdropColor: string
  /** null = original PSD stone ring, 'auto' = extract accent color from portrait, or '#rrggbb' */
  ringTint: string | null
  /** 0..100 (default 50). Higher removes more background, lower keeps more foreground. */
  sensitivity: number
  /** 0..100 (default 58). Controls how far down from the top finished details may pop over the ring. */
  popoutHorizon: number
  /** Cast a subtle 3D drop shadow from pop-out hair/details onto the stone ring rim. */
  popoutShadow: boolean
  /** Relative zoom multiplier on top of smart auto-framing (default 1.0). */
  zoom: number
  /** Horizontal offset in token px on top of smart auto-framing (default 0). */
  offsetX: number
  /** Vertical offset in token px on top of smart auto-framing (default 0). */
  offsetY: number
}

export const DEFAULT_TOKEN_OPTIONS: TokenMakerOptions = {
  backdropMode: 'auto',
  backdropColor: '#1a1622',
  ringTint: null,
  sensitivity: 50,
  popoutHorizon: 58,
  popoutShadow: true,
  zoom: 1,
  offsetX: 0,
  offsetY: 0,
}

export const RING_TINT_PRESETS: Array<{ id: string; label: string; value: string | null; swatch: string }> = [
  { id: 'orig', label: 'Оригинал', value: null, swatch: '#4a454d' },
  { id: 'auto', label: 'Авто', value: 'auto', swatch: 'conic-gradient(#c9a227, #8b2e4a, #3d6b8e, #3ea86b, #c9a227)' },
  { id: 'crimson', label: 'Багровый', value: '#8e2d48', swatch: '#8e2d48' },
  { id: 'steel', label: 'Сталь', value: '#5c728a', swatch: '#5c728a' },
  { id: 'gold', label: 'Золото', value: '#b89038', swatch: '#b89038' },
  { id: 'emerald', label: 'Изумруд', value: '#2f7a5b', swatch: '#2f7a5b' },
  { id: 'violet', label: 'Аметист', value: '#6d4794', swatch: '#6d4794' },
]

export interface BgCluster {
  l: number
  a: number
  b: number
  r: number
  g: number
  bRgb: number
  count: number
  std: number
}

export interface PortraitMaskResult {
  alpha: Float32Array
  width: number
  height: number
  bgClusters: BgCluster[]
  alreadyCutout: boolean
  /** Spread between border color clusters in CIE Lab (high => complex multi-color painted scene) */
  borderColorSpan: number
  /** Dominant vibrant midtone hex extracted from the foreground (for optional 'auto' ring tint) */
  accentHex: string
}

export interface AutoTokenFrame {
  scale: number
  drawX: number
  drawY: number
  drawW: number
  drawH: number
  topCropped: boolean
  botCropped: boolean
  leftCropped: boolean
  rightCropped: boolean
  recommendedBackdrop: 'dark' | 'original'
}

// =====================================================================================
// 1. Pure Algorithmic Foreground Segmentation (CIE Lab Geodesic + Guided Image Filter)
// =====================================================================================

const CHROMA_W = 1.45

function srgbToLin(c: number): number {
  const v = c / 255
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
}

function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const rl = srgbToLin(r)
  const gl = srgbToLin(g)
  const bl = srgbToLin(b)
  let x = (rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375) / 0.95047
  let y = (rl * 0.2126729 + gl * 0.7151522 + bl * 0.0721750) / 1.00000
  let z = (rl * 0.0193339 + gl * 0.1191920 + bl * 0.9503041) / 1.08883
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  x = f(x)
  y = f(y)
  z = f(z)
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
}

function kMeansLab(samples: Array<[number, number, number, number, number, number]>, k = 5, iters = 12): BgCluster[] {
  if (!samples.length) return [{ l: 50, a: 0, b: 0, r: 128, g: 128, bRgb: 128, count: 1, std: 12 }]
  const kk = Math.min(k, samples.length)
  const centers = Array.from({ length: kk }, (_, i) => {
    const s = samples[Math.floor((i * samples.length) / kk)]
    return { l: s[0], a: s[1], b: s[2], r: s[3], g: s[4], bRgb: s[5], count: 0 }
  })
  const assign = new Int32Array(samples.length)

  for (let it = 0; it < iters; it++) {
    const sumL = new Float64Array(kk)
    const sumA = new Float64Array(kk)
    const sumB = new Float64Array(kk)
    const sumR = new Float64Array(kk)
    const sumG = new Float64Array(kk)
    const sumBl = new Float64Array(kk)
    const cnt = new Int32Array(kk)

    for (let i = 0; i < samples.length; i++) {
      const s = samples[i]
      let best = 0
      let bestD = Infinity
      for (let c = 0; c < kk; c++) {
        const dl = s[0] - centers[c].l
        const da = (s[1] - centers[c].a) * CHROMA_W
        const db = (s[2] - centers[c].b) * CHROMA_W
        const d = dl * dl + da * da + db * db
        if (d < bestD) { bestD = d; best = c }
      }
      assign[i] = best
      sumL[best] += s[0]
      sumA[best] += s[1]
      sumB[best] += s[2]
      sumR[best] += s[3]
      sumG[best] += s[4]
      sumBl[best] += s[5]
      cnt[best]++
    }

    for (let c = 0; c < kk; c++) {
      if (cnt[c] > 0) {
        centers[c].l = sumL[c] / cnt[c]
        centers[c].a = sumA[c] / cnt[c]
        centers[c].b = sumB[c] / cnt[c]
        centers[c].r = sumR[c] / cnt[c]
        centers[c].g = sumG[c] / cnt[c]
        centers[c].bRgb = sumBl[c] / cnt[c]
        centers[c].count = cnt[c]
      }
    }
  }

  const varSum = new Float64Array(kk)
  for (let i = 0; i < samples.length; i++) {
    const c = assign[i]
    const s = samples[i]
    const dl = s[0] - centers[c].l
    const da = (s[1] - centers[c].a) * CHROMA_W
    const db = (s[2] - centers[c].b) * CHROMA_W
    varSum[c] += dl * dl + da * da + db * db
  }

  const out: BgCluster[] = []
  for (let c = 0; c < kk; c++) {
    if (centers[c].count > 0) {
      out.push({
        ...centers[c],
        std: Math.max(5, Math.min(28, Math.sqrt(varSum[c] / centers[c].count))),
      })
    }
  }
  return out
}

function nearestClusterDist(l: number, a: number, b: number, clusters: BgCluster[]): number {
  let best = Infinity
  for (let i = 0; i < clusters.length; i++) {
    const c = clusters[i]
    const dl = l - c.l
    const da = (a - c.a) * CHROMA_W
    const db = (b - c.b) * CHROMA_W
    const d = Math.sqrt(dl * dl + da * da + db * db)
    if (d < best) best = d
  }
  return best
}

export function boxFilterFloat(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h)
  const dst = new Float32Array(w * h)
  const inv = 1 / (2 * r + 1)
  for (let y = 0; y < h; y++) {
    const row = y * w
    let sum = src[row] * (r + 1)
    for (let x = 1; x <= r; x++) sum += src[row + Math.min(w - 1, x)]
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum * inv
      sum += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)]
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = tmp[x] * (r + 1)
    for (let y = 1; y <= r; y++) sum += tmp[Math.min(h - 1, y) * w + x]
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum * inv
      sum += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x]
    }
  }
  return dst
}

function guidedFilterGray(guide: Float32Array, p: Float32Array, w: number, h: number, r = 3, eps = 0.002): Float32Array {
  const n = w * h
  const meanI = boxFilterFloat(guide, w, h, r)
  const meanP = boxFilterFloat(p, w, h, r)
  const ip = new Float32Array(n)
  const ii = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    ip[i] = guide[i] * p[i]
    ii[i] = guide[i] * guide[i]
  }
  const meanIP = boxFilterFloat(ip, w, h, r)
  const meanII = boxFilterFloat(ii, w, h, r)
  const a = new Float32Array(n)
  const b = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const covIP = meanIP[i] - meanI[i] * meanP[i]
    const varI = meanII[i] - meanI[i] * meanI[i]
    a[i] = covIP / (varI + eps)
    b[i] = meanP[i] - a[i] * meanI[i]
  }
  const meanA = boxFilterFloat(a, w, h, r)
  const meanB = boxFilterFloat(b, w, h, r)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    out[i] = Math.max(0, Math.min(1, meanA[i] * guide[i] + meanB[i]))
  }
  return out
}

class MinHeap {
  private k: number[] = []
  private v: number[] = []
  get size(): number { return this.k.length }
  push(key: number, val: number): void {
    let i = this.k.length
    this.k.push(key)
    this.v.push(val)
    while (i > 0) {
      const p = (i - 1) >> 1
      if (this.k[p] <= key) break
      this.k[i] = this.k[p]
      this.v[i] = this.v[p]
      i = p
    }
    this.k[i] = key
    this.v[i] = val
  }
  pop(): { key: number; val: number } {
    const topV = this.v[0]
    const topK = this.k[0]
    const lastK = this.k.pop()!
    const lastV = this.v.pop()!
    const n = this.k.length
    if (n > 0) {
      let i = 0
      while (true) {
        const l = (i << 1) + 1
        const r = l + 1
        let sm = i
        if (l < n && this.k[l] < lastK) sm = l
        if (r < n && this.k[r] < (sm === i ? lastK : this.k[sm])) sm = r
        if (sm === i) break
        this.k[i] = this.k[sm]
        this.v[i] = this.v[sm]
        i = sm
      }
      this.k[i] = lastK
      this.v[i] = lastV
    }
    return { key: topK, val: topV }
  }
}

function extractForegroundAccentHex(rgba: Uint8ClampedArray, alpha: Float32Array): string {
  // Find a rich, medium-saturated color from foreground pixels for optional 'auto' ring tinting
  let bestScore = 0
  let sumR = 0
  let sumG = 0
  let sumB = 0
  let sumW = 0
  const step = Math.max(1, Math.floor(alpha.length / 4500))
  for (let i = 0; i < alpha.length; i += step) {
    if (alpha[i] < 0.7) continue
    const r = rgba[i * 4]
    const g = rgba[i * 4 + 1]
    const b = rgba[i * 4 + 2]
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    const lum = (max + min) / 510
    const sat = max === 0 ? 0 : (max - min) / max
    // Favor rich midtones (avoid skin beige wash, pure black, pure white)
    if (lum < 0.14 || lum > 0.84 || sat < 0.18) continue
    const w = sat * sat * (1 - Math.abs(lum - 0.45) * 1.4)
    if (w > 0.04) {
      sumR += r * w
      sumG += g * w
      sumB += b * w
      sumW += w
      if (w > bestScore) bestScore = w
    }
  }
  if (sumW < 0.5 || bestScore < 0.05) return '#6b5f73'
  const r = Math.max(40, Math.min(200, Math.round(sumR / sumW)))
  const g = Math.max(40, Math.min(200, Math.round(sumG / sumW)))
  const b = Math.max(40, Math.min(200, Math.round(sumB / sumW)))
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`
}

/**
 * Pure deterministic script portrait background removal (no ML/AI, runs in ~40-90ms).
 * Accepts raw RGBA bytes at working resolution (recommended max side ~280-320px).
 */
export function segmentPortraitMask(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  sensitivity = 50,
): PortraitMaskResult {
  const n = w * h

  // 1. Already-transparent PNG shortcut
  let borderTrans = 0
  let borderTotal = 0
  for (let x = 0; x < w; x++) {
    borderTotal++
    if (rgba[x * 4 + 3] < 40) borderTrans++
  }
  for (let y = 0; y < Math.floor(h * 0.75); y++) {
    borderTotal += 2
    if (rgba[y * w * 4 + 3] < 40) borderTrans++
    if (rgba[(y * w + w - 1) * 4 + 3] < 40) borderTrans++
  }
  if (borderTrans / Math.max(1, borderTotal) > 0.25) {
    const out = new Float32Array(n)
    for (let i = 0; i < n; i++) out[i] = rgba[i * 4 + 3] / 255
    return {
      alpha: out,
      width: w,
      height: h,
      bgClusters: [],
      alreadyCutout: true,
      borderColorSpan: 0,
      accentHex: extractForegroundAccentHex(rgba, out),
    }
  }

  // 2. Convert to CIE Lab + Grayscale guide
  const L = new Float32Array(n)
  const A = new Float32Array(n)
  const B = new Float32Array(n)
  const gray = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4]
    const g = rgba[i * 4 + 1]
    const b = rgba[i * 4 + 2]
    const [l, a, bv] = rgbToLab(r, g, b)
    L[i] = l
    A[i] = a
    B[i] = bv
    gray[i] = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  }

  // 3. Chroma-weighted Lab edge gradient (Sobel/Scharr hybrid)
  const grad = new Float32Array(n)
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      const gxl = (L[i + 1] - L[i - 1]) * 0.5 + (L[i - w + 1] - L[i - w - 1] + L[i + w + 1] - L[i + w - 1]) * 0.25
      const gyl = (L[i + w] - L[i - w]) * 0.5 + (L[i + w - 1] - L[i - w - 1] + L[i + w + 1] - L[i - w + 1]) * 0.25
      const gxa = (A[i + 1] - A[i - 1]) * 0.5 * CHROMA_W
      const gya = (A[i + w] - A[i - w]) * 0.5 * CHROMA_W
      const gxb = (B[i + 1] - B[i - 1]) * 0.5 * CHROMA_W
      const gyb = (B[i + w] - B[i - w]) * 0.5 * CHROMA_W
      grad[i] = Math.sqrt(gxl * gxl + gyl * gyl + gxa * gxa + gya * gya + gxb * gxb + gyb * gyb)
    }
  }

  // 4. Sample border background seeds (top + upper 62% of left & right edges, avoiding cropped lower torso)
  const borderSamples: Array<[number, number, number, number, number, number]> = []
  const sideMaxY = Math.floor(h * 0.62)
  const seedIndices: number[] = []
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < Math.min(3, h); y++) {
      const i = y * w + x
      borderSamples.push([L[i], A[i], B[i], rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]])
      if (y === 0) seedIndices.push(i)
    }
  }
  for (let y = 3; y < sideMaxY; y++) {
    for (const x of [0, 1, w - 2, w - 1]) {
      if (x < 0 || x >= w) continue
      const i = y * w + x
      borderSamples.push([L[i], A[i], B[i], rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]])
      if (x === 0 || x === w - 1) seedIndices.push(i)
    }
  }
  const bgClusters = kMeansLab(borderSamples, 5, 12)
  const avgBgStd = bgClusters.reduce((s, c) => s + c.std * c.count, 0) / Math.max(1, borderSamples.length)

  // Measure max perceptual span between major border clusters (> 28 => complex multi-color painted scene!)
  const majorClusters = bgClusters.filter((c) => c.count >= borderSamples.length * 0.08)
  let borderColorSpan = 0
  for (let i = 0; i < majorClusters.length; i++) {
    for (let j = i + 1; j < majorClusters.length; j++) {
      const dl = majorClusters[i].l - majorClusters[j].l
      const da = majorClusters[i].a - majorClusters[j].a
      const db = majorClusters[i].b - majorClusters[j].b
      const d = Math.sqrt(dl * dl + da * da + db * db)
      if (d > borderColorSpan) borderColorSpan = d
    }
  }

  // 5. Edge-aware geodesic Dijkstra from outer border seeds
  const dist = new Float32Array(n)
  dist.fill(1e9)
  const heap = new MinHeap()
  for (const idx of seedIndices) {
    const d0 = nearestClusterDist(L[idx], A[idx], B[idx], bgClusters)
    if (d0 < Math.max(26, avgBgStd * 2.5)) {
      dist[idx] = d0 * 0.15
      heap.push(dist[idx], idx)
    }
  }

  const clampedSens = Math.max(0, Math.min(100, sensitivity))
  const sensScale = Math.pow(2, (50 - clampedSens) / 34)
  const dx8 = [-1, 1, 0, 0, -1, 1, -1, 1]
  const dy8 = [0, 0, -1, 1, -1, -1, 1, 1]
  const stepMul = [1, 1, 1, 1, 1.414, 1.414, 1.414, 1.414]

  while (heap.size > 0) {
    const { key: curD, val: idx } = heap.pop()
    if (curD > dist[idx] + 1e-4) continue
    const x = idx % w
    const y = (idx - x) / w
    const l0 = L[idx]
    const a0 = A[idx]
    const b0 = B[idx]

    for (let k = 0; k < 8; k++) {
      const nx = x + dx8[k]
      const ny = y + dy8[k]
      if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue
      const nIdx = ny * w + nx
      const dl = L[nIdx] - l0
      const da = (A[nIdx] - a0) * CHROMA_W
      const db = (B[nIdx] - b0) * CHROMA_W
      const stepColor = Math.sqrt(dl * dl + da * da + db * db)
      const bgD = nearestClusterDist(L[nIdx], A[nIdx], B[nIdx], bgClusters)
      const edgeWall = grad[nIdx] > 7.5 ? (grad[nIdx] - 7.5) * 1.25 : 0
      const jumpPenalty = stepColor > 5.5 ? Math.pow(stepColor - 5.5, 1.25) * 0.95 : stepColor * 0.16
      const bgPull = bgD > 9 ? (bgD - 9) * 0.34 : 0
      const nd = curD + (0.07 + jumpPenalty + edgeWall + bgPull) * stepMul[k]
      if (nd < dist[nIdx]) {
        dist[nIdx] = nd
        heap.push(nd, nIdx)
      }
    }
  }

  // 6. Adaptive threshold separating connected BG from FG
  const centerVals: number[] = []
  for (let y = Math.floor(h * 0.24); y < Math.floor(h * 0.72); y++) {
    for (let x = Math.floor(w * 0.30); x < Math.floor(w * 0.70); x++) {
      centerVals.push(dist[y * w + x])
    }
  }
  centerVals.sort((a, b) => a - b)
  const p60Center = centerVals[Math.floor(centerVals.length * 0.60)] || 42
  const thresh = Math.max(16, Math.min(72, p60Center * 0.40)) * sensScale

  const mask = new Uint8Array(n)
  for (let i = 0; i < n; i++) mask[i] = dist[i] >= thresh ? 1 : 0

  // 7. Keep only portrait-core connected FG components
  const visited = new Uint8Array(n)
  const compId = new Int32Array(n)
  compId.fill(-1)
  const compSizes: number[] = []
  const compCoreHits: number[] = []
  const queue = new Int32Array(n)
  let cIdx = 0

  for (let i = 0; i < n; i++) {
    if (!mask[i] || visited[i]) continue
    let qh = 0
    let qt = 0
    queue[qt++] = i
    visited[i] = 1
    compId[i] = cIdx
    let size = 0
    let coreHits = 0
    while (qh < qt) {
      const u = queue[qh++]
      size++
      const ux = u % w
      const uy = (u - ux) / w
      if (ux > w * 0.22 && ux < w * 0.78 && uy > h * 0.14 && uy < h * 0.92) coreHits++
      if (ux > 0 && mask[u - 1] && !visited[u - 1]) { visited[u - 1] = 1; compId[u - 1] = cIdx; queue[qt++] = u - 1 }
      if (ux + 1 < w && mask[u + 1] && !visited[u + 1]) { visited[u + 1] = 1; compId[u + 1] = cIdx; queue[qt++] = u + 1 }
      if (uy > 0 && mask[u - w] && !visited[u - w]) { visited[u - w] = 1; compId[u - w] = cIdx; queue[qt++] = u - w }
      if (uy + 1 < h && mask[u + w] && !visited[u + w]) { visited[u + w] = 1; compId[u + w] = cIdx; queue[qt++] = u + w }
    }
    compSizes.push(size)
    compCoreHits.push(coreHits)
    cIdx++
  }

  let maxCompSize = 0
  for (let c = 0; c < compSizes.length; c++) {
    if (compCoreHits[c] > 0 && compSizes[c] > maxCompSize) maxCompSize = compSizes[c]
  }
  for (let i = 0; i < n; i++) {
    const c = compId[i]
    if (c < 0 || compCoreHits[c] === 0 || compSizes[c] < maxCompSize * 0.08) mask[i] = 0
  }

  // 8. Punch out enclosed background pockets trapped between hair braids & collar (while protecting face center!)
  const bgClose = new Uint8Array(n)
  const bgTightThresh = Math.max(9.5, Math.min(18, avgBgStd * 1.35)) * (1 / sensScale)
  for (let i = 0; i < n; i++) {
    if (!mask[i]) continue
    const d = nearestClusterDist(L[i], A[i], B[i], bgClusters)
    if (d < bgTightThresh && grad[i] < 10) bgClose[i] = 1
  }
  const pocketVis = new Uint8Array(n)
  const minPocketPx = Math.max(20, Math.round(n * 0.0006))
  for (let i = 0; i < n; i++) {
    if (!bgClose[i] || pocketVis[i]) continue
    let qh = 0
    let qt = 0
    queue[qt++] = i
    pocketVis[i] = 1
    let sumX = 0
    let sumY = 0
    let nearBoundary = 0
    while (qh < qt) {
      const u = queue[qh++]
      const ux = u % w
      const uy = (u - ux) / w
      sumX += ux
      sumY += uy
      if (ux > 0 && !mask[u - 1]) nearBoundary++
      if (ux + 1 < w && !mask[u + 1]) nearBoundary++
      if (uy > 0 && !mask[u - w]) nearBoundary++
      if (uy + 1 < h && !mask[u + w]) nearBoundary++
      if (ux > 0 && bgClose[u - 1] && !pocketVis[u - 1]) { pocketVis[u - 1] = 1; queue[qt++] = u - 1 }
      if (ux + 1 < w && bgClose[u + 1] && !pocketVis[u + 1]) { pocketVis[u + 1] = 1; queue[qt++] = u + 1 }
      if (uy > 0 && bgClose[u - w] && !pocketVis[u - w]) { pocketVis[u - w] = 1; queue[qt++] = u - w }
      if (uy + 1 < h && bgClose[u + w] && !pocketVis[u + w]) { pocketVis[u + w] = 1; queue[qt++] = u + w }
    }
    const pSize = qt
    const cxP = sumX / pSize
    const cyP = sumY / pSize
    const inFaceCore = cxP > w * 0.34 && cxP < w * 0.66 && cyP > h * 0.22 && cyP < h * 0.58
    if (pSize >= minPocketPx && !inFaceCore && (nearBoundary > 0 || pSize >= minPocketPx * 1.8)) {
      for (let j = 0; j < qt; j++) mask[queue[j]] = 0
    }
  }

  // 9. Guided Image Filter for smooth, hair-hugging anti-aliased alpha matte
  const maskF = new Float32Array(n)
  for (let i = 0; i < n; i++) maskF[i] = mask[i]
  const refined = guidedFilterGray(gray, maskF, w, h, 3, 0.002)
  const alpha = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const v = refined[i]
    if (v <= 0.16) alpha[i] = 0
    else if (v >= 0.86) alpha[i] = 1
    else {
      const t = (v - 0.16) / 0.70
      alpha[i] = t * t * (3 - 2 * t)
    }
  }

  return {
    alpha,
    width: w,
    height: h,
    bgClusters,
    alreadyCutout: false,
    borderColorSpan,
    accentHex: extractForegroundAccentHex(rgba, alpha),
  }
}

/** Computes smart pop-out framing and cropped-edge flags from a segmented portrait mask. */
export function computeAutoTokenFrame(seg: PortraitMaskResult): AutoTokenFrame {
  const { alpha, width: ww, height: wh } = seg
  let minX = ww
  let maxX = 0
  let minY = wh
  let maxY = 0
  let fgCount = 0

  for (let y = 0; y < wh; y++) {
    for (let x = 0; x < ww; x++) {
      if (alpha[y * ww + x] > 0.5) {
        fgCount++
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (fgCount < ww * wh * 0.02) {
    minX = 0
    maxX = ww - 1
    minY = 0
    maxY = wh - 1
  }

  let topTouch = 0
  let botTouch = 0
  let leftTouch = 0
  let rightTouch = 0
  for (let x = 0; x < ww; x++) {
    if (alpha[x] > 0.5) topTouch++
    if (alpha[(wh - 1) * ww + x] > 0.5) botTouch++
  }
  for (let y = 0; y < wh; y++) {
    if (alpha[y * ww] > 0.5) leftTouch++
    if (alpha[y * ww + ww - 1] > 0.5) rightTouch++
  }
  const topCropped = topTouch > ww * 0.06
  const botCropped = botTouch > ww * 0.08
  const leftCropped = leftTouch > wh * 0.12
  const rightCropped = rightTouch > wh * 0.12

  const fgH = Math.max(1, maxY - minY)
  const headBandEnd = Math.min(wh, Math.round(minY + fgH * 0.42))
  let sumX = 0
  let cntHead = 0
  let headMinX = ww
  let headMaxX = 0
  for (let y = minY; y < headBandEnd; y++) {
    for (let x = minX; x <= maxX; x++) {
      const a = alpha[y * ww + x]
      if (a > 0.5) {
        sumX += x * a
        cntHead += a
        if (x < headMinX) headMinX = x
        if (x > headMaxX) headMaxX = x
      }
    }
  }
  const headCx = cntHead > 0 ? sumX / cntHead : (minX + maxX) / 2
  const upperW = Math.max(1, headMaxX - headMinX)

  // Place finished head/hair cleanly ~8px above the stone ring rim; tuck inside if top was cropped by photo
  const desiredTopY = topCropped ? RING_CY - RING_INNER_R : RING_CY - RING_OUTER_R - 8
  const desiredBotY = RING_CY + RING_INNER_R + 6
  const targetH = desiredBotY - desiredTopY
  const effectiveSrcH = Math.min(fgH, Math.max(upperW * 1.38, fgH * 0.72))
  let scale = targetH / Math.max(1, effectiveSrcH)
  if (botCropped) {
    const botAfter = desiredTopY + (wh - minY) * scale
    if (botAfter < RING_CY + RING_INNER_R + 4) {
      scale = (RING_CY + RING_INNER_R + 4 - desiredTopY) / Math.max(1, wh - minY)
    }
  }
  const maxHeadScale = (RING_OUTER_R * 1.65) / Math.max(1, upperW)
  if (scale > maxHeadScale && !botCropped) scale = maxHeadScale

  const drawW = ww * scale
  const drawH = wh * scale
  const drawX = RING_CX - headCx * scale
  const drawY = desiredTopY - minY * scale

  // Rich multi-color painted scene -> keep original art inside ring (like Token 2); uniform bg -> dark template backdrop (like Token 1)
  const recommendedBackdrop: 'dark' | 'original' = !seg.alreadyCutout && seg.borderColorSpan >= 28 ? 'original' : 'dark'

  return {
    scale,
    drawX,
    drawY,
    drawW,
    drawH,
    topCropped,
    botCropped,
    leftCropped,
    rightCropped,
    recommendedBackdrop,
  }
}

// =====================================================================================
// 2. Browser Canvas Session, Ring Tinting & 512x512 Pop-Out Compositor
// =====================================================================================

interface TemplateAssets {
  ringData: ImageData
  backdropData: ImageData
}

let cachedAssets: Promise<TemplateAssets> | null = null

async function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`Не удалось загрузить шаблон токена: ${url}`))
    img.src = url
  })
}

async function ensureTemplateAssets(): Promise<TemplateAssets> {
  if (!cachedAssets) {
    cachedAssets = (async () => {
      const [ringImg, bgImg] = await Promise.all([
        loadImageElement(`${ASSET_BASE}ring.webp`),
        loadImageElement(`${ASSET_BASE}backdrop.webp`),
      ])
      const readScaled = (im: HTMLImageElement): ImageData => {
        const c = document.createElement('canvas')
        c.width = RING_DST_W
        c.height = RING_DST_H
        const ctx = c.getContext('2d')!
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(im, 0, 0, RING_DST_W, RING_DST_H)
        return ctx.getImageData(0, 0, RING_DST_W, RING_DST_H)
      }
      return {
        ringData: readScaled(ringImg),
        backdropData: readScaled(bgImg),
      }
    })().catch((err) => {
      cachedAssets = null
      throw err
    })
  }
  return cachedAssets
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim()
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) || 128,
      parseInt(clean[1] + clean[1], 16) || 128,
      parseInt(clean[2] + clean[2], 16) || 128,
    ]
  }
  const n = parseInt(clean.slice(0, 6), 16)
  if (!Number.isFinite(n)) return [120, 100, 120]
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export interface TokenSession {
  srcCanvas: HTMLCanvasElement
  srcW: number
  srcH: number
  workRgba: Uint8ClampedArray
  workW: number
  workH: number
  seg: PortraitMaskResult
  autoFrame: AutoTokenFrame
  /** Manual brush overrides at working resolution: 0 = auto, +1 = force FG, -1 = force BG */
  manualMask: Int8Array
  sensitivity: number
  assets: TemplateAssets
}

/** Prepares an interactive token-making session from any image Blob/File. */
export async function prepareTokenSession(blob: Blob, initialSensitivity = 50): Promise<TokenSession> {
  const [assets, bmp] = await Promise.all([ensureTemplateAssets(), createImageBitmap(blob)])

  // Keep a crisp source canvas (max 1024px) for sharp rendering even when zoomed in
  const srcScale = Math.min(1, 1024 / Math.max(bmp.width, bmp.height))
  const srcW = Math.max(16, Math.round(bmp.width * srcScale))
  const srcH = Math.max(16, Math.round(bmp.height * srcScale))
  const srcCanvas = document.createElement('canvas')
  srcCanvas.width = srcW
  srcCanvas.height = srcH
  const sCtx = srcCanvas.getContext('2d')!
  sCtx.imageSmoothingQuality = 'high'
  sCtx.drawImage(bmp, 0, 0, srcW, srcH)

  // Working grid (max 300px) for fast geodesic segmentation
  const workScale = Math.min(1, 300 / Math.max(bmp.width, bmp.height))
  const workW = Math.max(16, Math.round(bmp.width * workScale))
  const workH = Math.max(16, Math.round(bmp.height * workScale))
  const wCanvas = document.createElement('canvas')
  wCanvas.width = workW
  wCanvas.height = workH
  const wCtx = wCanvas.getContext('2d')!
  wCtx.imageSmoothingQuality = 'high'
  wCtx.drawImage(bmp, 0, 0, workW, workH)
  const workRgba = wCtx.getImageData(0, 0, workW, workH).data
  bmp.close()

  const seg = segmentPortraitMask(workRgba, workW, workH, initialSensitivity)
  const autoFrame = computeAutoTokenFrame(seg)
  const manualMask = new Int8Array(workW * workH)

  return {
    srcCanvas,
    srcW,
    srcH,
    workRgba,
    workW,
    workH,
    seg,
    autoFrame,
    manualMask,
    sensitivity: initialSensitivity,
    assets,
  }
}

/** Re-runs background segmentation on an active session when the sensitivity slider changes. */
export function resegmentSession(session: TokenSession, sensitivity: number): void {
  if (session.sensitivity === sensitivity) return
  session.sensitivity = sensitivity
  session.seg = segmentPortraitMask(session.workRgba, session.workW, session.workH, sensitivity)
  session.autoFrame = computeAutoTokenFrame(session.seg)
}

/** Applies a circular Restore (+1) or Erase (-1) brush stroke in 512x512 token coordinates onto the working mask. */
export function paintSessionMask(
  session: TokenSession,
  opts: TokenMakerOptions,
  tokenX: number,
  tokenY: number,
  radiusTokenPx: number,
  mode: 'restore' | 'erase',
): void {
  const { drawX, drawY, drawW, drawH } = resolveDrawRect(session, opts)
  const fx = ((tokenX - drawX) / Math.max(1, drawW)) * session.workW
  const fy = ((tokenY - drawY) / Math.max(1, drawH)) * session.workH
  const rWork = Math.max(1.5, (radiusTokenPx / Math.max(1, drawW)) * session.workW)
  const r2 = rWork * rWork
  const x0 = Math.max(0, Math.floor(fx - rWork))
  const x1 = Math.min(session.workW - 1, Math.ceil(fx + rWork))
  const y0 = Math.max(0, Math.floor(fy - rWork))
  const y1 = Math.min(session.workH - 1, Math.ceil(fy + rWork))
  const val = mode === 'restore' ? 1 : -1
  for (let y = y0; y <= y1; y++) {
    const dy = y - fy
    for (let x = x0; x <= x1; x++) {
      const dx = x - fx
      if (dx * dx + dy * dy <= r2) {
        session.manualMask[y * session.workW + x] = val
      }
    }
  }
}

export function clearSessionManualMask(session: TokenSession): void {
  session.manualMask.fill(0)
}

/** Compact run-length encoding for sparse manual Restore (+1) / Erase (-1) mask overrides. Returns null if empty. */
export function encodeManualMaskRle(mask: Int8Array): string | null {
  let hasAny = false
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] !== 0) { hasAny = true; break }
  }
  if (!hasAny) return null
  const runs: string[] = []
  let cur = mask[0]
  let len = 1
  for (let i = 1; i < mask.length; i++) {
    if (mask[i] === cur) {
      len++
    } else {
      runs.push(`${cur}:${len}`)
      cur = mask[i]
      len = 1
    }
  }
  runs.push(`${cur}:${len}`)
  return runs.join(',')
}

/** Decodes an RLE manual brush mask back into an Int8Array of `expectedLen` (or null on mismatch/empty). */
export function decodeManualMaskRle(rle: string | null | undefined, expectedLen: number): Int8Array | null {
  if (!rle || typeof rle !== 'string' || expectedLen <= 0) return null
  const out = new Int8Array(expectedLen)
  let pos = 0
  for (const part of rle.split(',')) {
    const colon = part.indexOf(':')
    if (colon <= 0) return null
    const v = Number(part.slice(0, colon))
    const count = Number(part.slice(colon + 1))
    if (!Number.isInteger(count) || count <= 0 || pos + count > expectedLen) return null
    const clamped = v > 0 ? 1 : v < 0 ? -1 : 0
    if (clamped !== 0) out.fill(clamped, pos, pos + count)
    pos += count
  }
  return pos === expectedLen ? out : null
}

function resolveDrawRect(session: TokenSession, opts: TokenMakerOptions) {
  const f = session.autoFrame
  const zoom = Math.max(0.4, Math.min(3.5, opts.zoom || 1))
  const drawW = f.drawW * zoom
  const drawH = f.drawH * zoom
  // Zoom around ring center so zooming feels natural
  const drawX = RING_CX + (f.drawX - RING_CX) * zoom + (opts.offsetX || 0)
  const drawY = RING_CY + (f.drawY - RING_CY) * zoom + (opts.offsetY || 0)
  return { drawX, drawY, drawW, drawH }
}

/** Renders the complete 512x512 pop-out token onto the target HTMLCanvasElement. */
export function renderTokenToCanvas(
  session: TokenSession,
  opts: TokenMakerOptions,
  targetCanvas: HTMLCanvasElement,
): void {
  if (session.sensitivity !== opts.sensitivity) {
    resegmentSession(session, opts.sensitivity)
  }

  targetCanvas.width = TOKEN_SIZE
  targetCanvas.height = TOKEN_SIZE
  const ctx = targetCanvas.getContext('2d')!

  const { drawX, drawY, drawW, drawH } = resolveDrawRect(session, opts)
  const { workW: ww, workH: wh, seg, manualMask, autoFrame, assets } = session

  // Merge automatic alpha with manual brush overrides (softly blurred when manual strokes exist)
  const mergedAlpha = new Float32Array(ww * wh)
  let hasManual = false
  for (let i = 0; i < mergedAlpha.length; i++) {
    const m = manualMask[i]
    if (m === 1) { mergedAlpha[i] = 1; hasManual = true }
    else if (m === -1) { mergedAlpha[i] = 0; hasManual = true }
    else mergedAlpha[i] = seg.alpha[i]
  }
  const effectiveAlpha = hasManual ? boxFilterFloat(mergedAlpha, ww, wh, 1) : mergedAlpha

  // Rasterize source image into the 512x512 token coordinate frame once using browser's high-quality bicubic scaling
  const tmpSrc = document.createElement('canvas')
  tmpSrc.width = TOKEN_SIZE
  tmpSrc.height = TOKEN_SIZE
  const tsCtx = tmpSrc.getContext('2d')!
  tsCtx.imageSmoothingQuality = 'high'
  tsCtx.drawImage(session.srcCanvas, drawX, drawY, drawW, drawH)
  const srcPixels = tsCtx.getImageData(0, 0, TOKEN_SIZE, TOKEN_SIZE).data

  const resolvedBgMode: 'dark' | 'original' | 'color' =
    opts.backdropMode === 'auto' ? autoFrame.recommendedBackdrop : opts.backdropMode

  const bgRgb = resolvedBgMode === 'color' ? parseHexRgb(opts.backdropColor || '#1a1622') : null
  const ringTintHex = opts.ringTint === 'auto' ? seg.accentHex : opts.ringTint
  const ringTintRgb = ringTintHex ? parseHexRgb(ringTintHex) : null

  const mainBg = seg.bgClusters.length
    ? seg.bgClusters.reduce((best, c) => (c.count > best.count ? c : best), seg.bgClusters[0])
    : null

  // Pop-out vertical cutoff controlled by opts.popoutHorizon (0..100, default 58)
  const horizonT = Math.max(0, Math.min(100, opts.popoutHorizon)) / 100
  const popCutoffY = RING_CY - RING_OUTER_R + horizonT * (RING_OUTER_R * 2)

  function sampleAlpha(fx: number, fy: number): number {
    if (fx < 0 || fy < 0 || fx >= ww - 1 || fy >= wh - 1) return 0
    const x0 = Math.floor(fx)
    const y0 = Math.floor(fy)
    const tx = fx - x0
    const ty = fy - y0
    const i00 = y0 * ww + x0
    return (
      effectiveAlpha[i00] * (1 - tx) * (1 - ty)
      + effectiveAlpha[i00 + 1] * tx * (1 - ty)
      + effectiveAlpha[i00 + ww] * (1 - tx) * ty
      + effectiveAlpha[i00 + ww + 1] * tx * ty
    )
  }

  const totalPx = TOKEN_SIZE * TOKEN_SIZE
  const popMask = new Float32Array(totalPx)
  const subRGBA = new Uint8ClampedArray(totalPx * 4)

  for (let y = 0; y < TOKEN_SIZE; y++) {
    for (let x = 0; x < TOKEN_SIZE; x++) {
      const pi = y * TOKEN_SIZE + x
      const idx = pi * 4
      const sx = x - drawX
      const sy = y - drawY
      if (sx < 0 || sy < 0 || sx >= drawW || sy >= drawH) continue
      const origA = srcPixels[idx + 3] / 255
      if (origA <= 0) continue

      let r = srcPixels[idx]
      let g = srcPixels[idx + 1]
      let b = srcPixels[idx + 2]
      const a = sampleAlpha((sx / drawW) * (ww - 1), (sy / drawH) * (wh - 1)) * origA

      // Fringe spill decontamination on semi-transparent hair edges
      if (mainBg && a > 0.05 && a < 0.88) {
        const wBg = (1 - a) * 0.55
        const inv = 1 / Math.max(0.25, 1 - wBg)
        r = Math.max(0, Math.min(255, Math.round((r - mainBg.r * wBg) * inv)))
        g = Math.max(0, Math.min(255, Math.round((g - mainBg.g * wBg) * inv)))
        b = Math.max(0, Math.min(255, Math.round((b - mainBg.bRgb * wBg) * inv)))
      }

      subRGBA[idx] = r
      subRGBA[idx + 1] = g
      subRGBA[idx + 2] = b
      subRGBA[idx + 3] = Math.round(a * 255)

      if (horizonT > 0.01 && a > 0) {
        const distC = Math.hypot(x - RING_CX, y - RING_CY)
        if (distC > RING_INNER_R - 2) {
          const popYFactor = Math.max(0, Math.min(1, (popCutoffY + 9 - y) / 18))
          let edgeSafe = 1
          if (autoFrame.leftCropped && sx < 10) edgeSafe = Math.min(edgeSafe, Math.max(0, sx / 10))
          if (autoFrame.rightCropped && drawW - sx < 10) edgeSafe = Math.min(edgeSafe, Math.max(0, (drawW - sx) / 10))
          if (autoFrame.topCropped && sy < 10) edgeSafe = Math.min(edgeSafe, Math.max(0, sy / 10))
          if (autoFrame.botCropped && drawH - sy < 14) edgeSafe = Math.min(edgeSafe, Math.max(0, (drawH - sy) / 14))
          popMask[pi] = a * popYFactor * edgeSafe
        }
      }
    }
  }

  const popShadow = opts.popoutShadow ? boxFilterFloat(popMask, TOKEN_SIZE, TOKEN_SIZE, 4) : null
  const outImg = ctx.createImageData(TOKEN_SIZE, TOKEN_SIZE)
  const dst = outImg.data
  const ringData = assets.ringData.data
  const bgData = assets.backdropData.data

  function blendOver(idx: number, r: number, g: number, b: number, a: number) {
    if (a <= 0) return
    const da = dst[idx + 3] / 255
    const outA = a + da * (1 - a)
    if (outA <= 0) return
    const inv = 1 / outA
    dst[idx] = Math.round((r * a + dst[idx] * da * (1 - a)) * inv)
    dst[idx + 1] = Math.round((g * a + dst[idx + 1] * da * (1 - a)) * inv)
    dst[idx + 2] = Math.round((b * a + dst[idx + 2] * da * (1 - a)) * inv)
    dst[idx + 3] = Math.round(outA * 255)
  }

  for (let y = 0; y < TOKEN_SIZE; y++) {
    for (let x = 0; x < TOKEN_SIZE; x++) {
      const pi = y * TOKEN_SIZE + x
      const idx = pi * 4
      const distC = Math.hypot(x - RING_CX, y - RING_CY)
      const rx = x - RING_OFF_X
      const ry = y - RING_OFF_Y
      const inRingBox = rx >= 0 && rx < RING_DST_W && ry >= 0 && ry < RING_DST_H
      const innerClip = Math.max(0, Math.min(1, (RING_INNER_R + 1.5 - distC) / 2.0))

      // 1. Inner circular backdrop
      if (inRingBox) {
        const ri = (ry * RING_DST_W + rx) * 4
        const bgA = bgData[ri + 3] / 255
        if (bgA > 0) {
          if (bgRgb) {
            // Subtle vignette tinted by chosen backdropColor using PSD grunge luminance modulation
            const texMod = 0.65 + (bgData[ri] / 255) * 1.4
            const vig = 1 - Math.min(0.45, (distC / RING_INNER_R) * 0.42)
            const k = texMod * vig
            blendOver(
              idx,
              Math.min(255, Math.round(bgRgb[0] * k)),
              Math.min(255, Math.round(bgRgb[1] * k)),
              Math.min(255, Math.round(bgRgb[2] * k)),
              bgA,
            )
          } else {
            blendOver(idx, bgData[ri], bgData[ri + 1], bgData[ri + 2], bgA)
          }
        }
      }

      // 2. Subject clipped strictly inside the inner ring
      if (innerClip > 0) {
        if (resolvedBgMode === 'original') {
          if (srcPixels[idx + 3] > 0) {
            blendOver(idx, srcPixels[idx], srcPixels[idx + 1], srcPixels[idx + 2], (srcPixels[idx + 3] / 255) * innerClip)
          }
        } else if (subRGBA[idx + 3] > 0) {
          blendOver(idx, subRGBA[idx], subRGBA[idx + 1], subRGBA[idx + 2], (subRGBA[idx + 3] / 255) * innerClip)
        }
      }

      // 3. Stone/metal notched ring (optionally color-tinted preserving highlights & dark grooves!)
      let ringA = 0
      if (inRingBox) {
        const ri = (ry * RING_DST_W + rx) * 4
        ringA = ringData[ri + 3] / 255
        if (ringA > 0) {
          let rr = ringData[ri]
          let rg = ringData[ri + 1]
          let rb = ringData[ri + 2]
          if (ringTintRgb) {
            // Luminance-preserving tint (soft-light/color blend) keeps metallic specular sheen intact!
            const lum = (0.299 * rr + 0.587 * rg + 0.114 * rb) / 255
            const boost = lum < 0.5 ? lum * 2 : 1
            const hi = lum > 0.5 ? (lum - 0.5) * 1.55 : 0
            const tr = Math.min(255, ringTintRgb[0] * boost + 255 * hi)
            const tg = Math.min(255, ringTintRgb[1] * boost + 255 * hi)
            const tb = Math.min(255, ringTintRgb[2] * boost + 255 * hi)
            rr = Math.round(rr * 0.32 + tr * 0.68)
            rg = Math.round(rg * 0.32 + tg * 0.68)
            rb = Math.round(rb * 0.32 + tb * 0.68)
          }
          blendOver(idx, rr, rg, rb, ringA)
        }
      }

      // 3b. Subtle 3D cast shadow from pop-out hair/ears onto the stone rim
      if (popShadow && ringA > 0.05 && y >= 3) {
        const sh = popShadow[(y - 3) * TOKEN_SIZE + x] * 0.52 * ringA
        if (sh > 0.01) blendOver(idx, 8, 6, 10, sh)
      }

      // 4. Finished Pop-Out Foreground OVER the top/upper-sides of the ring!
      const pA = popMask[pi]
      if (pA > 0.01) {
        blendOver(idx, subRGBA[idx], subRGBA[idx + 1], subRGBA[idx + 2], pA)
      }
    }
  }

  ctx.putImageData(outImg, 0, 0)
}

/** Encodes a rendered 512x512 token canvas to a compact transparent WebP (or PNG) Blob. */
export async function exportTokenCanvasBlob(
  canvas: HTMLCanvasElement,
  format: 'webp' | 'png' = 'webp',
): Promise<Blob> {
  const mime = format === 'png' ? 'image/png' : 'image/webp'
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b)
        else reject(new Error('Не удалось закодировать токен'))
      },
      mime,
      format === 'png' ? undefined : 0.92,
    )
  })
}

/** 1-click zero-config automatic pop-out token generator straight from any portrait Blob/File! */
export async function generateAutoTokenBlob(
  sourceBlob: Blob,
  overrides: Partial<TokenMakerOptions> = {},
): Promise<Blob> {
  const opts: TokenMakerOptions = { ...DEFAULT_TOKEN_OPTIONS, ...overrides }
  const session = await prepareTokenSession(sourceBlob, opts.sensitivity)
  const canvas = document.createElement('canvas')
  renderTokenToCanvas(session, opts, canvas)
  return exportTokenCanvasBlob(canvas, 'webp')
}
