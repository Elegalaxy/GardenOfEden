// The map camera (F1): zoom, pan and follow, for the page only. It is never saved, never sent to the worker and
// starts over (whole map in view, not following) on a new world, a load or a swapped client. Pure functions, no DOM.
//
// `zoom` 1 shows the whole map (exactly the old fitted layout); at zoom z the view shows 1/z of the map's width. The closest
// zoom grows with the map's width (`maxZoom`), so a cell of a bigger map can be seen as large as one of the standard map.
// `cx`, `cy` are the map point (in cells) at the middle of the view. The centre is limited so the map always fills
// the view: no empty edge. `follow` means the view tracks the current selection (a bot or a predator); the render
// then centres on it every frame, so the stored centre only matters once following stops.

import type { Bot, World } from '../sim/types.ts'
import { botPosition, findBot, findNode, predatorPosition } from './geometry.ts'
import type { Selection } from './tools.ts'

export type Camera = { zoom: number; cx: number; cy: number; follow: boolean }

export type CameraWorld = Pick<World, 'width' | 'height'>
export type ViewSize = { width: number; height: number }

/** The zoom steps of the standard map; `zoomSteps` adds the closer ones a wider map allows. */
export const ZOOM_STEPS: readonly number[] = [1, 1.5, 2, 3, 4]
const WIDE_ZOOM_STEPS: readonly number[] = [6, 8, 10, 12, 15]
/** The closest zoom on the standard map. */
export const MAX_ZOOM = 5
const STANDARD_WIDTH = 120

/** The closest zoom on this map: `MAX_ZOOM` up to the standard width, and in proportion to the width beyond it. */
export function maxZoom(world: CameraWorld): number {
  return MAX_ZOOM * Math.max(1, world.width / STANDARD_WIDTH)
}

/** The zoom steps of this map: the standard ones, and the closer ones up to its closest zoom. */
export function zoomSteps(world: CameraWorld): readonly number[] {
  const limit = maxZoom(world)
  return [...ZOOM_STEPS, ...WIDE_ZOOM_STEPS.filter((step) => step <= limit)]
}

/** The whole map in view, not following. The centre is a placeholder: `clampCamera` puts it at the map's middle at zoom 1. */
export const DEFAULT_CAMERA: Camera = { zoom: 1, cx: 0, cy: 0, follow: false }

/** True for a camera that shows the whole map (the old layout). */
export function isFit(camera: Camera): boolean {
  return camera.zoom <= 1
}

/** Zoom limited to 1..`maxZoom`; the centre limited so the view stays inside the map. */
export function clampCamera(camera: Camera, world: CameraWorld): Camera {
  const zoom = Math.min(maxZoom(world), Math.max(1, camera.zoom))
  const halfW = world.width / (2 * zoom)
  const halfH = world.height / (2 * zoom)
  const cx = Math.min(world.width - halfW, Math.max(halfW, camera.cx))
  const cy = Math.min(world.height - halfH, Math.max(halfH, camera.cy))
  // With the whole map in view there is nothing to follow.
  const follow = zoom > 1 && camera.follow
  if (zoom === camera.zoom && cx === camera.cx && cy === camera.cy && follow === camera.follow) return camera
  return { ...camera, zoom, cx, cy, follow }
}

/** CSS pixels per cell when the whole map just fits the view. */
export function fitScale(size: ViewSize, world: CameraWorld): number {
  return Math.max(0.0001, Math.min(size.width / world.width, size.height / world.height))
}

/** Zooms to `nextZoom` keeping the map point under pixel (px, py) (relative to the view) where it is. */
export function zoomAt(camera: Camera, world: CameraWorld, size: ViewSize, px: number, py: number, nextZoom: number): Camera {
  const fit = fitScale(size, world)
  const zoom = Math.min(maxZoom(world), Math.max(1, nextZoom))
  const oldScale = fit * camera.zoom
  const newScale = fit * zoom
  const mapX = camera.cx + (px - size.width / 2) / oldScale
  const mapY = camera.cy + (py - size.height / 2) / oldScale
  return clampCamera({ ...camera, zoom, cx: mapX - (px - size.width / 2) / newScale, cy: mapY - (py - size.height / 2) / newScale }, world)
}

/** Drags the map by a pixel offset (the map follows the pointer). Panning ends following. */
export function panBy(camera: Camera, world: CameraWorld, size: ViewSize, dxPx: number, dyPx: number): Camera {
  const scale = fitScale(size, world) * camera.zoom
  return clampCamera({ ...camera, cx: camera.cx - dxPx / scale, cy: camera.cy - dyPx / scale, follow: false }, world)
}

/** The next zoom step in a direction (+1 in, -1 out); the current zoom when there is none. A zoom between steps goes to the nearest step beyond it. */
export function stepZoom(camera: Camera, dir: 1 | -1, world: CameraWorld): number {
  const steps = zoomSteps(world)
  if (dir > 0) return steps.find((step) => step > camera.zoom + 1e-9) ?? camera.zoom
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const step = steps[i]!
    if (step < camera.zoom - 1e-9) return step
  }
  return camera.zoom
}

/**
 * Moves the view the least needed so the whole `cell` is inside it (the keyboard cursor stays in view). Returns the
 * same object when nothing moves; a move ends following.
 */
