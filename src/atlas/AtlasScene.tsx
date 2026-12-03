import { useEffect, useMemo, useRef } from 'react'
import { Canvas, useThree } from '@react-three/fiber'
import { OrbitControls, Grid, GizmoHelper, GizmoViewport } from '@react-three/drei'
import { Box3, Matrix4, Mesh, Vector3, type Group, type Object3D } from 'three'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { useWorkshopStore, getActiveScale } from '../store/workshopStore'
import { ImportedMesh } from './ImportedMesh'
import { ChunkGrid } from './ChunkGrid'

/**
 * Bounds in the mesh's own Gothic coordinates — ignore the atlas `<group scale>`.
 * After mount, `expandByObject` would bake in that parent scale; multiplying again
 * for the camera double-shrinks WORLD.ZEN and leaves an empty viewport.
 */
function expandGothicBounds(target: Box3, root: Object3D) {
  root.updateWorldMatrix(true, true)
  const parent = root.parent
  const stripParent = parent
    ? new Matrix4().copy(parent.matrixWorld).invert()
    : null

  root.traverse((child) => {
    if (!(child instanceof Mesh) || !child.geometry) return
    const geom = child.geometry
    if (!geom.boundingBox) geom.computeBoundingBox()
    const bb = geom.boundingBox
    if (!bb || bb.isEmpty()) return
    const local = bb.clone()
    if (stripParent) {
      local.applyMatrix4(new Matrix4().multiplyMatrices(stripParent, child.matrixWorld))
    } else {
      child.updateWorldMatrix(true, false)
      local.applyMatrix4(child.matrixWorld)
    }
    target.union(local)
  })
}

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
  const loadedKey = loaded.map((i) => `${i.id}:${i.triangleHint ?? 0}`).join('|')

  // Mesh local bounds (Gothic world units). Chunks/grid inside the scaled
  // group use these; the camera must use *scaled* scene units (see fit effect).
  const localBounds = useMemo(() => {
    const box = new Box3()
    let any = false
    for (const entry of loaded) {
      if (!entry.object) continue
      expandGothicBounds(box, entry.object)
      any = true
    }
    if (!any || box.isEmpty()) return null
    const size = new Vector3()
    const center = new Vector3()
    box.getSize(size)
    box.getCenter(center)
    return {
      box,
      size,
      center,
      minX: box.min.x,
      maxX: box.max.x,
      minZ: box.min.z,
      maxZ: box.max.z,
      minY: box.min.y,
    }
    // loadedKey captures object identity; fitToken re-measures after mount/layout.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadedKey, fitToken, scalePresetId, customWorldUnitsPerZoll])

  useEffect(() => {
    if (!localBounds) {
      setWorldBounds(null)
      return
    }
    setWorldBounds({
      minX: localBounds.minX,
      maxX: localBounds.maxX,
      minZ: localBounds.minZ,
      maxZ: localBounds.maxZ,
    })
  }, [localBounds, setWorldBounds])

  useEffect(() => {
    if (!localBounds || !controls) return
    // Meshes live under <group scale={scale}>; camera is a sibling in scene space.
    // Fitting to unscaled WORLD.ZEN centers (~10⁴–10⁵) leaves the scaled mesh
    // near the origin — empty viewport after a successful import.
    const center = localBounds.center.clone().multiplyScalar(scale)
    const size = localBounds.size.clone().multiplyScalar(scale)
    const maxDim = Math.max(size.x, size.y, size.z, 0.1)
    // FOV-based distance so small MRMs are not framed from inside the mesh.
    const fov = 'fov' in camera ? Number(camera.fov) : 45
    const fitDist = maxDim / (2 * Math.tan((Math.PI * fov) / 360))
    // Extra pad: atlas canvas is wide, not square — FOV alone clips cube corners.
    const radius = Math.max(fitDist * 1.9, maxDim * 1.55, 3)
    const offset = new Vector3(1, 0.72, 1).normalize().multiplyScalar(radius)
    camera.position.copy(center).add(offset)
    camera.near = Math.max(0.01, radius / 500)
    camera.far = Math.max(2000, radius * 40)
    camera.updateProjectionMatrix()
    controls.target.copy(center)
    controls.update()
    const tris = loaded.reduce((n, i) => n + (i.triangleHint ?? 0), 0)
    setStatus(
      tris > 500_000
        ? `Welt eingepasst — ${tris.toLocaleString('de-DE')} Dreiecke. Große Mesh: Geduld beim Orbit.`
        : `Welt eingepasst — ${loaded.length} Mesh(es), ${tris.toLocaleString('de-DE')} Dreiecke.`,
    )
    // Use loadedKey (not `loaded`) so status/export messages are not wiped every render.
  }, [fitToken, localBounds, controls, camera, loadedKey, setStatus, scale])

  const gridY = localBounds ? localBounds.minY - 0.05 : 0
  const chunkY = localBounds ? localBounds.minY + 0.15 : 0.1
  const sceneMaxDim = localBounds
    ? Math.max(
        localBounds.size.x * scale,
        localBounds.size.y * scale,
        localBounds.size.z * scale,
        0.1,
      )
    : 40
  const sceneRadius = Math.max(sceneMaxDim * 1.35, 2)
  const fogNear = Math.max(8, sceneRadius * 0.45)
  const fogFar = Math.max(fogNear + 40, sceneRadius * 5)
  const gridFade = Math.max(80, sceneRadius * 2.5)

  return (
    <>
      <color attach="background" args={['#141615']} />
      <fog attach="fog" args={['#141615', fogNear, fogFar]} />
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

        {showChunkGrid && localBounds && (
          <ChunkGrid
            minX={localBounds.minX}
            maxX={localBounds.maxX}
            minZ={localBounds.minZ}
            maxZ={localBounds.maxZ}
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
          fadeDistance={gridFade}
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
