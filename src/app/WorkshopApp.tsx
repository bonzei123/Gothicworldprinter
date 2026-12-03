import { useCallback, useEffect } from 'react'
import { AtlasCanvas } from '../atlas/AtlasScene'
import { useWorkshopStore } from '../store/workshopStore'
import { ingestFiles as ingestDroppedFiles } from '../import/ingest'
import { ImportPanel } from '../workshop/ImportPanel'
import { ProjectsPanel } from '../workshop/ProjectsPanel'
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
            Native Import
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
            <span className="hud-chip">Hilfe: Native Import</span>
          </div>
        </main>

        <aside className="toolbox" aria-label="Werkzeugkasten">
          <div className="toolbox-scroll">
            <ImportPanel />
            <ProjectsPanel />
            <LayersPanel />
            <ScalePanel />
            <ChunkPanel />
            <PeelPanel />
            <ExportPanel />
            <section className="panel">
              <h3 className="panel-title">Nativer Gothic-Import</h3>
              <p className="help-blurb">
                <code>.ZEN</code> / <code>.MSH</code> / <code>.MRM</code> / <code>.VDF</code> werden
                im Container per ZenKit nach OBJ gewandelt. Für VOB-Props zusätzlich{' '}
                <code>meshes.VDF</code> anbinden (oder <code>GOTHIC_DATA_DIR</code> im Docker). Button{' '}
                <strong>Native Import</strong> zeigt den Kurzleitfaden.
              </p>
            </section>
          </div>
        </aside>
      </div>

      <HelpModal />
    </div>
  )
}
