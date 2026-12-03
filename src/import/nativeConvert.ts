export type NativeConvertMeta = {
  format: string
  vertices: number
  faces: number
  terrainFaces: number
  propsFaces: number
  archFaces: number
  vegetationFaces: number
  unresolvedVobs: number
  mountedVdfs: string
  warning: string
  bbox: string
  source: string
  objText: string
}

export type CompanionVdfs = {
  meshes?: File | null
  meshesAddon?: File | null
  textures?: File | null
  includeTextures?: boolean
}

export type ConverterHealth = {
  ok: boolean
  engine?: string
  vfs?: string
  gothicDataDir?: string | null
  sidecarVdfs?: string[]
}

export type ChunkExportMeta = {
  format: string
  vertices: number
  faces: number
  watertight: boolean
  manifold: boolean
  isVolume: boolean
  layers: string
  chunkCount: number
  warning: string
  blob: Blob
  filename: string
}

export type VdfEntry = {
  path: string
  name: string
  size: number
  convertible: boolean
  format: string | null
}

export type VdfListResult = {
  archive: string
  role?: 'meshes' | 'textures' | 'archive'
  total: number
  convertibleCount: number
  entries: VdfEntry[]
  hint: string
  gothicDataDir?: string | null
}

function apiBase(): string {
  // Same-origin in Docker; Vite proxies /api in local dev
  return ''
}

async function readError(res: Response): Promise<string> {
  try {
    const data = await res.json()
    if (data?.detail) {
      return typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail)
    }
  } catch {
    /* fall through */
  }
  try {
    const text = await res.text()
    if (text) return text.slice(0, 400)
  } catch {
    /* ignore */
  }
  return `HTTP ${res.status}`
}

function metaFromResponse(res: Response, objText: string, fallbackSource: string): NativeConvertMeta {
  return {
    format: res.headers.get('X-GPW-Format') || 'obj',
    vertices: Number(res.headers.get('X-GPW-Vertices') || 0),
    faces: Number(res.headers.get('X-GPW-Faces') || 0),
    terrainFaces: Number(res.headers.get('X-GPW-Terrain-Faces') || 0),
    propsFaces: Number(res.headers.get('X-GPW-Props-Faces') || 0),
    archFaces: Number(res.headers.get('X-GPW-Arch-Faces') || 0),
    vegetationFaces: Number(res.headers.get('X-GPW-Vegetation-Faces') || 0),
    unresolvedVobs: Number(res.headers.get('X-GPW-Unresolved-Vobs') || 0),
    mountedVdfs: res.headers.get('X-GPW-Mounted-Vdfs') || '',
    warning: res.headers.get('X-GPW-Warning') || '',
    bbox: res.headers.get('X-GPW-BBox') || '',
    source: res.headers.get('X-GPW-Source') || fallbackSource,
    objText,
  }
}

function appendCompanions(body: FormData, companions?: CompanionVdfs | null) {
  if (!companions) return
  if (companions.meshes) body.append('meshes', companions.meshes, companions.meshes.name)
  if (companions.meshesAddon) {
    body.append('meshes_addon', companions.meshesAddon, companions.meshesAddon.name)
  }
  if (companions.textures) body.append('textures', companions.textures, companions.textures.name)
  if (companions.includeTextures) body.append('include_textures', 'true')
}

export async function fetchConverterHealth(): Promise<ConverterHealth | null> {
  try {
    const res = await fetch(`${apiBase()}/api/health`)
    if (!res.ok) return null
    return (await res.json()) as ConverterHealth
  } catch {
    return null
  }
}

function filenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header)
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1].trim())
    } catch {
      /* fall through */
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header)
  return plain?.[1]?.trim() || fallback
}

