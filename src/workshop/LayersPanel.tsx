import { useWorkshopStore } from '../store/workshopStore'

export function LayersPanel() {
  const showTerrain = useWorkshopStore((s) => s.showTerrain)
  const showProps = useWorkshopStore((s) => s.showProps)
  const showGridFloor = useWorkshopStore((s) => s.showGridFloor)
  const setShowTerrain = useWorkshopStore((s) => s.setShowTerrain)
  const setShowProps = useWorkshopStore((s) => s.setShowProps)
  const setShowGridFloor = useWorkshopStore((s) => s.setShowGridFloor)
  const requestFit = useWorkshopStore((s) => s.requestFit)

  return (
    <section className="panel">
      <h3 className="panel-title">Schichten</h3>
      <p className="panel-hint">
        Terrain und Props standardmäßig ein. ZEN: Gelände = World.mesh, Gebäude = VOB_*.
      </p>
      <div className="toggle-row">
        <span>Terrain / Gelände</span>
        <input
          className="switch"
          type="checkbox"
          checked={showTerrain}
          onChange={(e) => setShowTerrain(e.target.checked)}
          aria-label="Terrain anzeigen"
        />
      </div>
      <div className="toggle-row">
        <span>Props / Gebäude</span>
        <input
          className="switch"
          type="checkbox"
          checked={showProps}
          onChange={(e) => setShowProps(e.target.checked)}
          aria-label="Props anzeigen"
        />
      </div>
      <div className="toggle-row">
        <span>Bodenraster</span>
        <input
          className="switch"
          type="checkbox"
          checked={showGridFloor}
          onChange={(e) => setShowGridFloor(e.target.checked)}
          aria-label="Bodenraster"
        />
      </div>
      <div className="btn-row" style={{ marginTop: '0.55rem' }}>
        <button type="button" className="btn" onClick={() => requestFit()}>
          Welt einpassen
        </button>
      </div>
    </section>
  )
}
