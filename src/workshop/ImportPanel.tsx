import { useRef } from 'react'
import { useWorkshopStore } from '../store/workshopStore'
import { ingestFiles } from '../import/ingest'
import type { LayerTag } from '../types'

function formatBytes(n: number) {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

export function ImportPanel() {
  const inputRef = useRef<HTMLInputElement>(null)
  const imports = useWorkshopStore((s) => s.imports)
  const removeImport = useWorkshopStore((s) => s.removeImport)
  const setLayer = useWorkshopStore((s) => s.setLayer)
  const loadingCount = useWorkshopStore((s) => s.loadingCount)

  return (
    <section className="panel">
      <h3 className="panel-title">Kartografentruhe</h3>
      <p className="panel-hint">
        Ziehe <strong>ZEN / MSH / MRM / VDF</strong> oder GLTF/OBJ/STL auf den Atlas — ohne Blender.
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
          accept=".gltf,.glb,.obj,.stl,.zen,.msh,.mrm,.vdf,model/gltf-binary,model/gltf+json,model/obj,model/stl"
          onChange={(e) => {
            if (e.target.files?.length) void ingestFiles(e.target.files)
            e.target.value = ''
          }}
        />
      </div>
      {loadingCount > 0 && (
        <p className="panel-hint" style={{ marginTop: '0.5rem' }} role="status">
          Lade… noch {loadingCount} Aufgabe(n) (ZenKit-Konvertierung / Mesh-Laden). Bitte warten —
          danach erscheint die Geometrie und die Kamera passt die Welt ein.
        </p>
      )}
      <div className="import-list" style={{ marginTop: '0.65rem' }}>
        {imports.length === 0 && loadingCount === 0 && (
          <p className="panel-hint">
            Noch nichts geladen. Nach der Dateiauswahl: Status oben → Vertices/Faces → Mesh im Atlas
            (automatisch „Welt einpassen“).
          </p>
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
              {item.object && item.triangleHint == null && (
                <span style={{ color: 'var(--muted, #8a8578)' }}>Lade Mesh…</span>
              )}
              {!item.object && !item.loadError && (
                <span style={{ color: 'var(--muted, #8a8578)' }}>Warte auf Geometrie…</span>
              )}
              {item.triangleHint != null && item.triangleHint > 0 && (
                <span>{item.triangleHint.toLocaleString('de-DE')} Δ</span>
              )}
              {item.loadError && (
                <span className="import-error" style={{ color: 'var(--danger)', display: 'block' }}>
                  Fehler: {item.loadError}
                </span>
              )}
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
