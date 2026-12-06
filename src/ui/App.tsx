import { useEffect, useRef } from 'react'
import { DeathCauses } from './DeathCauses.tsx'
import { BotColourControl } from './BotColourControl.tsx'
import { EventLog } from './EventLog.tsx'
import { EventsPanel } from './EventsPanel.tsx'
import { FamilyPanel } from './FamilyPanel.tsx'
import { FullscreenBar } from './FullscreenBar.tsx'
import { HeatLegend } from './HeatLegend.tsx'
import { DenKey, PredatorKey } from './PredatorKey.tsx'
import { Inspector } from './Inspector.tsx'
import { PopulationChart } from './PopulationChart.tsx'
import { RunMenu } from './RunMenu.tsx'
import { SpeedControls } from './SpeedControls.tsx'
import { StatsStrip } from './StatsStrip.tsx'
import { ToolStatus, Toolbar } from './Toolbar.tsx'
import { TraitChart } from './TraitChart.tsx'
import { TraitSummary } from './TraitSummary.tsx'
import { WorldCanvas } from './WorldCanvas.tsx'
import { startAutosave } from './autosave.ts'
import { startLoop } from './loop.ts'
import { tuning } from '../content/index.ts'
import { watchShareLinks } from './shareLink.ts'
import { useEngine, useRunTuning, useWorldStore } from './store.ts'
import { closeDrawer, hideInspector } from './fullscreen.ts'
import { useFullscreen } from './useFullscreen.ts'
import { roughGroundNote } from './labels.ts'
import { toolInfo } from './tools.ts'
import './styles.css'
import './panels.css'

function Legend() {
  // Rows for the experimental rules appear only while the run has them.
  const run = useRunTuning()
  return (
    <ul className="panel legend" aria-label="Map key">
      <li>
        <span className="key key-resource" aria-hidden="true">R</span> Resource
        <span className="legend-note">ring shows what is left</span>
      </li>
      {run.poison.enabled && (
        <li>
          <span className="key key-toxic" aria-hidden="true">!</span> Toxic food
          <span className="legend-note">dashed ring and !, a bite costs health</span>
        </li>
      )}
      <li>
        <span className="key key-water" aria-hidden="true"><span>W</span></span> Water
        <span className="legend-note">droplet, bots drink, never runs dry</span>
      </li>
      <li>
        <PredatorKey /> Predator
        <span className="legend-note">
          {tuning.predator.ecology.enabled
            ? `chevron, hunts bots, cannot enter shelters; dotted ring = fed, does not bite${tuning.predator.prey.enabled ? '; leaves if bots are too few' : ''}`
            : 'chevron, hunts bots, cannot enter shelters'}
        </span>
      </li>
      {run.predator.sexes.enabled && (
        <li>
          <span className="key key-rule" aria-hidden="true">F</span> Predator sexes
          <span className="legend-note">F or M on the chevron; a cub needs a female and an adult male, unless one sex has long been gone</span>
        </li>
      )}
      {tuning.predator.ecology.enabled && (
        <li>
          <DenKey /> Den
          <span className="legend-note">
            arch, where predators live; dashed = empty, a newcomer comes after {tuning.predator.ecology.recolonizeTicks.toLocaleString('en-US')} ticks
          </span>
        </li>
      )}
      <li>
        <span className="key key-shelter" aria-hidden="true">S</span> Shelter
        <span className="legend-note">heals, rests, reproduces</span>
      </li>
      <li>
        <span className="key key-ruin" aria-hidden="true"><span>U</span></span> Ruin
        <span className="legend-note">diamond, left by a dead bot, decays</span>
      </li>
      <li>
        <span className="key key-event key-plague" aria-hidden="true">P</span> Plague
        <span className="legend-note">hatched disc, bots inside lose health</span>
      </li>
      <li>
        <span className="key key-event key-blight" aria-hidden="true">L</span> Blight
        <span className="legend-note">stippled disc, food stops regrowing and withers</span>
      </li>
      <li>
        <span className="key key-event key-meteor" aria-hidden="true">M</span> Meteor crater
        <span className="legend-note">dashed edge, hurts bots, fades</span>
      </li>
      {tuning.disease.enabled && (
        <li>
          <span className="key key-disease" aria-hidden="true" /> Illness
          <span className="legend-note">dashed ring = sick, dotted = exposed, small dot = immune</span>
        </li>
      )}
      {run.terrain.enabled && (
        <li>
          <span className="key key-rough" aria-hidden="true">G</span> Rough ground
          <span className="legend-note">tufted disc, {roughGroundNote(run.terrain)}</span>
        </li>
      )}
      {run.culture.enabled && (
        <li>
          <span className="key key-rule" aria-hidden="true">T</span> Elders teach
          <span className="legend-note">young bots near an elder learn water and shelter places; no map mark, see the Inspector</span>
        </li>
      )}
      {run.resistance.enabled && (
        <li>
          <span className="key key-rule" aria-hidden="true">×</span> Disease resistance
          <span className="legend-note">inherited, wakes at the first outbreak; no map mark, see the Inspector; colour by Resistance</span>
        </li>
      )}
      {run.speciation.enabled && (
        <li>
          <span className="key key-rule" aria-hidden="true">S</span> Speciation
          <span className="legend-note">far-apart genes will not mate; colour a bot by Species to see the groups; no map mark otherwise</span>
        </li>
      )}
      {run.territory.enabled && (
        <li>
          <span className="key key-rule" aria-hidden="true">H</span> Home ranges
          <span className="legend-note">a bot drifts back toward its birthplace; select a bot for its dashed home ring; colour by Home area</span>
        </li>
      )}
      <li>
        <span className="key key-bot" aria-hidden="true" /> Bot
        <span className="legend-note">small = child, ringed = fleeing; colour: see Bot colour</span>
      </li>
    </ul>
  )
}

