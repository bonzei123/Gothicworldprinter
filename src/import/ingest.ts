import { useWorkshopStore } from '../store/workshopStore'
import type { LayerTag, MeshFormat } from '../types'
import { countTriangles, guessFormat, heuristicLayer, isNativeGothicFormat, isVdfFormat } from './heuristics'
import { loadMeshFromUrl, type BrowserMeshFormat } from './loaders'
import {
  convertNativeFile,
  convertVdfEntry,
  formatBBoxDe,
  listVdf,
  type NativeConvertMeta,
} from './nativeConvert'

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

async function loadObjIntoAtlas(
  displayName: string,
  formatLabel: MeshFormat,
  meta: NativeConvertMeta,
  sizeBytes: number,
) {
  const store = useWorkshopStore.getState()

  if (!meta.objText?.trim() || meta.faces <= 0 || meta.vertices <= 0) {
    pushFailedImport(
      displayName,
      formatLabel,
      sizeBytes,
      'Konverter lieferte leeres Mesh (0 Vertices/Faces) — nichts zum Anzeigen.',
    )
    return
  }

  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const blob = new Blob([meta.objText], { type: 'model/obj' })
  const objectUrl = URL.createObjectURL(blob)

  store.addImportMeta({
    id,
    name: displayName,
    format: formatLabel,
    sizeBytes,
    layer: 'unknown',
    layerManual: false,
    objectUrl,
  })

  const bboxHint = formatBBoxDe(meta.bbox)
  store.setStatus(
    bboxHint
      ? `Konvertiert: ${displayName} — ${meta.vertices.toLocaleString('de-DE')} Vertices / ${meta.faces.toLocaleString('de-DE')} Faces (${bboxHint}). Lade Mesh…`
      : `Konvertiert: ${displayName} — ${meta.vertices.toLocaleString('de-DE')} V / ${meta.faces.toLocaleString('de-DE')} Δ. Lade Mesh…`,
  )

  try {
    const object = await loadMeshFromUrl(objectUrl, 'obj')
    const tris = countTriangles(object)
    if (tris <= 0) {
      store.setImportObject(
        id,
        null,
        0,
        'OBJ geladen, aber ohne Dreiecke — Viewport bleibt leer.',
      )
      store.setStatus(`Fehler: ${displayName} — OBJ ohne Geometrie.`)
      return
    }
    const layer = heuristicLayer(displayName, object)
    store.setImportObject(id, object, tris)
    useWorkshopStore.setState((s) => ({
      imports: s.imports.map((item) =>
        item.id === id && !item.layerManual ? { ...item, layer } : item,
      ),
    }))
    store.setStatus(
      `Bereit: ${displayName} (${meta.format.toUpperCase()}→OBJ, ${tris.toLocaleString('de-DE')} Δ) → „${layerLabel(layer)}“. Welt wird eingepasst…`,
    )
    store.requestFit()
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unbekannter Ladefehler'
    store.setImportObject(id, null, null, msg)
    store.setStatus(`Fehlschlag bei ${displayName}: ${msg}`)
  }
}

async function ingestDirectMesh(file: File, format: BrowserMeshFormat) {
  const store = useWorkshopStore.getState()
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const objectUrl = URL.createObjectURL(file)
  store.addImportMeta({
    id,
    name: file.name,
    format,
    sizeBytes: file.size,
    layer: 'unknown',
    layerManual: false,
    objectUrl,
  })
  store.bumpLoading(1)
  store.setStatus(`Lade ${file.name} in den Atlas…`)
  try {
    const object = await loadMeshFromUrl(objectUrl, format)
    const layer = heuristicLayer(file.name, object)
    const tris = countTriangles(object)
    store.setImportObject(id, object, tris)
    useWorkshopStore.setState((s) => ({
      imports: s.imports.map((item) =>
        item.id === id && !item.layerManual ? { ...item, layer } : item,
      ),
    }))
    store.setStatus(`Eingetragen: ${file.name} → Schicht „${layerLabel(layer)}“.`)
    store.requestFit()
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unbekannter Ladefehler'
    store.setImportObject(id, null, null, msg)
    store.setStatus(`Fehlschlag bei ${file.name}: ${msg}`)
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
    await loadObjIntoAtlas(`${file.name} → OBJ`, 'obj', meta, file.size)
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

/** Shared ingest for file picker + drag-drop */
export async function ingestFiles(fileList: FileList | File[]) {
  const store = useWorkshopStore.getState()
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
