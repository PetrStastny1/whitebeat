import { LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, SRGBColorSpace, Texture } from 'three'

/**
 * The processed picture assets (public/assets/, made by tools/assets.py from the owner's AI-generated sources).
 * Each comes in two sizes: the small `-lo` file is loaded before the race view is built (≈ 170 kB for all),
 * the full one is fetched afterwards and swapped into the same Texture, so the first frame is not held up.
 */

export const ASSET_NAMES = ['mountains', 'treeline', 'spruces', 'crowd', 'banners', 'athlete', 'athlete-nor', 'snow', 'snow-nor', 'rock', 'rock-nor', 'backdrop', 'corridor', 'grandstand', 'corduroy'] as const
/** Data maps (normals, roughness): no colour conversion. */
const LINEAR = new Set<string>(['athlete-nor', 'snow-nor', 'rock-nor'])
/** Tiling surfaces. */
const TILED = new Set<string>(['snow', 'snow-nor', 'rock', 'rock-nor', 'corduroy'])
export type AssetName = (typeof ASSET_NAMES)[number]
export type SceneTextures = Record<AssetName, Texture>

function image(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`asset ${url} failed to load`))
    img.src = url
  })
}

/** Loads the small versions (awaited at boot). */
export async function loadSceneTextures(base: string): Promise<SceneTextures> {
  const out = {} as SceneTextures
  await Promise.all(
    ASSET_NAMES.map(async (name) => {
      const t = new Texture(await image(`${base}assets/${name}-lo.webp`))
      t.colorSpace = LINEAR.has(name) ? NoColorSpace : SRGBColorSpace
      if (TILED.has(name)) t.wrapS = t.wrapT = RepeatWrapping
      t.minFilter = LinearMipmapLinearFilter
      t.anisotropy = 8
      t.needsUpdate = true
      out[name] = t
    }),
  )
  return out
}

/** Fetches the full-size versions in the background and swaps them in; resolves when all are in (or failed). */
export function upgradeSceneTextures(base: string, textures: SceneTextures): Promise<void> {
  return Promise.all(
    ASSET_NAMES.map(async (name) => {
      try {
        const img = await image(`${base}assets/${name}.webp`)
        if ('decode' in img) await img.decode().catch(() => undefined)
        // A new size needs new GPU storage: drop the old one, the next draw uploads the new image.
        textures[name].dispose()
        textures[name].image = img
        textures[name].needsUpdate = true
      } catch {
        // The small version stays: the scene still works.
      }
    }),
  ).then(() => undefined)
}
