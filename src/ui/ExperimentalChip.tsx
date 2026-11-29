// A small read-only mark on the map while the run is experimental: how many experimental world rules are on (their names in
// the tooltip and the accessible label), and a bigger map size whose balance is untested. It floats in the map's bottom right
// corner and renders nothing for a plain world, so the layout never moves. It is focusable so a keyboard user can reach the names.

import { findSize } from '../content/index.ts'
import { runChip } from './labels.ts'
import { useStoreValue } from './store.ts'

export function ExperimentalChip() {
  const features = useStoreValue((snapshot) => snapshot.features)
  const size = useStoreValue((snapshot) => snapshot.size)
  const chip = runChip(features, findSize(size))
  if (chip === null) return null
  return (
    <p className="run-chip" role="note" tabIndex={0} title={chip.detail} aria-label={chip.detail}>
      {chip.text}
    </p>
  )
}
