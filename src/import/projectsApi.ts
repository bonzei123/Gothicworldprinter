export type MeshesMountRef = {
  path?: string
  label?: string
  game?: string
  [key: string]: unknown
}

export type ProjectMeshMeta = {
  id: string
  name: string
  layer: 'terrain' | 'props' | 'unknown'
  format: string
  sourceName: string
  file: string
  sizeBytes: number
  vertices?: number | null
  faces?: number | null
}

export type ProjectSummary = {
  slug: string
  name: string
  createdAt?: string | null
  updatedAt?: string | null
  meshCount: number
  sizeBytes?: number
  sourceHint?: string
  meshesMount?: MeshesMountRef | null
}

export type ProjectDetail = ProjectSummary & {
  schema?: number
  meshes: ProjectMeshMeta[]
  workshop?: Record<string, unknown>
}

export type SaveProjectInput = {
  name: string
  slug?: string
  sourceHint?: string
  meshesMount?: MeshesMountRef | null
  workshop?: Record<string, unknown>
  overwrite?: boolean
  meshes: {
    id: string
    name: string
    layer: string
    format: string
    sourceName: string
    vertices?: number | null
    faces?: number | null
    objText: string
  }[]
}

function apiBase(): string {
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

export async function listProjects(): Promise<{ projects: ProjectSummary[]; root: string }> {
  const res = await fetch(`${apiBase()}/api/projects`)
  if (!res.ok) throw new Error(await readError(res))
  return (await res.json()) as { projects: ProjectSummary[]; root: string }
}

export async function getProject(slug: string): Promise<ProjectDetail> {
  const res = await fetch(`${apiBase()}/api/projects/${encodeURIComponent(slug)}`)
  if (!res.ok) throw new Error(await readError(res))
  return (await res.json()) as ProjectDetail
}

export async function deleteProject(slug: string): Promise<void> {
  const res = await fetch(`${apiBase()}/api/projects/${encodeURIComponent(slug)}`, {
    method: 'DELETE',
  })
  if (!res.ok) throw new Error(await readError(res))
}

export async function fetchProjectMeshObj(
  slug: string,
  meshId: string,
): Promise<{ objText: string; layer: string; source: string }> {
  const res = await fetch(
    `${apiBase()}/api/projects/${encodeURIComponent(slug)}/meshes/${encodeURIComponent(meshId)}`,
  )
  if (!res.ok) throw new Error(await readError(res))
  const objText = await res.text()
  return {
    objText,
    layer: res.headers.get('X-GPW-Layer') || 'unknown',
    source: res.headers.get('X-GPW-Source') || meshId,
  }
}

export async function saveProject(input: SaveProjectInput): Promise<ProjectDetail> {
  const body = new FormData()
  body.append('name', input.name)
  if (input.slug) body.append('slug', input.slug)
  if (input.sourceHint) body.append('source_hint', input.sourceHint)
  body.append('overwrite', input.overwrite === false ? 'false' : 'true')
  if (input.meshesMount) {
    body.append('meshes_mount', JSON.stringify(input.meshesMount))
  }
  if (input.workshop) {
    body.append('workshop', JSON.stringify(input.workshop))
  }

  const meshesMeta = input.meshes.map((m) => ({
    id: m.id,
    name: m.name,
    layer: m.layer,
    format: m.format,
    sourceName: m.sourceName,
    vertices: m.vertices ?? null,
    faces: m.faces ?? null,
  }))
  body.append('meshes_meta', JSON.stringify(meshesMeta))

  for (const mesh of input.meshes) {
    body.append(
      'files',
      new Blob([mesh.objText], { type: 'model/obj' }),
      `${mesh.id}.obj`,
    )
  }

  const res = await fetch(`${apiBase()}/api/projects`, {
    method: 'POST',
    body,
  })
  if (!res.ok) throw new Error(await readError(res))
  return (await res.json()) as ProjectDetail
}

export function slugifyClient(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 64)
  return slug || 'projekt'
}

export function formatBytesDe(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}
