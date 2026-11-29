// Full screen map: the pure side. A tiny page-only store (not saved, not sent to the worker), the rules for the S key
// and for Esc, and the calls to the Fullscreen API through small stand-in types, so all of it is testable without a DOM.
// useFullscreen.ts binds it to the real page.
//
// One layout switch: `active` puts the class `is-fullscreen` on `.workspace` (panels.css). `native` says the browser
// granted real full screen; without it (iPhone Safari, a refused request) the same class gives a fixed full-window
// layout. In native mode the browser leaves on Esc by itself, so the state follows `fullscreenchange`.
//
// Esc closes the innermost open thing first: the "More" drawer, then an armed map tool (back to Inspect, as outside
// full screen), then the floating inspector, then full screen itself.

import type { Tool } from './tools.ts'

export type FullscreenState = {
  active: boolean
  /** The browser is showing the element in real full screen. */
  native: boolean
  /** The "More" panel (world events, bot colour, heatmap) is open over the map. */
  drawer: boolean
  /** The player closed the floating inspector; picking something on the map or in a list opens it again. */
  inspectorHidden: boolean
}

export const NORMAL_VIEW: FullscreenState = { active: false, native: false, drawer: false, inspectorHidden: false }

const listeners = new Set<() => void>()
let state: FullscreenState = NORMAL_VIEW

export function getFullscreen(): FullscreenState {
  return state
}

export function subscribeFullscreen(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function write(next: FullscreenState): void {
  if (
    next.active === state.active &&
    next.native === state.native &&
    next.drawer === state.drawer &&
    next.inspectorHidden === state.inspectorHidden
  )
    return
  state = next
  for (const listener of listeners) listener()
}

export function resetFullscreen(): void {
  write(NORMAL_VIEW)
}

export function toggleDrawer(): void {
  if (state.active) write({ ...state, drawer: !state.drawer })
}

export function closeDrawer(): void {
  write({ ...state, drawer: false })
}

export function hideInspector(): void {
  write({ ...state, inspectorHidden: true })
}

export function showInspector(): void {
  write({ ...state, inspectorHidden: false })
}

/** True when the floating inspector is on screen: only in full screen, with something selected and not closed by the player. */
export function inspectorShown(current: FullscreenState, hasSelection: boolean): boolean {
  return current.active && hasSelection && !current.inspectorHidden
}

type KeyPress = { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; repeat?: boolean }

/** S (for "screen"; F is Follow) on its own toggles full screen. The caller ignores presses while typing. */
export function isFullscreenKey(event: KeyPress): boolean {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat === true) return false
  return event.key === 's' || event.key === 'S'
}

export type EscapeStep = 'drawer' | 'tool' | 'inspector' | 'exit'

/** What Esc closes now, or null outside full screen (Esc then only returns to the Inspect tool, as before). */
export function escapeStep(current: FullscreenState, tool: Tool, hasSelection: boolean): EscapeStep | null {
  if (!current.active) return null
  if (current.drawer) return 'drawer'
  if (tool !== 'inspect') return 'tool'
  if (inspectorShown(current, hasSelection)) return 'inspector'
  return 'exit'
}

export type FullscreenDoc = { readonly fullscreenElement: unknown; exitFullscreen?: () => Promise<void> }
export type FullscreenTarget = { requestFullscreen?: () => Promise<void> }

function leaveNative(doc: FullscreenDoc, element: FullscreenTarget): void {
  if (doc.fullscreenElement !== element) return
  doc.exitFullscreen?.()?.catch(() => {})
}

/**
 * Switches the layout at once, then asks for real full screen (inside the click or key press that called this). A browser
 * without the API, or one that refuses, simply stays in the fixed full-window layout.
 */
export function enterFullscreen(doc: FullscreenDoc, element: FullscreenTarget): void {
  if (state.active) return
  write({ active: true, native: false, drawer: false, inspectorHidden: false })
  let request: Promise<void> | undefined
  try {
    request = element.requestFullscreen?.()
  } catch {
    return
  }
  request?.then(
    () => {
      // Left again before the browser answered.
      if (!state.active) leaveNative(doc, element)
      else if (doc.fullscreenElement === element) write({ ...state, native: true })
    },
    () => {},
  )
}

export function leaveFullscreen(doc: FullscreenDoc, element: FullscreenTarget): void {
  if (!state.active) return
  write(NORMAL_VIEW)
  leaveNative(doc, element)
}

/** For the `fullscreenchange` event: the browser entered, or left by itself (Esc, the browser's own control). */
export function syncFullscreen(doc: FullscreenDoc, element: FullscreenTarget): void {
  if (!state.active) {
    leaveNative(doc, element)
    return
  }
  if (doc.fullscreenElement === element) write({ ...state, native: true })
  else if (state.native) write(NORMAL_VIEW)
}
