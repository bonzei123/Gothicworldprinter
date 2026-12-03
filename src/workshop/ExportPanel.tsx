import { useState } from 'react'
import { downloadChunkExport } from '../export/exportChunks'
import { SCALE_PRESETS, getActiveScale, useWorkshopStore } from '../store/workshopStore'

export function ExportPanel() {
  const selectedChunks = useWorkshopStore((s) => s.selectedChunks)
  const peelActive = useWorkshopStore((s) => s.peelActive)
  const imports = useWorkshopStore((s) => s.imports)
  const scalePresetId = useWorkshopStore((s) => s.scalePresetId)
  const customWorldUnitsPerZoll = useWorkshopStore((s) => s.customWorldUnitsPerZoll)
  const chunkCellSize = useWorkshopStore((s) => s.chunkCellSize)
  const worldBounds = useWorkshopStore((s) => s.worldBounds)
  const showTerrain = useWorkshopStore((s) => s.showTerrain)
  const showProps = useWorkshopStore((s) => s.showProps)
  const setStatus = useWorkshopStore((s) => s.setStatus)

  const [busy, setBusy] = useState(false)
  const [lastQuality, setLastQuality] = useState<{
    watertight: boolean
    manifold: boolean
    layers: string
  } | null>(null)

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
          : 'Keine Chunk-Auswahl — bitte Rasterzellen markieren',
    },
    {
      ok: lastQuality?.watertight ?? false,
      stub: lastQuality == null,
      text:
        lastQuality == null
          ? 'Manifold / Wasserdicht — nach Export vom Backend gemeldet'
          : lastQuality.watertight
            ? 'Wasserdicht (watertight) — Backend OK'
            : 'Nicht wasserdicht — Slicer-Reparatur ggf. nötig',
    },
    {
      ok: lastQuality?.manifold ?? false,
      stub: lastQuality == null,
      text:
        lastQuality == null
          ? 'Manifold-Status — nach Export'
          : lastQuality.manifold
            ? 'Manifold / druckbar — Backend OK'
            : 'Manifold-Warnung vom Backend',
    },
    {
      ok: true,
      stub: false,
      text: 'Sockel: Terrain wird auf flache Basis extrudiert (Backend)',
    },
    {
      ok: !peelActive,
      stub: peelActive,
      text: peelActive
        ? 'Peel aktiv — nur Vorschau; Export nutzt ungepeelte Geometrie'
        : 'Peel aus — Export ohne Abhebe-Vorschau',
    },
  ]

  async function exportAs(format: 'stl' | '3mf') {
    if (!worldBounds) {
      setStatus('Druckschmiede: Weltgrenzen fehlen — Mesh einpassen / Chunk-Raster abwarten.')
      return
    }
    if (!selectedChunks.length) {
      setStatus('Druckschmiede: Bitte mindestens eine Chunk-Zelle markieren.')
      return
    }
    setBusy(true)
    setStatus(`Druckschmiede: ${format.toUpperCase()}-Export läuft…`)
    try {
      const meta = await downloadChunkExport({
        imports,
        selectedChunks,
        chunkCellSize,
        originX: worldBounds.minX,
        originZ: worldBounds.minZ,
        scale: scale.scale,
        showTerrain,
        showProps,
        format,
        baseThickness: Math.max(chunkCellSize * 0.05, 1),
      })
      setLastQuality({
        watertight: meta.watertight,
        manifold: meta.manifold,
        layers: meta.layers,
      })
      const q = [
        meta.watertight ? 'watertight' : 'offen',
        meta.manifold ? 'manifold' : 'nicht-manifold',
        `${meta.faces.toLocaleString('de-DE')} Δ`,
      ].join(', ')
      setStatus(
        `Druckschmiede: ${meta.filename} — ${q}` +
          (meta.layers ? ` · Bodies: ${meta.layers}` : '') +
          (meta.warning ? ` · ${meta.warning}` : '') +
          ` · Maßstab ${scaleLabel}`,
      )
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Export fehlgeschlagen'
      setStatus(`Druckschmiede Fehler: ${msg}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel">
      <h3 className="panel-title">Druckschmiede</h3>
      <p className="panel-hint">
        Echter Chunk-Export: Terrain-Sockel, AABB-Schnitt, STL &amp; 3MF (Core/Surface/Buildings).
      </p>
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
          disabled={!hasMesh || busy || selectedChunks.length === 0}
          onClick={() => void exportAs('stl')}
        >
          {busy ? 'Export…' : 'STL Export'}
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={!hasMesh || busy || selectedChunks.length === 0}
          onClick={() => void exportAs('3mf')}
        >
          {busy ? 'Export…' : '3MF Export'}
        </button>
      </div>
    </section>
  )
}
