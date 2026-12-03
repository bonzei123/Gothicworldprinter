import { useMemo } from 'react'
import type { ImportEntry } from '../store/workshopStore'
import { useWorkshopStore } from '../store/workshopStore'

type Props = {
  entry: ImportEntry
}

export function ImportedMesh({ entry }: Props) {
  const showTerrain = useWorkshopStore((s) => s.showTerrain)
  const showProps = useWorkshopStore((s) => s.showProps)
  const peelActive = useWorkshopStore((s) => s.peelActive)
  const peelLift = useWorkshopStore((s) => s.peelLift)

  const visible =
    entry.layer === 'terrain'
      ? showTerrain
      : entry.layer === 'props'
        ? showProps
        : showTerrain || showProps

  // Peel lifts baked *_ARCH / *_VEGETATION / VOB_* (props layer) off terrain.
  // Multiplier is in Gothic world units (group sits under atlas scale).
  const liftY = useMemo(() => {
    if (!peelActive) return 0
    if (entry.layer === 'props' || entry.layer === 'unknown') {
      return peelLift * 600
    }
    return 0
  }, [peelActive, peelLift, entry.layer])

  if (!entry.object || !visible) return null

  return (
    <group position={[0, liftY, 0]}>
      <primitive object={entry.object} />
    </group>
  )
}
