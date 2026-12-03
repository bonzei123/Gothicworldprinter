import { Group, type Object3D } from 'three'
import { useWorkshopStore } from '../store/workshopStore'
import type { LayerTag, MeshFormat } from '../types'
import {
  countTriangles,
  guessFormat,
  heuristicLayer,
  isNativeGothicFormat,
  isVdfFormat,
  layerFromObjectName,
} from './heuristics'
import { loadMeshFromUrl, type BrowserMeshFormat } from './loaders'
import {
  convertNativeFile,
  convertVdfEntry,
  formatBBoxDe,
  listVdf,
  type NativeConvertMeta,
} from './nativeConvert'
import {
  fetchProjectMeshObj,
  getProject,
  type ProjectDetail,
} from './projectsApi'
import type { ScalePresetId } from '../types'

function layerLabel(layer: LayerTag) {
  if (layer === 'terrain') return 'Terrain'
  if (layer === 'props') return 'Props'
  return 'Unklar'
}

function preferVdfEntries<T extends { path: string; name: string; format: string | null }>(
  entries: T[],
): T[] {
  const worlds = entries.filter((e) => /world/i.test(e.name) && e.format === 'zen')
  if (worlds.length) return worlds.slice(0, 3)
  const zens = entries.filter((e) => e.format === 'zen')
  if (zens.length) return zens.slice(0, 3)
  return entries.slice(0, 8)
}

function ensureLayersVisible() {
  const store = useWorkshopStore.getState()
  store.setShowTerrain(true)
  store.setShowProps(true)
}

function pushFailedImport(name: string, format: MeshFormat, sizeBytes: number, error: string) {
  const store = useWorkshopStore.getState()
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  store.addImportMeta({
    id,
    name,
    format,
    sizeBytes,
    layer: 'unknown',
    layerManual: false,
    objectUrl: '',
  })
  store.setImportObject(id, null, null, error)
  store.setStatus(`Fehler: ${name} — ${error}`)
}

function splitTerrainProps(root: Object3D): { terrain: Group | null; props: Group | null } {
  const terrain = new Group()
  terrain.name = 'terrain-split'
  const props = new Group()
  props.name = 'props-split'
  let hasTerrain = false
  let hasProps = false

  const children = [...root.children]
  if (children.length === 0) {
    // Single mesh root — treat whole object by name
    const layer = layerFromObjectName(root.name)
    if (layer === 'props') {
      props.add(root.clone(true))
      return { terrain: null, props }
    }
    terrain.add(root.clone(true))
    return { terrain, props: null }
  }

  for (const child of children) {
    const layer = layerFromObjectName(child.name)
    if (layer === 'props') {
      // *_ARCH, *_VEGETATION, VOB_* → props (Peel lifts these off terrain)
      props.add(child.clone(true))
      hasProps = true
    } else if (layer === 'terrain') {
      // Only filtered ground (*_TERRAIN)
      terrain.add(child.clone(true))
      hasTerrain = true
    } else {
      // Unknown child names under a world OBJ → keep with terrain (legacy level mesh)
      terrain.add(child.clone(true))
      hasTerrain = true
    }
  }

  return {
    terrain: hasTerrain ? terrain : null,
    props: hasProps ? props : null,
  }
}

async function registerLoadedObject(
  displayName: string,
  formatLabel: MeshFormat,
  object: Object3D,
  sizeBytes: number,
  objectUrl: string,
  layer: LayerTag,
  extraStatus?: string,
) {
  const store = useWorkshopStore.getState()
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const tris = countTriangles(object)
  store.addImportMeta({
    id,
    name: displayName,
    format: formatLabel,
    sizeBytes,
    layer,
    layerManual: false,
    objectUrl,
  })
  if (tris <= 0) {
    store.setImportObject(
      id,
      null,
      0,
      'OBJ geladen, aber ohne Dreiecke — Viewport bleibt leer.',
    )
    store.setStatus(`Fehler: ${displayName} — OBJ ohne Geometrie.`)
    return false
  }
  store.setImportObject(id, object, tris)
  store.setStatus(
    extraStatus ??
      `Bereit: ${displayName} → „${layerLabel(layer)}“ (${tris.toLocaleString('de-DE')} Δ).`,
  )
  return true
}

