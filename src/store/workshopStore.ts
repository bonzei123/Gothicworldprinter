import { create } from 'zustand'
import type { Object3D } from 'three'
import type { LayerTag, MeshFormat, ScalePresetId } from '../types'


export type ImportEntry = {
  id: string
  name: string
  format: MeshFormat
  sizeBytes: number
  layer: LayerTag
  layerManual: boolean
  objectUrl: string
  object: Object3D | null
  triangleHint: number | null
  loadError: string | null
}

export type ChunkCell = { ix: number; iz: number }

export type ScalePreset = {
  id: ScalePresetId
  label: string
  /** Uniform scene scale multiplier applied on top of world units */
  scale: number
  /** World units that map to 1 Zoll (inch) for readout */
  worldUnitsPerZoll: number
}

export const SCALE_PRESETS: ScalePreset[] = [
  {
    id: 'tisch-kolonie',
    label: 'Tisch-Kolonie (~70 cm)',
    scale: 0.012,
    worldUnitsPerZoll: 250,
  },
  {
    id: 'stadt-detail',
    label: 'Stadt-Detail',
    scale: 0.035,
    worldUnitsPerZoll: 90,
  },
  {
    id: 'custom-zoll',
    label: '1 Zoll = X Weltmeter',
    scale: 0.02,
    worldUnitsPerZoll: 100,
  },
]

type WorkshopState = {
  imports: ImportEntry[]
  showTerrain: boolean
  showProps: boolean
  showGridFloor: boolean
  showChunkGrid: boolean
  chunkCellSize: number
  selectedChunks: ChunkCell[]
  scalePresetId: ScalePresetId
  customWorldUnitsPerZoll: number
  peelActive: boolean
  peelLift: number
  fitToken: number
  worldBounds: { minX: number; maxX: number; minZ: number; maxZ: number } | null
  status: string
  helpOpen: boolean
  dropActive: boolean
  loadingCount: number
  activeProjectSlug: string | null
  activeProjectName: string | null
  /** Sticky Meshes.vdf (and optional addon/textures) for VOB resolution. */
  companionMeshes: File | null
  companionMeshesAddon: File | null
  companionTextures: File | null
  serverDataDir: string | null

  addImportMeta: (entry: Omit<ImportEntry, 'object' | 'triangleHint' | 'loadError'> & { object?: Object3D | null }) => void
  setImportObject: (id: string, object: Object3D | null, triangleHint: number | null, error?: string | null) => void
  removeImport: (id: string) => void
  clearImports: () => void
  setLayer: (id: string, layer: LayerTag) => void
  setShowTerrain: (v: boolean) => void
  setShowProps: (v: boolean) => void
  setShowGridFloor: (v: boolean) => void
  setShowChunkGrid: (v: boolean) => void
  setChunkCellSize: (v: number) => void
  toggleChunk: (cell: ChunkCell, additive: boolean) => void
  clearChunks: () => void
  setScalePresetId: (id: ScalePresetId) => void
  setCustomWorldUnitsPerZoll: (v: number) => void
  setPeelActive: (v: boolean) => void
  setPeelLift: (v: number) => void
  requestFit: () => void
  setWorldBounds: (b: WorkshopState['worldBounds']) => void
  setStatus: (s: string) => void
  setHelpOpen: (v: boolean) => void
  setDropActive: (v: boolean) => void
  bumpLoading: (delta: number) => void
  setActiveProject: (slug: string | null, name?: string | null) => void
  setCompanionMeshes: (file: File | null) => void
  setCompanionMeshesAddon: (file: File | null) => void
  setCompanionTextures: (file: File | null) => void
  setServerDataDir: (path: string | null) => void
  clearCompanions: () => void
}

