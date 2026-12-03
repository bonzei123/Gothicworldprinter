import { downloadExportStub } from '../export/stubExport'
import { SCALE_PRESETS, getActiveScale, useWorkshopStore } from '../store/workshopStore'

export function ExportPanel() {
  const selectedChunks = useWorkshopStore((s) => s.selectedChunks)
  const peelActive = useWorkshopStore((s) => s.peelActive)
  const imports = useWorkshopStore((s) => s.imports)
  const scalePresetId = useWorkshopStore((s) => s.scalePresetId)
  const customWorldUnitsPerZoll = useWorkshopStore((s) => s.customWorldUnitsPerZoll)
  const setStatus = useWorkshopStore((s) => s.setStatus)

  const hasMesh = imports.some((i) => i.object)
  const scale = getActiveScale({
    scalePresetId,
    customWorldUnitsPerZoll,
  })
  const scaleLabel =
    SCALE_PRESETS.find((p) => p.id === scalePresetId)?.label ?? scalePresetId

  const checks = [
    {
      ok: hasMesh,
      stub: false,
      text: hasMesh
        ? 'Mesh im Atlas vorhanden'
        : 'Kein Mesh — ohne Welt keine Schmiede',
    },
    {
      ok: selectedChunks.length > 0,
      stub: false,
      text:
        selectedChunks.length > 0
          ? `${selectedChunks.length} Chunk(s) für Export markiert`
          : 'Keine Chunk-Auswahl — Stub exportiert Platzhalter für ganze Szene',
    },
    {
      ok: false,
      stub: true,
      text: 'Manifold / Wasserdicht — Prüfung folgt (Warnung)',
    },
    {
      ok: false,
      stub: true,
      text: 'Mindestdicke der Mauern — noch nicht gemessen',
    },
    {
      ok: false,
      stub: true,
      text: 'Sockel / Base unter Terrain-Chunk — optional, stub',
    },
    {
      ok: !peelActive || true,
      stub: peelActive,
      text: peelActive
        ? 'Peel aktiv — Export nutzt noch ungespaltene Geometrie'
        : 'Peel aus — Export ohne Abhebe-Vorschau',
    },
  ]

  function exportAs(format: 'obj' | 'stl') {
    downloadExportStub({
      format,
      selectedChunks,
      peelActive,
      scaleLabel: `${scaleLabel} (×${scale.scale.toFixed(4)})`,
    })
    setStatus(
      `Druckschmiede: ${format.toUpperCase()}-Stub heruntergeladen — echte Clips kommen später.`,
    )
  }

  return (
    <section className="panel">
      <h3 className="panel-title">Druckschmiede</h3>
      <p className="panel-hint">Print-Ready Checkliste & Export-Stub (OBJ/STL).</p>
      <ul className="checklist">
        {checks.map((c) => (
          <li key={c.text} className={c.stub ? 'stub' : c.ok ? 'ok' : ''}>
            <span aria-hidden>{c.ok && !c.stub ? '✓' : c.stub ? '…' : '!'}</span>
            <span>{c.text}</span>
          </li>
        ))}
      </ul>
      <div className="btn-row" style={{ marginTop: '0.65rem' }}>
        <button
          type="button"
          className="btn primary"
          disabled={!hasMesh}
          onClick={() => exportAs('obj')}
        >
          OBJ Stub
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={!hasMesh}
          onClick={() => exportAs('stl')}
        >
          STL Stub
        </button>
      </div>
    </section>
  )
}