async function loadObjIntoAtlas(
  displayName: string,
  formatLabel: MeshFormat,
  meta: NativeConvertMeta,
  sizeBytes: number,
) {
  const store = useWorkshopStore.getState()
  ensureLayersVisible()

  if (!meta.objText?.trim() || meta.faces <= 0 || meta.vertices <= 0) {
    pushFailedImport(
      displayName,
      formatLabel,
      sizeBytes,
      'Konverter lieferte leeres Mesh (0 Vertices/Faces) — nichts zum Anzeigen.',
    )
    return
  }

  const propsOnly =
    meta.format === 'zen' && meta.terrainFaces <= 0 && meta.propsFaces > 0
  const propsOnlyMsg =
    meta.warning ||
    'Nur Props/VOB-Meshes — Terrain/Weltmesh fehlt. Schicht-Toggle hilft nicht; bitte WORLD.ZEN mit kompiliertem Mesh laden.'

  const bboxHint = formatBBoxDe(meta.bbox)
  store.setStatus(
    bboxHint
      ? `Konvertiert: ${displayName} — ${meta.vertices.toLocaleString('de-DE')} Vertices / ${meta.faces.toLocaleString('de-DE')} Faces (Terrain ${meta.terrainFaces.toLocaleString('de-DE')} / Props ${meta.propsFaces.toLocaleString('de-DE')}, ${bboxHint}). Lade Mesh…`
      : `Konvertiert: ${displayName} — ${meta.vertices.toLocaleString('de-DE')} V / ${meta.faces.toLocaleString('de-DE')} Δ. Lade Mesh…`,
  )

  const blob = new Blob([meta.objText], { type: 'model/obj' })
  const objectUrl = URL.createObjectURL(blob)

  try {
    const object = await loadMeshFromUrl(objectUrl, 'obj')
    const tris = countTriangles(object)
    if (tris <= 0) {
      pushFailedImport(
        displayName,
        formatLabel,
        sizeBytes,
        'OBJ geladen, aber ohne Dreiecke — Viewport bleibt leer.',
      )
      URL.revokeObjectURL(objectUrl)
      return
    }

    const preferTerrain = meta.format === 'zen' || meta.format === 'msh'
    const split =
      (meta.format === 'zen' || meta.format === 'msh') &&
      (meta.terrainFaces > 0 || meta.propsFaces > 0 || meta.archFaces > 0)
        ? splitTerrainProps(object)
        : null

    let loaded = false
    if (split && split.terrain && split.props) {
      // Two atlas entries so layer toggles actually separate Gelände / Gebäude.
      URL.revokeObjectURL(objectUrl)
      const tUrl = URL.createObjectURL(blob)
      const pUrl = URL.createObjectURL(blob)
      loaded =
        (await registerLoadedObject(
          `${displayName} · Terrain`,
          formatLabel,
          split.terrain,
          sizeBytes,
          tUrl,
          'terrain',
        )) || loaded
      loaded =
        (await registerLoadedObject(
          `${displayName} · Props`,
          formatLabel,
          split.props,
          sizeBytes,
          pUrl,
          'props',
        )) || loaded
    } else if (split?.terrain) {
      loaded = await registerLoadedObject(
        displayName,
        formatLabel,
        split.terrain,
        sizeBytes,
        objectUrl,
        'terrain',
      )
    } else if (split?.props || propsOnly) {
      // Surface as import error row + still show props geometry.
      if (propsOnly) {
        pushFailedImport(displayName, formatLabel, sizeBytes, propsOnlyMsg)
      }
      loaded = await registerLoadedObject(
        `${displayName} · Props`,
        formatLabel,
        split?.props ?? object,
        sizeBytes,
        objectUrl,
        'props',
        propsOnly
          ? `Warnung: ${displayName} — nur Props, kein Terrain/Weltmesh.`
          : undefined,
      )
    } else {
      const layer = heuristicLayer(displayName, object, {
        sourceFormat: meta.format,
        preferTerrain,
      })
      loaded = await registerLoadedObject(
        displayName,
        formatLabel,
        object,
        sizeBytes,
        objectUrl,
        layer,
      )
    }

    if (meta.warning && !propsOnly) {
      store.setStatus(
        `${useWorkshopStore.getState().status} Hinweis: ${meta.warning}`,
      )
    }
    if (loaded) store.requestFit()
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unbekannter Ladefehler'
    pushFailedImport(displayName, formatLabel, sizeBytes, msg)
    URL.revokeObjectURL(objectUrl)
  }
}

