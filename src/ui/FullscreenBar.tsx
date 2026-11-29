// The slim bar of the full screen map: the main counts, and the button that opens the "More" panel (world events, bot
// colour and heatmap) over the map. Only rendered in full screen; the normal view has the Society tiles instead.

import { toggleDrawer } from './fullscreen.ts'
import { useFullscreenState } from './useFullscreen.ts'
import { useWorldStore } from './store.ts'

const numberFormat = new Intl.NumberFormat('en-US')

export function FullscreenBar() {
  const { tick, population, births, deaths } = useWorldStore()
  const { drawer } = useFullscreenState()
  const counts: [string, number][] = [
    ['Tick', tick],
    ['Population', population],
    ['Births', births],
    ['Deaths', deaths],
  ]
  return (
    <section className="panel fs-bar" aria-label="Main counts">
      <dl className="fs-counts">
        {counts.map(([label, value]) => (
          <div className="fs-count" key={label}>
            <dt>{label}</dt>
            <dd className="figure" title={numberFormat.format(value)}>
              {numberFormat.format(value)}
            </dd>
          </div>
        ))}
      </dl>
      <button
        type="button"
        className="secondary fs-more"
        data-fs-more
        aria-expanded={drawer}
        aria-pressed={drawer}
        title="World events, bot colour and heatmap"
        onClick={toggleDrawer}
      >
        More
      </button>
    </section>
  )
}
