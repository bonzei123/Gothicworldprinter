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

export function heuristicLayer(fileName: string, object: Object3D | null): LayerTag {
  const n = fileName.toLowerCase()
  if (TERRAIN_KEYS.some((k) => n.includes(k))) return 'terrain'
  if (PROP_KEYS.some((k) => n.includes(k))) return 'props'

  if (!object) return 'unknown'

  const box = new Box3().setFromObject(object)
  if (box.isEmpty()) return 'unknown'

  const size = new Vector3()
  box.getSize(size)
  const aspect = size.y / Math.max(size.x, size.z, 0.0001)

  // Flat & wide → terrain; taller relative to footprint → props
  if (aspect < 0.22 && Math.max(size.x, size.z) > size.y * 3) return 'terrain'
  if (aspect > 0.55) return 'props'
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