async function ingestDirectMesh(file: File, format: BrowserMeshFormat) {
  const store = useWorkshopStore.getState()
  ensureLayersVisible()
  const objectUrl = URL.createObjectURL(file)
  store.bumpLoading(1)
  store.setStatus(`Lade ${file.name} in den Atlas…`)
  try {
    const object = await loadMeshFromUrl(objectUrl, format)
    const split = format === 'obj' ? splitTerrainProps(object) : null
    if (split?.terrain && split.props) {
      URL.revokeObjectURL(objectUrl)
      const tUrl = URL.createObjectURL(file)
      const pUrl = URL.createObjectURL(file)
      await registerLoadedObject(
        `${file.name} · Terrain`,
        format,
        split.terrain,
        file.size,
        tUrl,
        'terrain',
      )
      await registerLoadedObject(
        `${file.name} · Props`,
        format,
        split.props,
        file.size,
        pUrl,
        'props',
      )
      store.requestFit()
      return
    }

    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const layer = heuristicLayer(file.name, object)
    const tris = countTriangles(object)
    store.addImportMeta({
      id,
      name: file.name,
      format,
      sizeBytes: file.size,
      layer,
      layerManual: false,
      objectUrl,
    })
    store.setImportObject(id, object, tris)
    store.setStatus(`Eingetragen: ${file.name} → Schicht „${layerLabel(layer)}“.`)
    store.requestFit()
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unbekannter Ladefehler'
    pushFailedImport(file.name, format, file.size, msg)
    URL.revokeObjectURL(objectUrl)
  } finally {
    store.bumpLoading(-1)
  }
}

async function ingestNativeGothic(file: File, format: MeshFormat) {
  const store = useWorkshopStore.getState()
  store.bumpLoading(1)
  store.setStatus(
    `Konvertiere ${file.name} mit ZenKit (nativ ${format.toUpperCase()}) — große Welten brauchen Geduld…`,
  )
  try {
    const meta = await convertNativeFile(file)
    await loadObjIntoAtlas(`${file.name} → OBJ`, format === 'mrm' ? 'obj' : 'obj', meta, file.size)
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Konverterfehler'
    pushFailedImport(file.name, format, file.size, `Native Konvertierung fehlgeschlagen: ${msg}`)
  } finally {
    store.bumpLoading(-1)
  }
}

