// Full screen map: the page side (rules and state in fullscreen.ts). `useFullscreen` is called once, by App, with a ref
// to `.workspace`: it listens for the S key and `fullscreenchange`, locks the page's scroll while the map fills the
// screen, keeps the focus on something visible, and on the way back restores the scroll position and focuses the button
// that toggles the mode. Esc comes in through the Toolbar, which already owns that key (`fullscreenEscape`).

import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import type { RefObject } from 'react'
import {
  closeDrawer,
  enterFullscreen,
  escapeStep,
  getFullscreen,
  hideInspector,
  inspectorShown,
  isFullscreenKey,
  leaveFullscreen,
  resetFullscreen,
  subscribeFullscreen,
  syncFullscreen,
} from './fullscreen.ts'
import type { FullscreenState } from './fullscreen.ts'
import { useStoreValue } from './store.ts'
import type { Tool } from './tools.ts'
import { isTypingTarget } from './typing.ts'

let workspace: HTMLElement | null = null
let savedScroll = 0

/** Leaving real full screen, the browser settles the window (and may move the scroll) a moment after the page has, so say it again. */
function restoreScroll(): void {
  const apply = (): void => {
    if (!getFullscreen().active) window.scrollTo(window.scrollX, savedScroll)
  }
  apply()
  for (const delay of [0, 100, 300]) window.setTimeout(apply, delay)
}

export function useFullscreenState(): FullscreenState {
  return useSyncExternalStore(subscribeFullscreen, getFullscreen, getFullscreen)
}

export function toggleFullscreen(): void {
  if (workspace === null) return
  if (getFullscreen().active) {
    leaveFullscreen(document, workspace)
    return
  }
  // Read before the layout changes: the page collapses to nothing behind the fixed workspace.
  savedScroll = window.scrollY
  enterFullscreen(document, workspace)
}

/** Handles Esc in full screen. False when the usual meaning (back to Inspect) should apply instead. */
export function fullscreenEscape(tool: Tool, hasSelection: boolean): boolean {
  const step = escapeStep(getFullscreen(), tool, hasSelection)
  if (step === null || step === 'tool') return false
  if (step === 'drawer') closeDrawer()
  else if (step === 'inspector') hideInspector()
  else if (workspace !== null) leaveFullscreen(document, workspace)
  return true
}

const isVisible = (element: Element): boolean => element.getClientRects().length > 0

function focus(selector: string): void {
  workspace?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true })
}

export function useFullscreen(ref: RefObject<HTMLDivElement | null>): { state: FullscreenState; inspector: boolean } {
  const state = useFullscreenState()
  const hasSelection = useStoreValue((snapshot) => snapshot.selection !== null)
  const inspector = inspectorShown(state, hasSelection)
  const was = useRef({ active: false, drawer: false })

  useEffect(() => {
    const element = ref.current
    if (element === null) return
    workspace = element
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!isFullscreenKey(event) || isTypingTarget(event.target)) return
      event.preventDefault()
      toggleFullscreen()
    }
    const onChange = (): void => {
      syncFullscreen(document, element)
      if (document.fullscreenElement === null && !getFullscreen().active) restoreScroll()
    }
    window.addEventListener('keydown', onKeyDown)
    document.addEventListener('fullscreenchange', onChange)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('fullscreenchange', onChange)
      leaveFullscreen(document, element)
      resetFullscreen()
      document.documentElement.classList.remove('fs-lock')
      workspace = null
    }
  }, [ref])

  useLayoutEffect(() => {
    const before = was.current
    was.current = { active: state.active, drawer: state.drawer }
    document.documentElement.classList.toggle('fs-lock', state.active)
    if (before.active && !state.active) {
      focus('[data-fs-toggle]')
      restoreScroll()
      return
    }
    if (!state.active) return
    if (state.drawer && !before.drawer) {
      focus('.area-drawer .fs-close')
      return
    }
    // Whatever had the focus may just have been hidden (a panel closed, or the page behind): never leave it nowhere.
    const held = document.activeElement
    if (!before.active) {
      if (held === null || held === document.body || !isVisible(held)) focus('[data-fs-toggle]')
    } else if (held !== null && held !== document.body && !isVisible(held)) {
      focus(before.drawer ? '[data-fs-more]' : '.map-canvas')
    }
  }, [state.active, state.drawer, inspector])

  return { state, inspector }
}
