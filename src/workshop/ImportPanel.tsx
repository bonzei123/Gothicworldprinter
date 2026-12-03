import { useEffect, useRef } from 'react'
import { useWorkshopStore } from '../store/workshopStore'
import { ingestFiles } from '../import/ingest'
import { fetchConverterHealth } from '../import/nativeConvert'
import type { LayerTag } from '../types'

function formatBytes(n: number) {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

export function ImportPanel() {
  const inputRef = useRef<HTMLInputElement>(null)
  const meshesRef = useRef<HTMLInputElement>(null)
  const imports = useWorkshopStore((s) => s.imports)
  const removeImport = useWorkshopStore((s) => s.removeImport)
  const setLayer = useWorkshopStore((s) => s.setLayer)
  const loadingCount = useWorkshopStore((s) => s.loadingCount)
  const companionMeshes = useWorkshopStore((s) => s.companionMeshes)
  const companionMeshesAddon = useWorkshopStore((s) => s.companionMeshesAddon)
  const companionTextures = useWorkshopStore((s) => s.companionTextures)
  const serverDataDir = useWorkshopStore((s) => s.serverDataDir)
  const setServerDataDir = useWorkshopStore((s) => s.setServerDataDir)
  const clearCompanions = useWorkshopStore((s) => s.clearCompanions)
  const setStatus = useWorkshopStore((s) => s.setStatus)

  useEffect(() => {
    let cancelled = false
    void fetchConverterHealth().then((health) => {
      if (cancelled || !health) return
      if (health.gothicDataDir) {
        setServerDataDir(health.gothicDataDir)
        const sidecars = health.sidecarVdfs?.length
          ? ` · ${health.sidecarVdfs.join(', ')}`
          : ''
        setStatus(`Konverter bereit — Data-Dir ${health.gothicDataDir}${sidecars}`)
      }
    })
    return () => {
      cancelled = true
    }
  }, [setServerDataDir, setStatus])

  const companionLabel = [
    companionMeshes?.name,
    companionMeshesAddon?.name,
    companionTextures?.name,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <section className="panel">
      <h3 className="panel-title">Kartografentruhe</h3>
      <p className="panel-hint">
        Ziehe <strong>ZEN / Worlds.vdf</strong> und dazu <strong>meshes.VDF</strong> (oder beides
        zusammen) — VOBs brauchen das Mesh-Archiv.
      </p>
      <div className="btn-row">
        <button type="button" className="btn primary" onClick={() => inputRef.current?.click()}>
          Dateien wählen
        </button>
        <button type="button" className="btn" onClick={() => meshesRef.current?.click()}>
          Meshes.vdf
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
        <input
          ref={meshesRef}
          type="file"
          hidden
          multiple
          accept=".vdf"
          onChange={(e) => {
            if (e.target.files?.length) void ingestFiles(e.target.files)
            e.target.value = ''
          }}
        />
      </div>
      {(companionLabel || serverDataDir) && (
        <p className="panel-hint companion-status" style={{ marginTop: '0.45rem' }}>
          {companionLabel ? (
            <>
              Gebunden: <strong>{companionLabel}</strong>{' '}
              <button
                type="button"
                className="btn"
                style={{ padding: '0.1rem 0.35rem', fontSize: '0.7rem' }}
                onClick={() => clearCompanions()}
              >
                Lösen
              </button>
            </>
          ) : null}
          {serverDataDir ? (
            <>
              {companionLabel ? <br /> : null}
              NAS/Docker Data: <code>{serverDataDir}</code>
            </>
          ) : (
            !companionLabel && (
              <>
                Tipp Docker/NAS: Volume auf <code>/gothic-data</code>, Env{' '}
                <code>GOTHIC_DATA_DIR</code>.
              </>
            )
          )}
        </p>
      )}
      {!companionLabel && !serverDataDir && (
        <p className="panel-hint" style={{ marginTop: '0.45rem' }}>
          Ohne Meshes.vdf bleiben tausende VOBs ungelöst. Button <em>Meshes.vdf</em> oder Data-Ordner
          mounten.
        </p>
      )}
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