export function ensureVisible(camera: Camera, world: CameraWorld, cell: { cx: number; cy: number }): Camera {
  const halfW = world.width / (2 * camera.zoom)
  const halfH = world.height / (2 * camera.zoom)
  let { cx, cy } = camera
  if (cell.cx < cx - halfW) cx = cell.cx + halfW
  else if (cell.cx + 1 > cx + halfW) cx = cell.cx + 1 - halfW
  if (cell.cy < cy - halfH) cy = cell.cy + halfH
  else if (cell.cy + 1 > cy + halfH) cy = cell.cy + 1 - halfH
  if (cx === camera.cx && cy === camera.cy) return camera
  return clampCamera({ ...camera, cx, cy, follow: false }, world)
}

/** What the camera can follow: a bot, or a predator node. Its drawn position (blended by `alpha`), or null when the selection is neither or is gone. */
export function followPosition(
  world: { bots: readonly Pick<Bot, 'id' | 'x' | 'y' | 'px' | 'py'>[]; nodes: World['nodes'] },
  selection: Selection | null,
  alpha: number,
): { x: number; y: number } | null {
  if (selection === null) return null
  if (selection.kind === 'bot') {
    const bot = findBot(world, selection.id)
    return bot === undefined ? null : botPosition(bot, alpha)
  }
  const node = findNode(world, selection.id)
  return node === undefined || node.kind !== 'predator' ? null : predatorPosition(node, alpha)
}

/** The camera as drawn: while following, centred on the target (clamped); otherwise as stored. */
export function effectiveCamera(camera: Camera, world: CameraWorld, target: { x: number; y: number } | null): Camera {
  if (!camera.follow || target === null) return clampCamera(camera, world)
  return clampCamera({ ...camera, cx: target.x, cy: target.y }, world)
}

export type ViewKey = 'in' | 'out' | 'fit' | 'follow' | 'highlight' | 'tour'

/** The camera key a press is: + or = zoom in, - zoom out, 0 the whole map, F follow, N the next highlight, T the auto-tour (on their own; Shift only for the + itself). The caller ignores presses while typing. */
export function viewKeyAction(event: { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): ViewKey | null {
  if (event.altKey || event.ctrlKey || event.metaKey) return null
  if (event.key === '+') return 'in'
  if (event.shiftKey) return null
  switch (event.key) {
    case '=':
      return 'in'
    case '-':
      return 'out'
    case '0':
      return 'fit'
    case 'f':
    case 'F':
      return 'follow'
    case 'n':
    case 'N':
      return 'highlight'
    case 't':
    case 'T':
      return 'tour'
    default:
      return null
  }
}

export type Point = { x: number; y: number }

/**
 * Two-finger gesture (F3): the pixel distance between the two pointers sets the zoom (the ratio of the new distance to the old,
 * applied at the old midpoint, clamped to 1..`maxZoom`) and the midpoint's move pans the view. Points are relative to the view.
 * Following ends (a manual move). A zero old distance changes nothing.
 */
export function pinchZoom(
  camera: Camera,
  world: CameraWorld,
  size: ViewSize,
  prev: readonly [Point, Point],
  next: readonly [Point, Point],
): Camera {
  const prevDist = Math.hypot(prev[0].x - prev[1].x, prev[0].y - prev[1].y)
  const nextDist = Math.hypot(next[0].x - next[1].x, next[0].y - next[1].y)
  const prevMid = { x: (prev[0].x + prev[1].x) / 2, y: (prev[0].y + prev[1].y) / 2 }
  const nextMid = { x: (next[0].x + next[1].x) / 2, y: (next[0].y + next[1].y) / 2 }
  const ratio = prevDist < 1e-6 ? 1 : nextDist / prevDist
  const zoomed = zoomAt(camera, world, size, prevMid.x, prevMid.y, camera.zoom * ratio)
  const moved = panBy(zoomed, world, size, nextMid.x - prevMid.x, nextMid.y - prevMid.y)
  return moved.follow ? { ...moved, follow: false } : moved
}

/** Size of the minimap box (F3): the map's aspect inside 120 x 80 CSS pixels. */
export const MINIMAP_MAX = { width: 120, height: 80 } as const
export function minimapSize(world: CameraWorld): ViewSize {
  const s = Math.min(MINIMAP_MAX.width / world.width, MINIMAP_MAX.height / world.height)
  return { width: Math.max(1, Math.round(world.width * s)), height: Math.max(1, Math.round(world.height * s)) }
}

/** The map point (cells) under a pixel of the minimap box, limited to the map. */
export function minimapToMap(px: number, py: number, box: ViewSize, world: CameraWorld): Point {
  return {
    x: Math.min(world.width, Math.max(0, (px / box.width) * world.width)),
    y: Math.min(world.height, Math.max(0, (py / box.height) * world.height)),
  }
}

/** The part of the map the camera shows, as a rectangle in minimap pixels. */
export function viewportRect(camera: Camera, world: CameraWorld, box: ViewSize): { x: number; y: number; w: number; h: number } {
  const halfW = world.width / (2 * camera.zoom)
  const halfH = world.height / (2 * camera.zoom)
  const kx = box.width / world.width
  const ky = box.height / world.height
  return { x: (camera.cx - halfW) * kx, y: (camera.cy - halfH) * ky, w: 2 * halfW * kx, h: 2 * halfH * ky }
}
