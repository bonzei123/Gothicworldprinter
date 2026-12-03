import { useWorkshopStore, getActiveScale } from '../store/workshopStore'

export function ChunkPanel() {
  const showChunkGrid = useWorkshopStore((s) => s.showChunkGrid)
  const setShowChunkGrid = useWorkshopStore((s) => s.setShowChunkGrid)
  const chunkCellSize = useWorkshopStore((s) => s.chunkCellSize)
  const setChunkCellSize = useWorkshopStore((s) => s.setChunkCellSize)
  const selectedChunks = useWorkshopStore((s) => s.selectedChunks)
  const clearChunks = useWorkshopStore((s) => s.clearChunks)
  const scalePresetId = useWorkshopStore((s) => s.scalePresetId)
  const customWorldUnitsPerZoll = useWorkshopStore((s) => s.customWorldUnitsPerZoll)

  const scale = getActiveScale({
    scalePresetId,
    customWorldUnitsPerZoll,
  })

  const tableCmApprox = (chunkCellSize * scale.scale * 100).toFixed(1)

  return (
    <section className="panel">
      <h3 className="panel-title">Chunk Grid</h3>
      <p className="panel-hint">
        Raster über die Welt legen. Klick = Zelle, Umschalt+Klick = Mehrfachwahl.
      </p>
      <div className="toggle-row">
        <span>Raster sichtbar</span>
        <input
          className="switch"
          type="checkbox"
          checked={showChunkGrid}
          onChange={(e) => setShowChunkGrid(e.target.checked)}
          aria-label="Chunk Grid"
        />
      </div>
      <div className="field">
        <label htmlFor="cell-size">Zellengröße (Welteinheiten)</label>
        <input
          id="cell-size"
          type="number"
          min={1}
          step={1}
          value={chunkCellSize}
          onChange={(e) => setChunkCellSize(Math.max(1, Number(e.target.value) || 1))}
        />
      </div>
      <p className="panel-hint">
        Bei aktuellem Maßstab ≈ <strong style={{ color: 'var(--parchment)' }}>{tableCmApprox} cm</strong> Tischkante
        · 1 Zoll ≈ {scale.worldUnitsPerZoll.toFixed(0)} Welteinheiten
      </p>
      <div className="btn-row">
        <span className="status-bar">{selectedChunks.length} Zelle(n) gewählt</span>
        <button type="button" className="btn" disabled={!selectedChunks.length} onClick={clearChunks}>
          Auswahl leeren
        </button>
      </div>
    </section>
  )
}
