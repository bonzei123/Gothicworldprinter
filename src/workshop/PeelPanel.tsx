import { useWorkshopStore } from '../store/workshopStore'

export function PeelPanel() {
  const peelActive = useWorkshopStore((s) => s.peelActive)
  const setPeelActive = useWorkshopStore((s) => s.setPeelActive)
  const peelLift = useWorkshopStore((s) => s.peelLift)
  const setPeelLift = useWorkshopStore((s) => s.setPeelLift)
  const showProps = useWorkshopStore((s) => s.showProps)

  return (
    <section className="panel">
      <h3 className="panel-title">Peel Mode</h3>
      <p className="panel-hint">
        Gebäude und Props vom Gelände abheben — erst als Geste, später als echter Mesh-Split.
      </p>
      <div className="btn-row">
        <button
          type="button"
          className={`btn ember ${peelActive ? 'active' : ''}`}
          onClick={() => setPeelActive(!peelActive)}
          disabled={!showProps}
        >
          {peelActive ? 'Peel beenden' : 'Abschälen'}
        </button>
      </div>
      {peelActive && (
        <div className="field" style={{ marginTop: '0.55rem' }}>
          <label htmlFor="peel-lift">Hubhöhe</label>
          <input
            id="peel-lift"
            type="range"
            min={0}
            max={2}
            step={0.05}
            value={peelLift}
            onChange={(e) => setPeelLift(Number(e.target.value))}
          />
        </div>
      )}
    </section>
  )
}