export async function exportChunks(opts: {
  objText: string
  chunks: { ix: number; iz: number }[]
  chunkCellSize: number
  originX: number
  originZ: number
  scale: number
  showTerrain: boolean
  showProps: boolean
  baseThickness?: number
  format: 'stl' | '3mf'
}): Promise<ChunkExportMeta> {
  const body = new FormData()
  body.append('file', new Blob([opts.objText], { type: 'model/obj' }), 'atlas.obj')
  body.append('chunks', JSON.stringify(opts.chunks))
  body.append('chunk_cell_size', String(opts.chunkCellSize))
  body.append('origin_x', String(opts.originX))
  body.append('origin_z', String(opts.originZ))
  body.append('scale', String(opts.scale))
  body.append('show_terrain', opts.showTerrain ? 'true' : 'false')
  body.append('show_props', opts.showProps ? 'true' : 'false')
  body.append('base_thickness', String(opts.baseThickness ?? 2))
  body.append('format', opts.format)

  const res = await fetch(`${apiBase()}/api/export/chunks`, {
    method: 'POST',
    body,
  })
  if (!res.ok) {
    throw new Error(await readError(res))
  }
  const blob = await res.blob()
  const fallbackName = `gpw-chunks.${opts.format}`
  return {
    format: res.headers.get('X-GPW-Format') || opts.format,
    vertices: Number(res.headers.get('X-GPW-Vertices') || 0),
    faces: Number(res.headers.get('X-GPW-Faces') || 0),
    watertight: res.headers.get('X-GPW-Watertight') === '1',
    manifold: res.headers.get('X-GPW-Manifold') === '1',
    isVolume: res.headers.get('X-GPW-Is-Volume') === '1',
    layers: res.headers.get('X-GPW-Export-Layers') || '',
    chunkCount: Number(res.headers.get('X-GPW-Chunk-Count') || opts.chunks.length),
    warning: res.headers.get('X-GPW-Warning') || '',
    blob,
    filename: filenameFromDisposition(res.headers.get('Content-Disposition'), fallbackName),
  }
}

export async function convertNativeFile(
  file: File,
  companions?: CompanionVdfs | null,
): Promise<NativeConvertMeta> {
  const body = new FormData()
  body.append('file', file, file.name)
  appendCompanions(body, companions)
  const res = await fetch(`${apiBase()}/api/convert`, {
    method: 'POST',
    body,
  })
  if (!res.ok) {
    throw new Error(await readError(res))
  }
  const objText = await res.text()
  return metaFromResponse(res, objText, file.name)
}

export async function listVdf(file: File): Promise<VdfListResult> {
  const body = new FormData()
  body.append('file', file, file.name)
  const res = await fetch(`${apiBase()}/api/vdf/list`, {
    method: 'POST',
    body,
  })
  if (!res.ok) {
    throw new Error(await readError(res))
  }
  return (await res.json()) as VdfListResult
}

export async function convertVdfEntry(
  file: File,
  entry: string,
  companions?: CompanionVdfs | null,
): Promise<NativeConvertMeta> {
  const body = new FormData()
  body.append('file', file, file.name)
  body.append('entry', entry)
  appendCompanions(body, companions)
  const res = await fetch(`${apiBase()}/api/vdf/convert`, {
    method: 'POST',
    body,
  })
  if (!res.ok) {
    throw new Error(await readError(res))
  }
  const objText = await res.text()
  return metaFromResponse(res, objText, entry)
}

export function isMeshSidecarName(name: string): boolean {
  return /^meshes(_addon)?$/i.test(name.replace(/\.[^.]+$/, ''))
}

export function isTextureSidecarName(name: string): boolean {
  const stem = name.replace(/\.[^.]+$/, '')
  return /^textures(_addon)?$/i.test(stem) || /^textures_.+/i.test(stem)
}

export function formatBBoxDe(bbox: string): string {
  if (!bbox) return ''
  const parts = bbox.split(',').map(Number)
  if (parts.length !== 6 || parts.some((n) => Number.isNaN(n))) return bbox
  const [minX, minY, minZ, maxX, maxY, maxZ] = parts
  const sx = (maxX - minX).toFixed(0)
  const sy = (maxY - minY).toFixed(0)
  const sz = (maxZ - minZ).toFixed(0)
  return `BBox ${sx}×${sy}×${sz} WE`
}
