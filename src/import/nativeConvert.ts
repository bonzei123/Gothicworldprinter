export type NativeConvertMeta = {
  format: string
  vertices: number
  faces: number
  terrainFaces: number
  propsFaces: number
  unresolvedVobs: number
  warning: string
  bbox: string
  source: string
  objText: string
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
  total: number
  convertibleCount: number
  entries: VdfEntry[]
  hint: string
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
    unresolvedVobs: Number(res.headers.get('X-GPW-Unresolved-Vobs') || 0),
    warning: res.headers.get('X-GPW-Warning') || '',
    bbox: res.headers.get('X-GPW-BBox') || '',
    source: res.headers.get('X-GPW-Source') || fallbackSource,
    objText,
  }
}

export async function convertNativeFile(file: File): Promise<NativeConvertMeta> {
  const body = new FormData()
  body.append('file', file, file.name)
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

export async function convertVdfEntry(file: File, entry: string): Promise<NativeConvertMeta> {
  const body = new FormData()
  body.append('file', file, file.name)
  body.append('entry', entry)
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
