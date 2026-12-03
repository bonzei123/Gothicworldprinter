import { useCallback, useEffect, useState } from 'react'
import { serializeEntryToObj } from '../export/exportChunks'
import { openProject } from '../import/ingest'
import {
  deleteProject,
  formatBytesDe,
  listProjects,
  saveProject,
  slugifyClient,
  type ProjectSummary,
} from '../import/projectsApi'
import { useWorkshopStore } from '../store/workshopStore'

export function ProjectsPanel() {
  const imports = useWorkshopStore((s) => s.imports)
  const activeProjectSlug = useWorkshopStore((s) => s.activeProjectSlug)
  const activeProjectName = useWorkshopStore((s) => s.activeProjectName)
  const setActiveProject = useWorkshopStore((s) => s.setActiveProject)
  const setStatus = useWorkshopStore((s) => s.setStatus)
  const bumpLoading = useWorkshopStore((s) => s.bumpLoading)
  const chunkCellSize = useWorkshopStore((s) => s.chunkCellSize)
  const showTerrain = useWorkshopStore((s) => s.showTerrain)
  const showProps = useWorkshopStore((s) => s.showProps)
  const scalePresetId = useWorkshopStore((s) => s.scalePresetId)
  const customWorldUnitsPerZoll = useWorkshopStore((s) => s.customWorldUnitsPerZoll)

  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [root, setRoot] = useState('')
  const [name, setName] = useState(activeProjectName || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      const data = await listProjects()
      setProjects(data.projects)
      setRoot(data.root)
      setError(null)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Liste fehlgeschlagen'
      setError(msg)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const savable = imports.filter((i) => i.object && !i.loadError)

  const onSave = async () => {
    const projectName = name.trim()
    if (!projectName) {
      setError('Bitte einen Projektnamen angeben (z. B. G1 Kolonie).')
      return
    }
    if (!savable.length) {
      setError('Keine geladenen Meshes zum Speichern.')
      return
    }

    setBusy(true)
    bumpLoading(1)
    setError(null)
    setStatus(`Speichere Projekt „${projectName}“…`)
    try {
      const meshes = savable.map((entry, index) => {
        const objText = serializeEntryToObj(entry)
        return {
          id: `mesh-${String(index + 1).padStart(3, '0')}`,
          name: entry.name,
          layer: entry.layer,
          format: entry.format,
          sourceName: entry.name,
          vertices: null,
          faces: entry.triangleHint,
          objText,
        }
      })

      const slug = activeProjectSlug || slugifyClient(projectName)
      const saved = await saveProject({
        name: projectName,
        slug,
        sourceHint: savable.map((s) => s.name).join(', ').slice(0, 200),
        overwrite: true,
        workshop: {
          chunkCellSize,
          showTerrain,
          showProps,
          scalePresetId,
          customWorldUnitsPerZoll,
        },
        meshes,
      })
      setActiveProject(saved.slug, saved.name)
      setName(saved.name)
      setStatus(
        `Projekt „${saved.name}“ gespeichert (${saved.meshes.length} Mesh(es) unter ${root || '/data/projects'}).`,
      )
      await refresh()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Speichern fehlgeschlagen'
      setError(msg)
      setStatus(`Projekt speichern fehlgeschlagen: ${msg}`)
    } finally {
      bumpLoading(-1)
      setBusy(false)
    }
  }

  const onOpen = async (slug: string) => {
    setBusy(true)
    setError(null)
    try {
      const project = await openProject(slug)
      setName(project.name)
      await refresh()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Öffnen fehlgeschlagen'
      setError(msg)
    } finally {
      setBusy(false)
    }
  }

  const onDelete = async (slug: string, projectName: string) => {
    if (!window.confirm(`Projekt „${projectName}“ wirklich löschen? Cache wird entfernt.`)) {
      return
    }
    setBusy(true)
    setError(null)
    try {
      await deleteProject(slug)
      if (activeProjectSlug === slug) setActiveProject(null)
      setStatus(`Projekt „${projectName}“ gelöscht.`)
      await refresh()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Löschen fehlgeschlagen'
      setError(msg)
      setStatus(`Löschen fehlgeschlagen: ${msg}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel">
      <h3 className="panel-title">Projekte / Karten</h3>
      <p className="panel-hint">
        Einmal importieren (z. B. G1 / G2), als Projekt speichern — später ohne Neu-Konvertierung aus dem
        Disk-Cache öffnen.
      </p>

      <div className="field">
        <label htmlFor="project-name">Projektname</label>
        <input
          id="project-name"
          value={name}
          placeholder="z. B. G1 Kolonie"
          disabled={busy}
          onChange={(e) => setName(e.target.value)}
        />
      </div>

      <div className="btn-row">
        <button
          type="button"
          className="btn ember"
          disabled={busy || savable.length === 0}
          onClick={() => void onSave()}
          title={
            savable.length === 0
              ? 'Zuerst eine Welt konvertieren / laden'
              : 'Konvertierte Meshes unter /data/projects speichern'
          }
        >
          Als Projekt speichern
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => void refresh()}>
          Aktualisieren
        </button>
      </div>

      {activeProjectSlug && (
        <p className="panel-hint" style={{ marginTop: '0.45rem' }}>
          Aktiv: <strong>{activeProjectName || activeProjectSlug}</strong> ({activeProjectSlug})
        </p>
      )}

      {error && (
        <p className="panel-hint" style={{ color: 'var(--danger)', marginTop: '0.45rem' }} role="alert">
          {error}
        </p>
      )}

      <div className="import-list" style={{ marginTop: '0.65rem' }}>
        {projects.length === 0 && (
          <p className="panel-hint">Noch keine Projekte. Nach dem Import „Als Projekt speichern“.</p>
        )}
        {projects.map((p) => (
          <div className="import-item" key={p.slug}>
            <strong>{p.name}</strong>
            <div className="btn-row">
              <button
                type="button"
                className="btn primary"
                style={{ padding: '0.15rem 0.4rem', fontSize: '0.72rem' }}
                disabled={busy}
                onClick={() => void onOpen(p.slug)}
              >
                Öffnen
              </button>
              <button
                type="button"
                className="btn"
                style={{ padding: '0.15rem 0.4rem', fontSize: '0.72rem' }}
                disabled={busy}
                onClick={() => void onDelete(p.slug, p.name)}
              >
                Löschen
              </button>
            </div>
            <div className="import-meta">
              <span>{p.slug}</span>
              <span>{p.meshCount} Mesh(es)</span>
              {p.sizeBytes != null && <span>{formatBytesDe(p.sizeBytes)}</span>}
              {p.meshesMount?.label && <span>Mount: {p.meshesMount.label}</span>}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
