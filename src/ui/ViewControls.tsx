// The camera controls (F1): zoom out, zoom in, Fit (the whole map), Follow, (F2) Next highlight and (F3) Tour, floating over the top right corner of the map,
// and the keys that do the same (+ or = in, - out, 0 fit, F follow, N next highlight, T auto-tour; ignored while typing in a field). The last
// button is full screen (S, useFullscreen.ts, which listens for that key). Fit keeps its place
// but is hidden while the whole map is in view, so the row never changes size. The camera is a page setting (store.ts).

import { useEffect } from 'react'
import { followPosition, maxZoom, viewKeyAction } from './camera.ts'
import { highlightsOf } from './highlights.ts'
import { fitCamera, nextHighlight, toggleFollow, toggleTour, useCamera, useTour, useWorldStore, zoomStep } from './store.ts'
import { isTypingTarget } from './typing.ts'
import { toggleFullscreen, useFullscreenState } from './useFullscreen.ts'

export function ViewControls() {
  const camera = useCamera()
  const touring = useTour()
  const fullscreen = useFullscreenState().active
  const { world, selection, alpha } = useWorldStore()
  const followable = followPosition(world, selection, alpha) !== null
  const zoomed = camera.zoom > 1
  const closest = camera.zoom >= maxZoom(world)
  const hasHighlight = highlightsOf(world.log, world.commands).length > 0

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (isTypingTarget(event.target)) return
      const action = viewKeyAction(event)
      if (action === null) return
      event.preventDefault()
      if (action === 'in') zoomStep(1)
      else if (action === 'out') zoomStep(-1)
      else if (action === 'fit') fitCamera()
      else if (action === 'highlight') nextHighlight()
      else if (action === 'tour') toggleTour()
      else toggleFollow()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  return (
    <div className="view-controls" role="group" aria-label="Map view">
      <button
        type="button"
        className="secondary view-button"
        aria-label="Zoom out"
        aria-keyshortcuts="-"
        title={zoomed ? 'Zoom out (-)' : 'Zoom out (-): the whole map is already in view'}
        disabled={!zoomed}
        onClick={() => zoomStep(-1)}
      >
        &minus;
      </button>
      <button
        type="button"
        className="secondary view-button"
        aria-label="Zoom in"
        aria-keyshortcuts="+"
        title={closest ? 'Zoom in (+): already at the closest zoom' : 'Zoom in (+). Ctrl and the mouse wheel zoom at the pointer; drag to pan.'}
        disabled={closest}
        onClick={() => zoomStep(1)}
      >
        +
      </button>
      <button
        type="button"
        className="secondary view-button view-fit"
        aria-label="Fit the whole map"
        aria-keyshortcuts="0"
        title="Show the whole map (0)"
        style={{ visibility: zoomed ? 'visible' : 'hidden' }}
        tabIndex={zoomed ? 0 : -1}
        onClick={fitCamera}
      >
        Fit
      </button>
      <button
        type="button"
        className="secondary view-button"
        aria-label="Follow the selected bot or predator"
        aria-keyshortcuts="F"
        aria-pressed={camera.follow}
        title={
          camera.follow ? 'Stop following (F)' : followable ? 'Follow the selected bot or predator (F)' : 'Follow (F): select a bot or predator first'
        }
        disabled={!camera.follow && !followable}
        onClick={toggleFollow}
      >
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
          <circle cx="12" cy="12" r="6.5" fill="none" stroke="currentColor" strokeWidth="2" />
          <circle cx="12" cy="12" r="2" fill="currentColor" />
          <path d="M12 1.5v4M12 18.5v4M1.5 12h4M18.5 12h4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>
      <button
        type="button"
        className="secondary view-button"
        aria-label="Next highlight"
        aria-keyshortcuts="N"
        title={
          hasHighlight
            ? 'Next highlight (N): jump to the next older predator kill, meteor, plague or disease death, predator birth or exit, or plague, meteor, blight or outbreak of yours (newest first)'
            : 'Next highlight (N): nothing yet. Deaths by predator, meteor, plague or disease, predator births and exits, and your plague, meteor, blight and outbreak count.'
        }
        disabled={!hasHighlight}
        onClick={() => nextHighlight()}
      >
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
          <path d="M12 2.5l2.6 6.4 6.9.5-5.3 4.4 1.7 6.7L12 16.7 6.1 20.5l1.7-6.7L2.5 9.4l6.9-.5z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
        </svg>
      </button>
      <button
        type="button"
        className="secondary view-button"
        aria-label="Auto-tour"
        aria-keyshortcuts="T"
        aria-pressed={touring}
        title={
          touring
            ? 'Stop the auto-tour (T)'
            : 'Auto-tour (T): the view jumps to each new highlight, at most one jump every 3 seconds, until you move the view'
        }
        onClick={toggleTour}
      >
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
          <path d="M6 3.5v17l14-8.5z" fill={touring ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
        </svg>
      </button>
      <button
        type="button"
        className="secondary view-button"
        data-fs-toggle
        aria-label="Full screen"
        aria-keyshortcuts="S"
        aria-pressed={fullscreen}
        title={fullscreen ? 'Leave full screen (S, or Esc)' : 'Full screen map (S)'}
        onClick={toggleFullscreen}
      >
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
          <path
            d={fullscreen ? 'M9 3v6H3M21 9h-6V3M15 21v-6h6M3 15h6v6' : 'M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6'}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
    </div>
  )
}
