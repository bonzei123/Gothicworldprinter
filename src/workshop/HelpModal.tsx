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
        <h2 id="help-title">Welt rausziehen → hier reinziehen</h2>
        <p>
          Gothic Print Worlds liest in v1 noch keine nativen <code>.ZEN</code>/<code>.MSH</code>-
          Dateien. Zuerst die Welt offline nach GLTF oder OBJ bringen — dann in die Schmiede.
        </p>
        <ol>
          <li>
            Bei Bedarf aus der VDF extrahieren (z.&nbsp;B. Phoenix <code>zvdfs</code>).
          </li>
          <li>
            <strong>KrxImpExp</strong> (Blender): <code>.ZEN</code>/<code>.MSH</code>/
            <code>.MRM</code> importieren, als GLTF oder OBJ exportieren.
          </li>
          <li>
            <strong>Phoenix Studio <code>zmodel</code></strong>: Weltmeshes headless nach
            Wavefront OBJ wandeln.
          </li>
          <li>
            <strong>BZen</strong>: <code>.ZEN</code> → Blender-Projekt (mit lokalem Gothic), dann
            GLTF.
          </li>
          <li>Ergebnis hier ablegen — Atlas öffnet sich.</li>
        </ol>
        <p className="help-blurb">
          Hinweise: Gothic Modding Community / Sefaris-Docs zu KrxImpExp, GothicKit Phoenix Studio,
          BZen auf GitHub. Spacer bleibt Herkunft — nicht die Export-Pipeline.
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
