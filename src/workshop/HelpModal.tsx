import { useWorkshopStore } from '../store/workshopStore'

export function HelpModal() {
  const open = useWorkshopStore((s) => s.helpOpen)
  const setHelpOpen = useWorkshopStore((s) => s.setHelpOpen)
  if (!open) return null

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={() => setHelpOpen(false)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setHelpOpen(false)
      }}
    >
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="help-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="help-title">Welt reinziehen — nativ oder als GLTF</h2>
        <p>
          Die Schmiede liest <code>.ZEN</code>, <code>.MSH</code>, <code>.MRM</code> und{' '}
          <code>.VDF</code> direkt (ZenKit im Docker-Container → OBJ → Atlas). Blender ist für den
          Basis-Import nicht nötig.
        </p>
        <ol>
          <li>
            Aus <code>Worlds.vdf</code> die Welt holen — Datei hier ablegen <em>oder</em> die ganze
            VDF droppen (sucht automatisch <code>WORLD.ZEN</code> / <code>NEWWORLD.ZEN</code>).
          </li>
          <li>
            <strong>Meshes.vdf</strong> aus dem Spiel-<code>Data</code>-Ordner mitgeben (Button oder
            Drop zusammen mit der Welt). Sonst bleiben ~tausende VOB-Visuals ungelöst.
          </li>
          <li>
            NAS/Docker: Spiel-<code>Data</code> nach <code>/gothic-data</code> mounten und{' '}
            <code>GOTHIC_DATA_DIR=/gothic-data</code> setzen — dann lädt der Konverter{' '}
            <code>meshes*.vdf</code> automatisch. Port bleibt <strong>7654</strong>,{' '}
            <code>network_mode: bridge</code>.
          </li>
          <li>
            GLTF/GLB, OBJ und STL gehen weiterhin ohne Konverter.
          </li>
          <li>
            Nach dem Import: <strong>Als Projekt speichern</strong> (z. B. „G1 Kolonie“) — beim
            nächsten Mal unter Projekte öffnen, ohne ZenKit erneut laufen zu lassen. Cache liegt unter{' '}
            <code>/data/projects/&lt;slug&gt;/</code> (Docker-Volume).
          </li>
        </ol>
        <p className="help-blurb">
          Smoke-Test ohne Spiel-Assets: <code>/fixtures/mesh0.mrm</code> oder{' '}
          <code>/fixtures/fixture.vdf</code> herunterladen und hier reinziehen.
        </p>
        <div className="btn-row" style={{ marginTop: '0.85rem' }}>
          <button type="button" className="btn primary" onClick={() => setHelpOpen(false)}>
            Zurück zur Werkbank
          </button>
        </div>
      </div>
    </div>
  )
}
