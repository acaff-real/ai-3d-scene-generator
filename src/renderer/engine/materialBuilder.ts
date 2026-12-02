import {
  CanvasTexture,
  Color,
  DoubleSide,
  FrontSide,
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  NoColorSpace
} from 'three/webgpu'
import type { MaterialPattern, MaterialSpec } from '@shared/types'

export type BuiltNodeMaterial = MeshStandardNodeMaterial | MeshPhysicalNodeMaterial

interface CachedTextureSet {
  key: string
  albedoMap: CanvasTexture
  roughnessMap: CanvasTexture
  bumpMap: CanvasTexture
  refCount: number
}

const textureCache = new Map<string, CachedTextureSet>()
const CACHE_KEY_SYMBOL = Symbol('materialTextureCacheKey')

interface TrackedMaterialUserData {
  [CACHE_KEY_SYMBOL]?: string
}

function hashSeed(input: string): number {
  let h = 2166136261
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function createRng(seed: number): () => number {
  let s = seed || 1
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function valueNoise2D(x: number, y: number, seed: number): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const xf = x - xi
  const yf = y - yi

  const hash2 = (ix: number, iy: number): number => {
    let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)
    n = (n ^ (n >>> 13)) * 1274126177
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295
  }

  const u = xf * xf * (3 - 2 * xf)
  const v = yf * yf * (3 - 2 * yf)

  const a = hash2(xi, yi)
  const b = hash2(xi + 1, yi)
  const c = hash2(xi, yi + 1)
  const d = hash2(xi + 1, yi + 1)

  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

function fbm2D(x: number, y: number, seed: number, octaves = 4): number {
  let sum = 0
  let amp = 0.5
  let freq = 1
  let norm = 0
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2D(x * freq, y * freq, seed + i * 31)
    norm += amp
    amp *= 0.5
    freq *= 2.02
  }
  return sum / norm
}

function lerpColor(c1: Color, c2: Color, t: number): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, t))
  return [
    Math.round((c1.r + (c2.r - c1.r) * clamped) * 255),
    Math.round((c1.g + (c2.g - c1.g) * clamped) * 255),
    Math.round((c1.b + (c2.b - c1.b) * clamped) * 255)
  ]
}

function buildPatternTextures(pattern: MaterialPattern): CachedTextureSet {
  const scale = pattern.scale ?? 1
  const key = `${pattern.type}|${pattern.primaryColor.toLowerCase()}|${pattern.secondaryColor.toLowerCase()}|${scale.toFixed(3)}`
  const existing = textureCache.get(key)
  if (existing) {
    return existing
  }

  const size = 256
  const albedoCanvas = document.createElement('canvas')
  albedoCanvas.width = size
  albedoCanvas.height = size
  const albedoCtx = albedoCanvas.getContext('2d')!

  const roughCanvas = document.createElement('canvas')
  roughCanvas.width = size
  roughCanvas.height = size
  const roughCtx = roughCanvas.getContext('2d')!

  const bumpCanvas = document.createElement('canvas')
  bumpCanvas.width = size
  bumpCanvas.height = size
  const bumpCtx = bumpCanvas.getContext('2d')!

  const albedoImg = albedoCtx.createImageData(size, size)
  const roughImg = roughCtx.createImageData(size, size)
  const bumpImg = bumpCtx.createImageData(size, size)

  const cPrimary = new Color(pattern.primaryColor)
  const cSecondary = new Color(pattern.secondaryColor)
  const seed = hashSeed(key)
  const rng = createRng(seed)

  // Precompute subtle per-row streaks for brushed metal
  const rowStreaks = new Float32Array(size)
  for (let y = 0; y < size; y++) {
    rowStreaks[y] = rng()
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size
      const v = y / size
      let t = 0.5
      let height = 0.5
      let rough = 0.5

      switch (pattern.type) {
        case 'wood': {
          const warp = fbm2D(u * 2.5 * scale, v * 1.2 * scale, seed, 3) * 0.45
          const rings = Math.sin((v * 14 * scale + warp * 2.2) * Math.PI) * 0.5 + 0.5
          const fineGrain = fbm2D(u * 6 * scale, v * 54 * scale, seed + 7, 2)
          const pores = fbm2D(u * 18 * scale, v * 96 * scale, seed + 19, 1)
          t = Math.min(1, Math.max(0, 0.22 + rings * 0.36 + fineGrain * 0.28 + pores * 0.14))
          height = fineGrain * 0.65 + rings * 0.35
          rough = 0.42 + (1 - t) * 0.28
          break
        }
        case 'marble': {
          const turb = fbm2D(u * 5 * scale, v * 5 * scale, seed, 5)
          const vein = Math.abs(Math.sin((u * 3 * scale + v * 2 * scale + turb * 3.5) * Math.PI))
          t = Math.pow(vein, 0.35)
          height = t
          rough = 0.15 + (1 - t) * 0.2
          break
        }
        case 'concrete': {
          const coarse = fbm2D(u * 8 * scale, v * 8 * scale, seed, 4)
          const fine = fbm2D(u * 36 * scale, v * 36 * scale, seed + 19, 2)
          t = coarse * 0.7 + fine * 0.3
          height = t
          rough = 0.65 + fine * 0.28
          break
        }
        case 'checker': {
          const cells = Math.max(2, Math.round(4 * scale))
          const cx = Math.floor(u * cells)
          const cy = Math.floor(v * cells)
          t = (cx + cy) % 2 === 0 ? 0.08 : 0.92
          height = t > 0.5 ? 0.65 : 0.35
          rough = t > 0.5 ? 0.35 : 0.5
          break
        }
        case 'brushed_metal': {
          const streak = rowStreaks[y] * 0.65 + fbm2D(u * 4 * scale, v * 64 * scale, seed, 2) * 0.35
          t = streak
          height = streak
          rough = 0.22 + streak * 0.25
          break
        }
        case 'fabric': {
          const freq = 32 * scale
          const warpThread = Math.sin(u * freq * Math.PI * 2) * 0.5 + 0.5
          const weftThread = Math.sin(v * freq * Math.PI * 2) * 0.5 + 0.5
          const weave = ((Math.floor(u * freq) + Math.floor(v * freq)) % 2 === 0 ? warpThread : weftThread)
          const noise = fbm2D(u * 12 * scale, v * 12 * scale, seed, 2) * 0.15
          t = Math.min(1, Math.max(0, weave * 0.85 + noise))
          height = t
          rough = 0.78 + (1 - t) * 0.2
          break
        }
      }

      const [r, g, b] = lerpColor(cPrimary, cSecondary, t)
      const idx = (y * size + x) * 4

      albedoImg.data[idx] = r
      albedoImg.data[idx + 1] = g
      albedoImg.data[idx + 2] = b
      albedoImg.data[idx + 3] = 255

      const roughByte = Math.round(Math.max(0, Math.min(1, rough)) * 255)
      roughImg.data[idx] = roughByte
      roughImg.data[idx + 1] = roughByte
      roughImg.data[idx + 2] = roughByte
      roughImg.data[idx + 3] = 255

      const bumpByte = Math.round(Math.max(0, Math.min(1, height)) * 255)
      bumpImg.data[idx] = bumpByte
      bumpImg.data[idx + 1] = bumpByte
      bumpImg.data[idx + 2] = bumpByte
      bumpImg.data[idx + 3] = 255
    }
  }

  albedoCtx.putImageData(albedoImg, 0, 0)
  roughCtx.putImageData(roughImg, 0, 0)
  bumpCtx.putImageData(bumpImg, 0, 0)

  const configureTex = (canvas: HTMLCanvasElement, isColor: boolean): CanvasTexture => {
    const tex = new CanvasTexture(canvas)
    tex.wrapS = RepeatWrapping
    tex.wrapT = RepeatWrapping
    tex.colorSpace = isColor ? SRGBColorSpace : NoColorSpace
    tex.needsUpdate = true
    return tex
  }

  const entry: CachedTextureSet = {
    key,
    albedoMap: configureTex(albedoCanvas, true),
    roughnessMap: configureTex(roughCanvas, false),
    bumpMap: configureTex(bumpCanvas, false),
    refCount: 0
  }
  textureCache.set(key, entry)
  return entry
}