async function ingestVdf(file: File) {
  const store = useWorkshopStore.getState()
  store.bumpLoading(1)
  store.setStatus(`Lese VDF ${file.name}…`)
  try {
    const listed = await listVdf(file)
    const convertible = listed.entries.filter((e) => e.convertible)
    if (!convertible.length) {
      store.setStatus(
        `${file.name}: ${listed.hint} (${listed.total} Dateien). Tipp: Worlds.vdf → WORLD.ZEN / NEWWORLD.ZEN.`,
      )
      return
    }

    const picks = preferVdfEntries(convertible)
    store.setStatus(
      `${file.name}: ${listed.convertibleCount} konvertierbar — importiere ${picks.length}: ${picks.map((p) => p.name).join(', ')}`,
    )

    for (const entry of picks) {
      store.setStatus(`VDF ${file.name} → ${entry.path} wird konvertiert…`)
      try {
        const meta = await convertVdfEntry(file, entry.path)
        await loadObjIntoAtlas(`${entry.name} (aus ${file.name})`, 'obj', meta, entry.size)
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Konverterfehler'
        pushFailedImport(
          `${entry.name} (aus ${file.name})`,
          (entry.format as MeshFormat) || 'vdf',
          entry.size,
          `VDF-Eintrag fehlgeschlagen: ${msg}`,
        )
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'VDF-Fehler'
    store.setStatus(`VDF konnte nicht gelesen werden (${file.name}): ${msg}`)
  } finally {
    store.bumpLoading(-1)
  }
}

/** Open a saved project from disk cache — no ZenKit re-convert. */
export async function openProject(slug: string): Promise<ProjectDetail> {
  const store = useWorkshopStore.getState()
  store.bumpLoading(1)
  store.setStatus(`Öffne Projekt „${slug}“ aus dem Cache…`)
  try {
    const project = await getProject(slug)
    store.clearImports()
    store.setActiveProject(project.slug, project.name)

    // Default layers on so cached meshes are visible; workshop prefs may refine.
    ensureLayersVisible()
    const workshop = project.workshop || {}
    if (typeof workshop.chunkCellSize === 'number') {
      store.setChunkCellSize(workshop.chunkCellSize)
    }
    if (typeof workshop.showTerrain === 'boolean') {
      store.setShowTerrain(workshop.showTerrain)
    }
    if (typeof workshop.showProps === 'boolean') {
      store.setShowProps(workshop.showProps)
    }
    if (typeof workshop.scalePresetId === 'string') {
      store.setScalePresetId(workshop.scalePresetId as ScalePresetId)
    }
    if (typeof workshop.customWorldUnitsPerZoll === 'number') {
      store.setCustomWorldUnitsPerZoll(workshop.customWorldUnitsPerZoll)
    }

    let loaded = 0
    for (const mesh of project.meshes || []) {
      store.setStatus(`Projekt ${project.name}: lade ${mesh.name}…`)
      try {
        const { objText } = await fetchProjectMeshObj(project.slug, mesh.id)
        if (!objText.trim()) {
          pushFailedImport(mesh.name, 'obj', mesh.sizeBytes || 0, 'Leerer Projekt-Cache.')
          continue
        }
        const blob = new Blob([objText], { type: 'model/obj' })
        const objectUrl = URL.createObjectURL(blob)
        const object = await loadMeshFromUrl(objectUrl, 'obj')
        const layer = (mesh.layer as LayerTag) || 'unknown'
        const ok = await registerLoadedObject(
          mesh.name,
          'obj',
          object,
          mesh.sizeBytes || objText.length,
          objectUrl,
          layer,
          `Projekt „${project.name}“: ${mesh.name} aus Cache.`,
        )
        if (ok) loaded += 1
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Ladefehler'
        pushFailedImport(mesh.name, 'obj', mesh.sizeBytes || 0, msg)
      }
    }

    const mountHint = project.meshesMount?.label || project.meshesMount?.path
    store.setStatus(
      loaded > 0
        ? `Projekt „${project.name}“ geöffnet — ${loaded} Mesh(es) aus Cache${
            mountHint ? ` · Meshes-Mount: ${mountHint}` : ''
          }.`
        : `Projekt „${project.name}“ ohne ladbare Meshes.`,
    )
    if (loaded > 0) store.requestFit()
    return project
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Projektfehler'
    store.setStatus(`Projekt konnte nicht geöffnet werden: ${msg}`)
    throw err
  } finally {
    store.bumpLoading(-1)
  }
}

/** Shared ingest for file picker + drag-drop */
export async function ingestFiles(fileList: FileList | File[]) {
  const store = useWorkshopStore.getState()
  ensureLayersVisible()
  for (const file of Array.from(fileList)) {
    if (isVdfFormat(file.name)) {
      await ingestVdf(file)
      continue
    }

    const format = guessFormat(file.name)
    if (!format) {
      store.setStatus(
        `Übersprungen: ${file.name} — GLTF/GLB, OBJ, STL oder nativ ZEN/MSH/MRM/VDF.`,
      )
      continue
    }

    if (isNativeGothicFormat(format)) {
      await ingestNativeGothic(file, format)
      continue
    }

    await ingestDirectMesh(file, format as BrowserMeshFormat)
  }
}