export const useWorkshopStore = create<WorkshopState>((set, get) => ({
  imports: [],
  showTerrain: true,
  showProps: true,
  showGridFloor: true,
  showChunkGrid: true,
  chunkCellSize: 1000,
  selectedChunks: [],
  scalePresetId: 'tisch-kolonie',
  customWorldUnitsPerZoll: 100,
  peelActive: false,
  peelLift: 0,
  fitToken: 0,
  worldBounds: null,
  status: 'Die Truhe ist leer — wirf eine Welt hinein.',
  helpOpen: false,
  dropActive: false,
  loadingCount: 0,
  activeProjectSlug: null,
  activeProjectName: null,
  companionMeshes: null,
  companionMeshesAddon: null,
  companionTextures: null,
  serverDataDir: null,

  addImportMeta: (entry) =>
    set((s) => ({
      imports: [
        ...s.imports,
        {
          object: entry.object ?? null,
          triangleHint: null,
          loadError: null,
          ...entry,
        },
      ],
    })),

  setImportObject: (id, object, triangleHint, error = null) =>
    set((s) => ({
      imports: s.imports.map((item) =>
        item.id === id
          ? { ...item, object, triangleHint, loadError: error }
          : item,
      ),
    })),

  removeImport: (id) => {
    const item = get().imports.find((i) => i.id === id)
    if (item?.objectUrl?.startsWith('blob:')) URL.revokeObjectURL(item.objectUrl)
    set((s) => ({
      imports: s.imports.filter((i) => i.id !== id),
      status:
        s.imports.length <= 1
          ? 'Die Truhe ist leer — wirf eine Welt hinein.'
          : `${s.imports.length - 1} Mesh(es) im Atlas.`,
    }))
  },

  clearImports: () => {
    for (const item of get().imports) {
      if (item?.objectUrl?.startsWith('blob:')) URL.revokeObjectURL(item.objectUrl)
    }
    set({
      imports: [],
      selectedChunks: [],
      worldBounds: null,
      peelActive: false,
      peelLift: 0,
      status: 'Die Truhe ist leer — wirf eine Welt hinein.',
    })
  },

  setLayer: (id, layer) =>
    set((s) => ({
      imports: s.imports.map((item) =>
        item.id === id ? { ...item, layer, layerManual: true } : item,
      ),
    })),

  setShowTerrain: (showTerrain) => set({ showTerrain }),
  setShowProps: (showProps) => set({ showProps }),
  setShowGridFloor: (showGridFloor) => set({ showGridFloor }),
  setShowChunkGrid: (showChunkGrid) => set({ showChunkGrid }),
  setChunkCellSize: (chunkCellSize) => set({ chunkCellSize, selectedChunks: [] }),

  toggleChunk: (cell, additive) =>
    set((s) => {
      const key = `${cell.ix}:${cell.iz}`
      const exists = s.selectedChunks.some((c) => `${c.ix}:${c.iz}` === key)
      if (!additive) {
        return { selectedChunks: exists && s.selectedChunks.length === 1 ? [] : [cell] }
      }
      if (exists) {
        return {
          selectedChunks: s.selectedChunks.filter((c) => `${c.ix}:${c.iz}` !== key),
        }
      }
      return { selectedChunks: [...s.selectedChunks, cell] }
    }),

  clearChunks: () => set({ selectedChunks: [] }),
  setScalePresetId: (scalePresetId) => set({ scalePresetId }),
  setCustomWorldUnitsPerZoll: (customWorldUnitsPerZoll) => set({ customWorldUnitsPerZoll }),
  setPeelActive: (peelActive) =>
    set({
      peelActive,
      peelLift: peelActive ? 1 : 0,
      status: peelActive
        ? 'Peel Mode: ARCH / Vegetation / VOBs heben sich vom Terrain.'
        : 'Peel Mode aus.',
    }),
  setPeelLift: (peelLift) => set({ peelLift }),
  requestFit: () => set((s) => ({ fitToken: s.fitToken + 1 })),
  setWorldBounds: (worldBounds) => set({ worldBounds }),
  setStatus: (status) => set({ status }),
  setHelpOpen: (helpOpen) => set({ helpOpen }),
  setDropActive: (dropActive) => set({ dropActive }),
  bumpLoading: (delta) =>
    set((s) => ({ loadingCount: Math.max(0, s.loadingCount + delta) })),
  setActiveProject: (slug, name = null) =>
    set({
      activeProjectSlug: slug,
      activeProjectName: slug ? name ?? slug : null,
    }),
  setCompanionMeshes: (companionMeshes) => set({ companionMeshes }),
  setCompanionMeshesAddon: (companionMeshesAddon) => set({ companionMeshesAddon }),
  setCompanionTextures: (companionTextures) => set({ companionTextures }),
  setServerDataDir: (serverDataDir) => set({ serverDataDir }),
  clearCompanions: () =>
    set({
      companionMeshes: null,
      companionMeshesAddon: null,
      companionTextures: null,
      status: 'Meshes.vdf gelöst — VOBs brauchen wieder ein Mesh-Archiv.',
    }),
}))

export function getActiveScale(state: {
  scalePresetId: ScalePresetId
  customWorldUnitsPerZoll: number
}): ScalePreset {
  const base =
    SCALE_PRESETS.find((p) => p.id === state.scalePresetId) ?? SCALE_PRESETS[0]
  if (state.scalePresetId === 'custom-zoll') {
    const wu = Math.max(1, state.customWorldUnitsPerZoll)
    // Map "world units per Zoll" into a rough uniform scale (1 Zoll ≈ 25.4 mm visual units)
    return {
      ...base,
      worldUnitsPerZoll: wu,
      scale: 25.4 / wu,
    }
  }
  return base
}
