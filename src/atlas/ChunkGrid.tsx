import { useMemo } from 'react'
import { DoubleSide } from 'three'
import { useWorkshopStore, type ChunkCell } from '../store/workshopStore'

type Props = {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
  y: number
  cellSize: number
}

export function ChunkGrid({ minX, maxX, minZ, maxZ, y, cellSize }: Props) {
  const selected = useWorkshopStore((s) => s.selectedChunks)
  const toggleChunk = useWorkshopStore((s) => s.toggleChunk)

  const { cols, rows, originX, originZ, width, depth } = useMemo(() => {
    const w = Math.max(maxX - minX, cellSize)
    const d = Math.max(maxZ - minZ, cellSize)
    const c = Math.max(1, Math.ceil(w / cellSize))
    const r = Math.max(1, Math.ceil(d / cellSize))
    return {
      cols: c,
      rows: r,
      originX: minX,
      originZ: minZ,
      width: c * cellSize,
      depth: r * cellSize,
    }
  }, [minX, maxX, minZ, maxZ, cellSize])

  const selectedSet = useMemo(
    () => new Set(selected.map((c) => `${c.ix}:${c.iz}`)),
    [selected],
  )

  const cells: ChunkCell[] = useMemo(() => {
    const list: ChunkCell[] = []
    for (let iz = 0; iz < rows; iz++) {
      for (let ix = 0; ix < cols; ix++) {
        list.push({ ix, iz })
      }
    }
    return list
  }, [cols, rows])

  // Cap interactive cells for performance on huge worlds
  const interactive = cells.length <= 400

  return (
    <group position={[0, y, 0]}>
      {/* Outer frame */}
      <mesh position={[originX + width / 2, 0.02, originZ + depth / 2]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[width, depth]} />
        <meshBasicMaterial
          color="#9bb085"
          transparent
          opacity={0.04}
          side={DoubleSide}
          depthWrite={false}
        />
      </mesh>

      {/* Grid lines via thin boxes */}
      {Array.from({ length: cols + 1 }, (_, i) => {
        const x = originX + i * cellSize
        return (
          <mesh key={`vx-${i}`} position={[x, 0.05, originZ + depth / 2]}>
            <boxGeometry args={[0.08, 0.08, depth]} />
            <meshBasicMaterial color="#8f816c" transparent opacity={0.45} />
          </mesh>
        )
      })}
      {Array.from({ length: rows + 1 }, (_, i) => {
        const z = originZ + i * cellSize
        return (
          <mesh key={`hz-${i}`} position={[originX + width / 2, 0.05, z]}>
            <boxGeometry args={[width, 0.08, 0.08]} />
            <meshBasicMaterial color="#8f816c" transparent opacity={0.45} />
          </mesh>
        )
      })}

      {interactive &&
        cells.map((cell) => {
          const key = `${cell.ix}:${cell.iz}`
          const isSel = selectedSet.has(key)
          const cx = originX + cell.ix * cellSize + cellSize / 2
          const cz = originZ + cell.iz * cellSize + cellSize / 2
          return (
            <mesh
              key={key}
              position={[cx, 0.12, cz]}
              rotation={[-Math.PI / 2, 0, 0]}
              onClick={(e) => {
                e.stopPropagation()
                toggleChunk(cell, e.shiftKey || e.metaKey || e.ctrlKey)
              }}
            >
              <planeGeometry args={[cellSize * 0.92, cellSize * 0.92]} />
              <meshBasicMaterial
                color={isSel ? '#b87a4a' : '#7a8f6a'}
                transparent
                opacity={isSel ? 0.35 : 0.02}
                side={DoubleSide}
                depthWrite={false}
              />
            </mesh>
          )
        })}
    </group>
  )
}
