import { useCallback, useEffect } from 'react'
import { AtlasCanvas } from '../atlas/AtlasScene'
import { useWorkshopStore } from '../store/workshopStore'
import { ImportPanel, ingestDroppedFiles } from '../workshop/ImportPanel'
import { LayersPanel } from '../workshop/LayersPanel'
import { ChunkPanel } from '../workshop/ChunkPanel'
import { ScalePanel } from '../workshop/ScalePanel'
import { PeelPanel } from '../workshop/PeelPanel'
import { ExportPanel } from '../workshop/ExportPanel'
import { HelpModal } from '../workshop/HelpModal'

export function WorkshopApp() {
  const imports = useWorkshopStore((s) => s.imports)
  const status = useWorkshopStore((s) => s.status)
  const dropActive = useWorkshopStore((s) => s.dropActive)
  const setDropActive = useWorkshopStore((s) => s.setDropActive)
  const setHelpOpen = useWorkshopStore((s) => s.setHelpOpen)
  const peelActive = useWorkshopStore((s) => s.peelActive)
  const hasMesh = imports.some((i) => i.object)

  const onDragOver = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (!dropActive) setDropActive(true)
    },
    [dropActive, setDropActive],
  )

  const onDragLeave = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      if (e.currentTarget === e.target) setDropActive(false)
    },
    [setDropActive],
  )

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      setDropActive(false)
      if (e.dataTransfer.files?.length) void ingestDroppedFiles(e.dataTransfer.files)
    },
    [setDropActive],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '?' || (e.key === 'h' && (e.metaKey || e.ctrlKey))) {
        e.preventDefault()
        setHelpOpen(true)
      }
      if (e.key === 'Escape') setHelpOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setHelpOpen])

  return (
    <div className="workshop-shell">
      <header className="workshop-header">
        <div className="brand">
          <span className="brand-mark">Gothic Print Worlds</span>
          <span className="brand-tag">Druckschmiede · Atlas v1</span>
        </div>
        <div className="header-actions">
          <span className="status-bar">{status}</span>
          <button type="button" className="btn" onClick={() => setHelpOpen(true)}>
            Gothic → GLTF
          </button>
        </div>
      </header>

      <div className="workshop-body">
        <main
          className="atlas-stage"
          onDragEnter={onDragOver}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
        >
          <AtlasCanvas />
          {!hasMesh && (
            <div className="atlas-empty">
              <h2>Die Mine der Kolonie — auf den Tisch</h2>
              <p>
                Kein Remake. Eine Kartografentruhe: Weltmesh hineinziehen, Chunks wählen, Props
                schälen, für den Drucker vorbereiten.
              </p>
            </div>
          )}
          {peelActive && <div className="peel-banner">Peel Mode — Props schweben über dem Stein</div>}
          {dropActive && (
            <div className="drop-overlay">
              <strong>In die Schmiede legen</strong>
            </div>
          )}
          <div className="atlas-hud">
            <span className="hud-chip">Orbit · Maus</span>
            <span className="hud-chip">Chunk: Klick / Umschalt</span>
            <span className="hud-chip">Hilfe: Gothic → GLTF</span>
          </div>
        </main>

        <aside className="toolbox" aria-label="Werkzeugkasten">
          <div className="toolbox-scroll">
            <ImportPanel />
            <LayersPanel />
            <ScalePanel />
            <ChunkPanel />
            <PeelPanel />
            <ExportPanel />
            <section className="panel">
              <h3 className="panel-title">Offline-Pfad</h3>
              <p className="help-blurb">
                Native Gothic-Formate (.ZEN / .MSH / .MRM) zuerst mit{' '}
                <strong>KrxImpExp</strong>, <strong>Phoenix zmodel</strong> oder <strong>BZen</strong>{' '}
                nach GLTF/OBJ bringen. Button oben rechts öffnet die Kurzanleitung.
              </p>
            </section>
          </div>
        </aside>
      </div>

      <HelpModal />
    </div>
  )
}
