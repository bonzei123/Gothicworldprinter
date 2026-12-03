import { useRef } from 'react'
import { useWorkshopStore } from '../store/workshopStore'
import { guessFormat, heuristicLayer, countTriangles } from '../import/heuristics'
import { loadMeshFromUrl } from '../import/loaders'
import type { LayerTag } from '../types'

function formatBytes(n: number) {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

export function ImportPanel() {
  const inputRef = useRef<HTMLInputElement>(null)
  const imports = useWorkshopStore((s) => s.imports)
  const addImportMeta = useWorkshopStore((s) => s.addImportMeta)
  const setImportObject = useWorkshopStore((s) => s.setImportObject)
  const removeImport = useWorkshopStore((s) => s.removeImport)
  const setLayer = useWorkshopStore((s) => s.setLayer)
  const setStatus = useWorkshopStore((s) => s.setStatus)
  const bumpLoading = useWorkshopStore((s) => s.bumpLoading)
  const requestFit = useWorkshopStore((s) => s.requestFit)
  const loadingCount = useWorkshopStore((s) => s.loadingCount)

  async function ingestFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList)
    for (const file of files) {
      const format = guessFormat(file.name)
      if (!format) {
        setStatus(`Übersprungen: ${file.name} — nur GLTF/GLB, OBJ, STL.`)
        continue
      }
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      const objectUrl = URL.createObjectURL(file)
      addImportMeta({
        id,
        name: file.name,
        format,
        sizeBytes: file.size,
        layer: 'unknown',
        layerManual: false,
        objectUrl,
      })
      bumpLoading(1)
      setStatus(`Lade ${file.name} in den Atlas…`)
      try {
        const object = await loadMeshFromUrl(objectUrl, format)
        const layer = heuristicLayer(file.name, object)
        const tris = countTriangles(object)
        setImportObject(id, object, tris)
        useWorkshopStore.setState((s) => ({
          imports: s.imports.map((item) =>
            item.id === id && !item.layerManual ? { ...item, layer } : item,
          ),
        }))
        setStatus(`Eingetragen: ${file.name} → Schicht „${layerLabel(layer)}“.`)
        requestFit()
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unbekannter Ladefehler'
        setImportObject(id, null, null, msg)
        setStatus(`Fehlschlag bei ${file.name}: ${msg}`)
      } finally {
        bumpLoading(-1)
      }
    }
  }

  return (
    <section className="panel">
      <h3 className="panel-title">Kartografentruhe</h3>
      <p className="panel-hint">
        Ziehe GLTF/GLB, OBJ oder STL auf den Atlas — oder öffne die Truhe per Hand.
      </p>
      <div className="btn-row">
        <button type="button" className="btn primary" onClick={() => inputRef.current?.click()}>
          Dateien wählen
        </button>
        <input
          ref={inputRef}
          type="file"
          hidden
          multiple
          accept=".gltf,.glb,.obj,.stl,model/gltf-binary,model/gltf+json,model/obj,model/stl"
          onChange={(e) => {
            if (e.target.files?.length) void ingestFiles(e.target.files)
            e.target.value = ''
          }}
        />
      </div>
      {loadingCount > 0 && (
        <p className="panel-hint" style={{ marginTop: '0.5rem' }}>
          Noch {loadingCount} Mesh(es) auf dem Amboss…
        </p>
      )}
      <div className="import-list" style={{ marginTop: '0.65rem' }}>
        {imports.length === 0 && (
          <p className="panel-hint">Noch nichts geladen. Die Kolonie wartet draußen.</p>
        )}
        {imports.map((item) => (
          <div className="import-item" key={item.id}>
            <strong>{item.name}</strong>
            <button
              type="button"
              className="btn"
              style={{ padding: '0.15rem 0.4rem', fontSize: '0.72rem' }}
              onClick={() => removeImport(item.id)}
            >
              Weg
            </button>
            <div className="import-meta">
              <span>{item.format.toUpperCase()}</span>
              <span>{formatBytes(item.sizeBytes)}</span>
              {item.triangleHint != null && (
                <span>{item.triangleHint.toLocaleString('de-DE')} Δ</span>
              )}
              {item.loadError && <span style={{ color: 'var(--danger)' }}>{item.loadError}</span>}
              <label>
                Schicht{' '}
                <select
                  value={item.layer}
                  onChange={(e) => setLayer(item.id, e.target.value as LayerTag)}
                >
                  <option value="terrain">Terrain</option>
                  <option value="props">Props / Gebäude</option>
                  <option value="unknown">Unklar</option>
                </select>
              </label>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

function layerLabel(layer: LayerTag) {
  if (layer === 'terrain') return 'Terrain'
  if (layer === 'props') return 'Props'
  return 'Unklar'
}

/** Shared ingest for drag-drop from shell */
export async function ingestDroppedFiles(files: FileList | File[]) {
  // Re-implemented via store actions for drop handler in shell
  const store = useWorkshopStore.getState()
  for (const file of Array.from(files)) {
    const format = guessFormat(file.name)
    if (!format) {
      store.setStatus(`Übersprungen: ${file.name} — nur GLTF/GLB, OBJ, STL.`)
      continue
    }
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
}
