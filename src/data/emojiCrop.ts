// Pure geometry helpers for Discord-style square custom emoji cropping, zooming, panning, rotating & flipping.
// Zero DOM/Firebase imports so they can be unit-tested directly in Node.

export interface EmojiCropTransform {
  /** Zoom factor relative to "fit inside square" baseline (0.5 = zoomed out with margin, 1 = fit, up to 5). */
  zoom: number
  /** Horizontal pan offset in normalized viewport units (-1..1, where 1 = full viewport width). */
  panX: number
  /** Vertical pan offset in normalized viewport units (-1..1, where 1 = full viewport height). */
  panY: number
  /** Rotation in clockwise 90° steps: 0 | 90 | 180 | 270. */
  rotate: 0 | 90 | 180 | 270
  /** Horizontal mirror flip. */
  flipX: boolean
}

export const EMOJI_ZOOM_MIN = 0.5
export const EMOJI_ZOOM_MAX = 5

export const DEFAULT_EMOJI_CROP: EmojiCropTransform = {
  zoom: 1,
  panX: 0,
  panY: 0,
  rotate: 0,
  flipX: false,
}

export function clampEmojiZoom(z: number): number {
  if (!Number.isFinite(z)) return 1
  return Math.max(EMOJI_ZOOM_MIN, Math.min(EMOJI_ZOOM_MAX, Math.round(z * 100) / 100))
}

/**
 * Returns the zoom factor that makes an image of size (naturalW x naturalH) fill the square viewport
 * edge-to-edge ("cover" mode) given the current 90° rotation.
 */
export function coverZoomFor(naturalW: number, naturalH: number, rotate: EmojiCropTransform['rotate'] = 0): number {
  if (naturalW <= 0 || naturalH <= 0) return 1
  const swapped = rotate === 90 || rotate === 270
  const effW = swapped ? naturalH : naturalW
  const effH = swapped ? naturalW : naturalH
  const ratio = Math.max(effW, effH) / Math.min(effW, effH)
  return clampEmojiZoom(ratio)
}

/**
 * Computes exact draw dimensions (in target square pixels of size `boxSize`) for rendering the image
 * centered at `(boxSize/2 + panX*boxSize, boxSize/2 + panY*boxSize)` with rotation and flip applied.
 * Baseline zoom=1 fits the entire image inside `boxSize x boxSize` preserving aspect ratio.
 */
export function computeEmojiDrawRect(
  naturalW: number,
  naturalH: number,
  boxSize: number,
  t: EmojiCropTransform,
): { drawW: number; drawH: number; cx: number; cy: number; rad: number; scaleX: number } {
  const safeW = Math.max(1, naturalW)
  const safeH = Math.max(1, naturalH)
  const swapped = t.rotate === 90 || t.rotate === 270
  const effW = swapped ? safeH : safeW
  const effH = swapped ? safeW : safeH
  const baseScale = boxSize / Math.max(effW, effH)
  const scale = baseScale * clampEmojiZoom(t.zoom)
  const drawW = safeW * scale
  const drawH = safeH * scale
  const cx = boxSize / 2 + t.panX * boxSize
  const cy = boxSize / 2 + t.panY * boxSize
  const rad = (t.rotate * Math.PI) / 180
  return { drawW, drawH, cx, cy, rad, scaleX: t.flipX ? -1 : 1 }
}

/** Clamps pan so the user can never drag the entire image completely out of the square viewport. */
export function clampEmojiPan(
  panX: number,
  panY: number,
  naturalW: number,
  naturalH: number,
  t: Pick<EmojiCropTransform, 'zoom' | 'rotate'>,
): { panX: number; panY: number } {
  const safeW = Math.max(1, naturalW)
  const safeH = Math.max(1, naturalH)
  const swapped = t.rotate === 90 || t.rotate === 270
  const effW = swapped ? safeH : safeW
  const effH = swapped ? safeW : safeH
  const zoom = clampEmojiZoom(t.zoom)
  const normW = (effW / Math.max(effW, effH)) * zoom
  const normH = (effH / Math.max(effW, effH)) * zoom
  // Allow panning up to half of image + 0.35 of viewport so fine positioning always feels free yet never lost
  const maxX = Math.max(0.35, normW / 2 + 0.25)
  const maxY = Math.max(0.35, normH / 2 + 0.25)
  const clamp = (v: number, lim: number) => (Number.isFinite(v) ? Math.max(-lim, Math.min(lim, v)) : 0)
  return { panX: clamp(panX, maxX), panY: clamp(panY, maxY) }
}

export function nextRotation(r: EmojiCropTransform['rotate']): EmojiCropTransform['rotate'] {
  return ((r + 90) % 360) as EmojiCropTransform['rotate']
}
