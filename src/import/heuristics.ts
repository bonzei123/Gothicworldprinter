import type { Object3D } from 'three'
import { Box3, Vector3 } from 'three'
import type { LayerTag, MeshFormat } from '../types'

const TERRAIN_KEYS = [
  'terrain',
  'ground',
  'level',
  'surface',
  'landschaft',
  'boden',
  'mesh_level',
  'newworld',
  'oldworld',
  'world',
  '_terrain',
]

const PROP_KEYS = [
  'prop',
  'vob',
  'building',
  'house',
  'haus',
  'wall',
  'mauer',
  'tower',
  'turm',
  'tree',
  'baum',
  'rock',
  'felsen',
  'statue',
  'item',
  'furniture',
  'arch',
  'vegetation',
  '_arch',
  '_vegetation',
]

export function guessFormat(name: string): MeshFormat | null {
  const lower = name.toLowerCase()
  if (lower.endsWith('.gltf')) return 'gltf'
  if (lower.endsWith('.glb')) return 'glb'
  if (lower.endsWith('.obj')) return 'obj'
  if (lower.endsWith('.stl')) return 'stl'
  if (lower.endsWith('.zen')) return 'zen'
  if (lower.endsWith('.msh')) return 'msh'
  if (lower.endsWith('.mrm')) return 'mrm'
  if (lower.endsWith('.vdf')) return 'vdf'
  return null
}

export function isNativeGothicFormat(format: MeshFormat): boolean {
  return format === 'zen' || format === 'msh' || format === 'mrm'
}

export function isVdfFormat(name: string): boolean {
  return name.toLowerCase().endsWith('.vdf')
}

/** OBJ object name → layer (converter: *_TERRAIN / *_ARCH / *_VEGETATION / VOB_*). */
export function layerFromObjectName(name: string): LayerTag | null {
  const n = name.toLowerCase()
  if (!n || n === 'obj-root' || n === 'gltf-root' || n === 'stl-root') return null
  // Only filtered ground → terrain. Baked architecture / vegetation stay props.
  if (n.endsWith('_terrain') || /(^|_)terrain($|_)/.test(n)) {
    return 'terrain'
  }
  if (
    n.endsWith('_arch') ||
    n.endsWith('_vegetation') ||
    n.startsWith('vob') ||
    n.includes('vob_') ||
    /(^|_)arch($|_)/.test(n) ||
    n.includes('vegetation') ||
    PROP_KEYS.some((k) => n.includes(k))
  ) {
    return 'props'
  }
  // Legacy single-object level dumps without suffix → terrain (world mesh).
  if (/(^|_)level($|_)/.test(n) || n.includes('newworld') || n.includes('oldworld')) {
    return 'terrain'
  }
  return null
}

/**
 * Tag an import for the atlas layer toggles.
 * Native ZEN/MSH world dumps default to terrain — never let the aspect heuristic
 * reclassify a whole outdoor mesh as props (that hides terrain when Props is off).
 */
export function heuristicLayer(
  fileName: string,
  object: Object3D | null,
  opts?: { sourceFormat?: string; preferTerrain?: boolean },
): LayerTag {
  const n = fileName.toLowerCase()
  if (TERRAIN_KEYS.some((k) => n.includes(k))) return 'terrain'
  if (n.includes('.zen') || opts?.sourceFormat === 'zen' || opts?.preferTerrain) {
    return 'terrain'
  }
  if (opts?.sourceFormat === 'msh' && !PROP_KEYS.some((k) => n.includes(k))) {
    return 'terrain'
  }
  if (PROP_KEYS.some((k) => n.includes(k))) return 'props'
  if (opts?.sourceFormat === 'mrm') return 'props'

  if (!object) return 'unknown'

  const box = new Box3().setFromObject(object)
  if (box.isEmpty()) return 'unknown'

  const size = new Vector3()
  box.getSize(size)
  const footprint = Math.max(size.x, size.z)
  const aspect = size.y / Math.max(footprint, 0.0001)

  // Wide Gothic-scale slabs → terrain. Only tag props when clearly tall *and* not huge.
  if (footprint > 500 || (aspect < 0.35 && footprint > size.y * 2.5)) return 'terrain'
  if (aspect > 0.85 && footprint < 200) return 'props'
  return 'unknown'
}

export function countTriangles(object: Object3D): number {
  let tris = 0
  object.traverse((child) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mesh = child as any
    if (mesh.isMesh && mesh.geometry) {
      const geo = mesh.geometry
      if (geo.index) tris += geo.index.count / 3
      else if (geo.attributes?.position) tris += geo.attributes.position.count / 3
    }
  })
  return Math.round(tris)
}
