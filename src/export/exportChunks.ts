import { Matrix4, Mesh, Vector3, type Object3D } from 'three'
import { exportChunks as apiExportChunks, type ChunkExportMeta } from '../import/nativeConvert'
import type { ChunkCell, ImportEntry } from '../store/workshopStore'

/** Serialize one atlas import to OBJ (project cache / per-mesh persist). */
export function serializeEntryToObj(entry: ImportEntry): string {
  return serializeImportsToObj([entry], { includeTerrain: true, includeProps: true })
}

/** Serialize atlas meshes to Wavefront OBJ, preserving object names for layer filters. */
export function serializeImportsToObj(
  imports: ImportEntry[],
  opts: { includeTerrain: boolean; includeProps: boolean },
): string {
  const lines: string[] = [
    '# Gothic Print Worlds — atlas snapshot for chunk export',
  ]
  let indexOffset = 0
  let any = false

  for (const entry of imports) {
    if (!entry.object) continue
    if (entry.layer === 'terrain' && !opts.includeTerrain) continue
    if (entry.layer === 'props' && !opts.includeProps) continue
    if (entry.layer === 'unknown' && !(opts.includeTerrain || opts.includeProps)) continue

    const pieces: { name: string; positions: number[]; faces: number[][] }[] = []
    collectMeshesGothic(entry.object, entry.name || entry.layer, pieces)

    for (const piece of pieces) {
      if (piece.positions.length < 9 || piece.faces.length === 0) continue
      any = true
      const objName = sanitizeObjName(inferLayerObjectName(piece.name, entry.layer))
      lines.push(`o ${objName}`)
      for (let i = 0; i < piece.positions.length; i += 3) {
        lines.push(
          `v ${piece.positions[i]!.toFixed(6)} ${piece.positions[i + 1]!.toFixed(6)} ${piece.positions[i + 2]!.toFixed(6)}`,
        )
      }
      const vertCount = piece.positions.length / 3
      for (const face of piece.faces) {
        lines.push(
          `f ${face[0]! + 1 + indexOffset} ${face[1]! + 1 + indexOffset} ${face[2]! + 1 + indexOffset}`,
        )
      }
      indexOffset += vertCount
    }
  }

  if (!any) {
    throw new Error('Keine Geometrie in den sichtbaren Schichten zum Export.')
  }
  return `${lines.join('\n')}\n`
}

/** Ensure backend layer heuristics see *_TERRAIN / *_ARCH / VOB_* even after split. */
function inferLayerObjectName(name: string, layer: ImportEntry['layer']): string {
  const n = name.toLowerCase()
  if (n.includes('terrain') || n.includes('arch') || n.includes('vegetation') || n.includes('vob')) {
    return name
  }
  if (layer === 'terrain') return `${name}_TERRAIN`
  if (layer === 'props') return `${name}_ARCH`
  return name
}

function sanitizeObjName(name: string): string {
  const cleaned = name.replace(/[^\w.\-]+/g, '_').replace(/^_+|_+$/g, '')
  return cleaned || 'mesh'
}

/**
 * Positions in Gothic world units — strips atlas `<group scale>` and Peel lift
 * by expressing vertices relative to the import root (`entry.object`).
 */
function collectMeshesGothic(
  root: Object3D,
  fallbackName: string,
  out: { name: string; positions: number[]; faces: number[][] }[],
) {
  root.updateWorldMatrix(true, true)
  const rootInverse = new Matrix4().copy(root.matrixWorld).invert()
  const tmp = new Vector3()
  const baked = new Matrix4()

  root.traverse((child) => {
    if (!(child instanceof Mesh) || !child.geometry) return
    const geom = child.geometry
    const pos = geom.attributes.position
    if (!pos) return

    child.updateWorldMatrix(true, false)
    baked.multiplyMatrices(rootInverse, child.matrixWorld)

    // Weld by quantized position so boundary edges stay shared (OBJ loaders
    // often emit non-indexed / duplicated corners which break terrain solidify).
    const weld = new Map<string, number>()
    const positions: number[] = []
    const remap: number[] = []
    for (let i = 0; i < pos.count; i++) {
      tmp.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(baked)
      const key = `${tmp.x.toFixed(5)},${tmp.y.toFixed(5)},${tmp.z.toFixed(5)}`
      let wi = weld.get(key)
      if (wi === undefined) {
        wi = positions.length / 3
        weld.set(key, wi)
        positions.push(tmp.x, tmp.y, tmp.z)
      }
      remap[i] = wi
    }

    const faces: number[][] = []
    if (geom.index) {
      const idx = geom.index
      for (let i = 0; i < idx.count; i += 3) {
        faces.push([
          remap[idx.getX(i)]!,
          remap[idx.getX(i + 1)]!,
          remap[idx.getX(i + 2)]!,
        ])
      }
    } else {
      for (let i = 0; i < pos.count; i += 3) {
        faces.push([remap[i]!, remap[i + 1]!, remap[i + 2]!])
      }
    }

    const name = child.name || child.parent?.name || fallbackName || 'mesh'
    out.push({ name, positions, faces })
  })
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export type ExportChunksClientOpts = {
  imports: ImportEntry[]
  selectedChunks: ChunkCell[]
  chunkCellSize: number
  originX: number
  originZ: number
  scale: number
  showTerrain: boolean
  showProps: boolean
  format: 'stl' | '3mf'
  baseThickness?: number
}

export async function downloadChunkExport(
  opts: ExportChunksClientOpts,
): Promise<ChunkExportMeta> {
  if (!opts.selectedChunks.length) {
    throw new Error('Keine Chunk-Zellen markiert.')
  }
  const objText = serializeImportsToObj(opts.imports, {
    includeTerrain: opts.showTerrain,
    includeProps: opts.showProps,
  })
  const meta = await apiExportChunks({
    objText,
    chunks: opts.selectedChunks,
    chunkCellSize: opts.chunkCellSize,
    originX: opts.originX,
    originZ: opts.originZ,
    scale: opts.scale,
    showTerrain: opts.showTerrain,
    showProps: opts.showProps,
    baseThickness: opts.baseThickness,
    format: opts.format,
  })
  triggerDownload(meta.blob, meta.filename)
  return meta
}
