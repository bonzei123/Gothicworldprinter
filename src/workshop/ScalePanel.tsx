import { SCALE_PRESETS, useWorkshopStore } from '../store/workshopStore'
import type { ScalePresetId } from '../types'

export function ScalePanel() {
  const scalePresetId = useWorkshopStore((s) => s.scalePresetId)
  const setScalePresetId = useWorkshopStore((s) => s.setScalePresetId)
  const customWorldUnitsPerZoll = useWorkshopStore((s) => s.customWorldUnitsPerZoll)
  const setCustomWorldUnitsPerZoll = useWorkshopStore((s) => s.setCustomWorldUnitsPerZoll)
  const requestFit = useWorkshopStore((s) => s.requestFit)
  const setStatus = useWorkshopStore((s) => s.setStatus)

  return (
    <section className="panel">
      <h3 className="panel-title">Maßstab / Zoll</h3>
      <p className="panel-hint">
        Gothic-Einheiten sind keine Millimeter. Presets schrumpfen die Insel auf den Tisch.
      </p>
      <div className="field">
        <label htmlFor="scale-preset">Preset</label>
        <select
          id="scale-preset"
          value={scalePresetId}
          onChange={(e) => {
            const id = e.target.value as ScalePresetId
            setScalePresetId(id)
            const label = SCALE_PRESETS.find((p) => p.id === id)?.label ?? id
            setStatus(`Maßstab: ${label}`)
            requestFit()
          }}
        >
          {SCALE_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </div>
      {scalePresetId === 'custom-zoll' && (
        <div className="field">
          <label htmlFor="zoll-units">1 Zoll = X Welteinheiten</label>
          <input
            id="zoll-units"
            type="number"
            min={1}
            step={1}
            value={customWorldUnitsPerZoll}
            onChange={(e) => {
              setCustomWorldUnitsPerZoll(Math.max(1, Number(e.target.value) || 1))
              requestFit()
            }}
          />
        </div>
      )}
    </section>
  )
}