export function createNodeMaterial(
  spec?: MaterialSpec,
  options?: { doubleSided?: boolean }
): BuiltNodeMaterial {
  const safeSpec: MaterialSpec = spec ?? {
    color: '#a1a1aa',
    roughness: 0.55,
    metalness: 0.1
  }

  const isPhysical =
    (safeSpec.transmission !== undefined && safeSpec.transmission > 0) ||
    safeSpec.ior !== undefined

  let cachedTex: CachedTextureSet | undefined
  if (safeSpec.pattern) {
    cachedTex = buildPatternTextures(safeSpec.pattern)
    cachedTex.refCount += 1
  }

  const commonParams = {
    color: safeSpec.pattern ? '#ffffff' : safeSpec.color,
    roughness: safeSpec.roughness,
    metalness: safeSpec.metalness,
    emissive: safeSpec.emissive ? new Color(safeSpec.emissive) : new Color('#000000'),
    emissiveIntensity: safeSpec.emissiveIntensity ?? (safeSpec.emissive ? 1 : 0),
    side: options?.doubleSided ? DoubleSide : FrontSide,
    map: cachedTex?.albedoMap ?? null,
    roughnessMap: cachedTex?.roughnessMap ?? null,
    bumpMap: cachedTex?.bumpMap ?? null,
    bumpScale: cachedTex ? 0.015 : 0
  }

  const material: BuiltNodeMaterial = isPhysical
    ? new MeshPhysicalNodeMaterial({
        ...commonParams,
        transmission: safeSpec.transmission ?? 0,
        ior: safeSpec.ior ?? 1.5,
        transparent: (safeSpec.transmission ?? 0) > 0,
        thickness: (safeSpec.transmission ?? 0) > 0 ? 0.15 : 0
      })
    : new MeshStandardNodeMaterial(commonParams)

  if (cachedTex) {
    ;(material.userData as TrackedMaterialUserData)[CACHE_KEY_SYMBOL] = cachedTex.key
  }

  return material
}

export function releaseNodeMaterial(material: BuiltNodeMaterial | null | undefined): void {
  if (!material) return
  const key = (material.userData as TrackedMaterialUserData | undefined)?.[CACHE_KEY_SYMBOL]
  if (key) {
    const entry = textureCache.get(key)
    if (entry) {
      entry.refCount = Math.max(0, entry.refCount - 1)
      if (entry.refCount === 0) {
        entry.albedoMap.dispose()
        entry.roughnessMap.dispose()
        entry.bumpMap.dispose()
        textureCache.delete(key)
      }
    }
  }
  material.dispose()
}

export function getTextureCacheSize(): number {
  return textureCache.size
}