/** A note over the bottom edge of the map when nobody is alive: at the very start, or after everyone died. */
function EmptyWorld() {
  const { population, births, deaths, tick } = useWorldStore()
  if (population > 0) return null
  const addBot = toolInfo('bot')
  const fresh = births === 0 && deaths === 0
  return (
    <p className="empty map-note" role="status">
      {fresh ? (
        <>
          No bots yet. Pick <strong>{addBot.label} ({addBot.key})</strong> and click the map.
        </>
      ) : (
        <>
          Everyone is gone (tick {tick}). Pick <strong>{addBot.label} ({addBot.key})</strong>, click the map, or start a new world.
        </>
      )}
    </p>
  )
}

/** The close button on top of a panel that floats over the full screen map. */
function ClosePanel({ label, onClose }: { label: string; onClose: () => void }) {
  return (
    <div className="fs-panel-head">
      <button type="button" className="secondary fs-close" aria-label={label} onClick={onClose}>
        Close <span aria-hidden="true">✕</span>
      </button>
    </div>
  )
}

export default function App() {
  useEffect(() => startLoop(), [])
  useEffect(() => watchShareLinks(), [])
  useEffect(() => startAutosave(), [])
  const engine = useEngine()
  // Full screen is one switch of classes on the workspace (fullscreen.ts, panels.css): nothing remounts, so the canvas,
  // the camera and every panel keep their state.
  const workspaceRef = useRef<HTMLDivElement>(null)
  const { state: fs, inspector } = useFullscreen(workspaceRef)
  const workspaceClass = `workspace${fs.active ? ' is-fullscreen' : ''}${fs.drawer ? ' fs-drawer' : ''}${inspector ? ' fs-inspect' : ''}`
  return (
    <main className="app" data-sim={engine}>
      <div className="layout">
        <header className="app-header">
          <h1>Garden of Eden</h1>
          <RunMenu />
        </header>
        <div className={workspaceClass} ref={workspaceRef}>
          {fs.active ? <FullscreenBar /> : null}
          <div className="area-stats">
            <StatsStrip />
          </div>
          <div className="area-speed">
            <SpeedControls />
          </div>
          <div className="area-tools">
            <Toolbar />
          </div>
          <section className="area-map" aria-label="Map">
            <WorldCanvas>
              <EmptyWorld />
            </WorldCanvas>
          </section>
          <div className="area-status">
            <ToolStatus />
          </div>
          {/* No box of its own in the normal view; in full screen it is the "More" panel over the map. */}
          <div className="area-drawer">
            {fs.active ? <ClosePanel label="Close events and layers" onClose={closeDrawer} /> : null}
            <div className="area-heat">
              <BotColourControl />
              <HeatLegend />
            </div>
            <div className="area-events">
              <EventsPanel />
            </div>
          </div>
          <div className="area-legend">
            <Legend />
          </div>
          <div className="area-chart">
            <PopulationChart />
            <TraitChart />
            <TraitSummary />
          </div>
          <div className="area-side">
            <div className="side-inspector">
              {fs.active ? <ClosePanel label="Close inspector" onClose={hideInspector} /> : null}
              <Inspector />
            </div>
            <div className="side-family">
              <FamilyPanel />
            </div>
            <div className="side-deaths">
              <DeathCauses />
            </div>
            <div className="side-log">
              <EventLog />
            </div>
          </div>
        </div>
      </div>
    </main>
  )
}
