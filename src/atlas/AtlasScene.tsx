import { useEffect, useMemo, useRef } from 'react'
import { Canvas, useThree } from '@react-three/fiber'
import { OrbitControls, Grid, GizmoHelper, GizmoViewport } from '@react-three/drei'
import { Box3, Vector3, type Group } from 'three'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { useWorkshopStore, getActiveScale } from '../store/workshopStore'
import { ImportedMesh } from './ImportedMesh'
import { ChunkGrid } from './ChunkGrid'

function SceneContent() {
  const imports = useWorkshopStore((s) => s.imports)
  const showGridFloor = useWorkshopStore((s) => s.showGridFloor)
  const showChunkGrid = useWorkshopStore((s) => s.showChunkGrid)
  const chunkCellSize = useWorkshopStore((s) => s.chunkCellSize)
  const fitToken = useWorkshopStore((s) => s.fitToken)
  const scalePresetId = useWorkshopStore((s) => s.scalePresetId)
  const customWorldUnitsPerZoll = useWorkshopStore((s) => s.customWorldUnitsPerZoll)
  const setWorldBounds = useWorkshopStore((s) => s.setWorldBounds)
  const setStatus = useWorkshopStore((s) => s.setStatus)

  const scale = getActiveScale({
    scalePresetId,
    customWorldUnitsPerZoll,
  }).scale

  const rootRef = useRef<Group>(null)
  const controls = useThree((s) => s.controls) as OrbitControlsImpl | null
  const camera = useThree((s) => s.camera)

  const loaded = imports.filter((i) => i.object)

  const bounds = useMemo(() => {
    const box = new Box3()
    let any = false
    for (const entry of loaded) {
      if (!entry.object) continue
      box.expandByObject(entry.object)
      any = true
    }
    if (!any || box.isEmpty()) return null
    const size = new Vector3()
    const center = new Vector3()
    box.getSize(size)
    box.getCenter(center)
    return { box, size, center, minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z, minY: box.min.y }
  }, [loaded, fitToken, scalePresetId, customWorldUnitsPerZoll])

  useEffect(() => {
    if (!bounds) {
      setWorldBounds(null)
      return
    }
    setWorldBounds({
      minX: bounds.minX,
      maxX: bounds.maxX,
      minZ: bounds.minZ,
      maxZ: bounds.maxZ,
    })
  }, [bounds, setWorldBounds])

  useEffect(() => {
    if (!bounds || !controls) return
    const { center, size } = bounds
    const radius = Math.max(size.x, size.y, size.z, 1) * 0.75
    const offset = new Vector3(radius * 0.9, radius * 0.65, radius * 0.9)
    camera.position.copy(center).add(offset)
    camera.near = Math.max(0.01, radius / 500)
    camera.far = Math.max(2000, radius * 40)
    camera.updateProjectionMatrix()
    controls.target.copy(center)
    controls.update()
    const tris = loaded.reduce((n, i) => n + (i.triangleHint ?? 0), 0)
    setStatus(
      tris > 500_000
        ? `Atlas geladen — ${tris.toLocaleString('de-DE')} Dreiecke. Große Mesh: Geduld beim Orbit.`
        : `Atlas ausgerichtet — ${loaded.length} Mesh(es), ${tris.toLocaleString('de-DE')} Dreiecke.`,
    )
  }, [fitToken, bounds, controls, camera, loaded, setStatus])

  const gridY = bounds ? bounds.minY - 0.05 : 0
  const chunkY = bounds ? bounds.minY + 0.15 : 0.1

  return (
    <>
      <color attach="background" args={['#141615']} />
      <fog attach="fog" args={['#141615', 80, 420]} />
      <ambientLight intensity={0.35} />
      <directionalLight
        castShadow
        position={[40, 70, 25]}
        intensity={1.15}
        color="#f0e6d2"
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
      />
      <directionalLight position={[-30, 20, -40]} intensity={0.25} color="#8a9a7b" />

      <group ref={rootRef} scale={scale}>
        {imports.map((entry) => (
          <ImportedMesh key={entry.id} entry={entry} />
        ))}

        {showChunkGrid && bounds && (
          <ChunkGrid
            minX={bounds.minX}
            maxX={bounds.maxX}
            minZ={bounds.minZ}
            maxZ={bounds.maxZ}
            y={chunkY}
            cellSize={chunkCellSize}
          />
        )}
      </group>

      {showGridFloor && (
        <Grid
          position={[0, gridY * scale, 0]}
          args={[200, 200]}
          cellSize={1}
          sectionSize={5}
          cellColor="#2e3330"
          sectionColor="#4a5248"
          fadeDistance={120}
          infiniteGrid
        />
      )}

      <OrbitControls
        makeDefault
        enableDamping
        dampingFactor={0.08}
        maxPolarAngle={Math.PI * 0.495}
      />
      <GizmoHelper alignment="bottom-right" margin={[64, 64]}>
        <GizmoViewport axisColors={['#a85a4a', '#6a9a72', '#7a8f6a']} labelColor="#b8a990" />
      </GizmoHelper>
    </>
  )
}

export function AtlasCanvas() {
  return (
    <Canvas
      className="atlas-canvas"
      shadows
      dpr={[1, 1.75]}
      camera={{ position: [30, 22, 30], fov: 45, near: 0.1, far: 5000 }}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
    >
      <SceneContent />
    </Canvas>
  )
}
