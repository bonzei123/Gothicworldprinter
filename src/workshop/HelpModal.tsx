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
            Alternativ einzelne <code>.ZEN</code> / <code>.MSH</code> / <code>.MRM</code> in die
            Kartografentruhe legen. Große Welten: erst Bounding-Box in der Statuszeile, dann Mesh.
          </li>
          <li>
            GLTF/GLB, OBJ und STL gehen weiterhin ohne Konverter.
          </li>
          <li>
            Optional offline: KrxImpExp, Phoenix <code>zmodel</code> oder BZen — wenn du Texturen /
            VOBs brauchst.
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
