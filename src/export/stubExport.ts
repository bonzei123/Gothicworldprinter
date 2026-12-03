import type { ChunkCell } from '../store/workshopStore'

/** Placeholder export — downloads a text stub until real mesh clip lands. */
export function downloadExportStub(opts: {
  format: 'obj' | 'stl'
  selectedChunks: ChunkCell[]
  peelActive: boolean
  scaleLabel: string
}) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const chunkNote =
    opts.selectedChunks.length === 0
      ? 'keine Chunk-Auswahl (ganze sichtbare Szene als Platzhalter)'
      : opts.selectedChunks.map((c) => `(${c.ix},${c.iz})`).join(', ')

  if (opts.format === 'obj') {
    const body = [
      '# Gothic Print Worlds — Export-Stub',
      `# Format: OBJ`,
      `# Maßstab: ${opts.scaleLabel}`,
      `# Peel: ${opts.peelActive ? 'aktiv (nur Vorschau)' : 'aus'}`,
      `# Chunks: ${chunkNote}`,
      '#',
      '# Echte Mesh-Clips folgen in einer späteren Schmiede-Version.',
      'o gpw_stub',
      'v 0 0 0',
      'v 1 0 0',
      'v 0 0 1',
      'f 1 2 3',
      '',
    ].join('\n')
    triggerDownload(body, `gpw-chunk-stub-${stamp}.obj`, 'text/plain')
    return
  }

  // Minimal ASCII STL triangle
  const body = [
    'solid gpw_stub',
    '  facet normal 0 1 0',
    '    outer loop',
    '      vertex 0 0 0',
    '      vertex 1 0 0',
    '      vertex 0 0 1',
    '    endloop',
    '  endfacet',
    'endsolid gpw_stub',
    '',
  ].join('\n')
  triggerDownload(body, `gpw-chunk-stub-${stamp}.stl`, 'model/stl')
}

function triggerDownload(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}
