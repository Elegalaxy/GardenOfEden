import { beforeEach, describe, expect, it } from 'vitest'

import { viewKeyAction } from './camera.ts'
import { globalEventForKey } from './eventInfo.ts'
import {
  NORMAL_VIEW,
  closeDrawer,
  enterFullscreen,
  escapeStep,
  getFullscreen,
  hideInspector,
  inspectorShown,
  isFullscreenKey,
  leaveFullscreen,
  resetFullscreen,
  showInspector,
  subscribeFullscreen,
  syncFullscreen,
  toggleDrawer,
} from './fullscreen.ts'
import type { FullscreenDoc, FullscreenTarget } from './fullscreen.ts'
import { select, setTool } from './store.ts'
import { toolForKey } from './tools.ts'

// Full screen map: the S key, what Esc closes first, and following the Fullscreen API (granted, refused, missing).

/** A stand-in page: `grant` says whether a request succeeds. */
function fakePage(grant = true) {
  let current: unknown = null
  const calls = { requests: 0, exits: 0 }
  const element: FullscreenTarget = {
    requestFullscreen: () => {
      calls.requests += 1
      if (!grant) return Promise.reject(new Error('refused'))
      current = element
      return Promise.resolve()
    },
  }
  const doc: FullscreenDoc = {
    get fullscreenElement() {
      return current
    },
    exitFullscreen: () => {
      calls.exits += 1
      current = null
      return Promise.resolve()
    },
  }
  return { doc, element, calls, browserLeaves: () => void (current = null) }
}

const answered = () => new Promise((resolve) => setTimeout(resolve, 0))

const press = (key: string, extra: Partial<Parameters<typeof isFullscreenKey>[0]> = {}) => ({
  key,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...extra,
})

beforeEach(() => {
  resetFullscreen()
  setTool('inspect')
  select(null)
})

describe('the full screen key', () => {
  it('is S on its own, in either case', () => {
    expect(isFullscreenKey(press('s'))).toBe(true)
    expect(isFullscreenKey(press('S'))).toBe(true)
  })

  it('ignores modifiers, key repeat and other keys', () => {
    for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey', 'repeat'] as const) {
      expect(isFullscreenKey(press('s', { [modifier]: true }))).toBe(false)
    }
    for (const key of ['f', 'F', 'Escape', 'x', '1']) expect(isFullscreenKey(press(key))).toBe(false)
  })

  it('is free: no tool, camera or world event uses it', () => {
    for (const key of ['s', 'S']) {
      expect(toolForKey(key)).toBeNull()
      expect(viewKeyAction(press(key))).toBeNull()
      expect(globalEventForKey(key)).toBeNull()
    }
  })
})

describe('what Esc closes', () => {
  const full = { ...NORMAL_VIEW, active: true }

  it('does nothing of its own outside full screen', () => {
    expect(escapeStep(NORMAL_VIEW, 'predator', true)).toBeNull()
  })

  it('goes innermost first: the More panel, the armed tool, the inspector, then full screen', () => {
    expect(escapeStep({ ...full, drawer: true }, 'plague', true)).toBe('drawer')
    expect(escapeStep(full, 'plague', true)).toBe('tool')
    expect(escapeStep(full, 'inspect', true)).toBe('inspector')
    expect(escapeStep({ ...full, inspectorHidden: true }, 'inspect', true)).toBe('exit')
    expect(escapeStep(full, 'inspect', false)).toBe('exit')
  })

  it('shows the inspector only in full screen, with a selection that was not closed', () => {
    expect(inspectorShown(full, true)).toBe(true)
    expect(inspectorShown(full, false)).toBe(false)
    expect(inspectorShown(NORMAL_VIEW, true)).toBe(false)
    expect(inspectorShown({ ...full, inspectorHidden: true }, true)).toBe(false)
  })
})

describe('entering and leaving', () => {
  it('switches the layout at once and becomes native when the browser grants it', async () => {
    const page = fakePage()
    enterFullscreen(page.doc, page.element)
    expect(getFullscreen()).toMatchObject({ active: true, native: false })
    await answered()
    expect(getFullscreen()).toMatchObject({ active: true, native: true })
    leaveFullscreen(page.doc, page.element)
    expect(getFullscreen()).toEqual(NORMAL_VIEW)
    expect(page.calls).toEqual({ requests: 1, exits: 1 })
  })

  it('stays in the full window layout when the request is refused', async () => {
    const page = fakePage(false)
    enterFullscreen(page.doc, page.element)
    await answered()
    expect(getFullscreen()).toMatchObject({ active: true, native: false })
    // A change event that says "nothing is full screen" does not end the fallback.
    syncFullscreen(page.doc, page.element)
    expect(getFullscreen().active).toBe(true)
    leaveFullscreen(page.doc, page.element)
    expect(getFullscreen().active).toBe(false)
    expect(page.calls.exits).toBe(0)
  })

  it('works without the API, and when the call throws', () => {
    const doc: FullscreenDoc = { fullscreenElement: undefined }
    for (const element of [{}, { requestFullscreen: () => { throw new TypeError('no') } }] as FullscreenTarget[]) {
      enterFullscreen(doc, element)
      expect(getFullscreen()).toMatchObject({ active: true, native: false })
      leaveFullscreen(doc, element)
      expect(getFullscreen().active).toBe(false)
    }
  })

  it('follows the browser leaving by itself', async () => {
    const page = fakePage()
    enterFullscreen(page.doc, page.element)
    await answered()
    page.browserLeaves()
    syncFullscreen(page.doc, page.element)
    expect(getFullscreen()).toEqual(NORMAL_VIEW)
    expect(page.calls.exits).toBe(0)
  })

  it('leaves real full screen if the player left before the browser answered', async () => {
    const page = fakePage()
    // The browser grants a moment later.
    let grant = () => {}
    let current: unknown = null
    const element: FullscreenTarget = { requestFullscreen: () => new Promise((resolve) => (grant = () => { current = element; resolve() })) }
    const doc: FullscreenDoc = { get fullscreenElement() { return current }, exitFullscreen: page.doc.exitFullscreen }
    enterFullscreen(doc, element)
    leaveFullscreen(doc, element)
    grant()
    await answered()
    expect(page.calls.exits).toBe(1)
    expect(getFullscreen().active).toBe(false)
  })

  it('opens the More panel only in full screen and tells listeners only about real changes', () => {
    let changes = 0
    const stop = subscribeFullscreen(() => (changes += 1))
    toggleDrawer()
    closeDrawer()
    showInspector()
    expect(changes).toBe(0)
    enterFullscreen({ fullscreenElement: null }, {})
    toggleDrawer()
    expect(getFullscreen().drawer).toBe(true)
    toggleDrawer()
    expect(getFullscreen().drawer).toBe(false)
    expect(changes).toBe(3)
    stop()
  })
})

describe('the store and the floating panels', () => {
  beforeEach(() => enterFullscreen({ fullscreenElement: null }, {}))

  it('reopens a closed inspector when something is picked, even the same thing again', () => {
    select({ kind: 'node', id: 1 })
    hideInspector()
    expect(getFullscreen().inspectorHidden).toBe(true)
    select({ kind: 'node', id: 1 })
    expect(getFullscreen().inspectorHidden).toBe(false)
  })

  it('closes the More panel when a world event is armed, but not for a plain tool', () => {
    toggleDrawer()
    setTool('water')
    expect(getFullscreen().drawer).toBe(true)
    setTool('meteor')
    expect(getFullscreen().drawer).toBe(false)
  })
})
