// A callback ref plus the element's width in whole pixels, kept up to date by a
// ResizeObserver. A callback ref, because a chart's box may not be rendered
// yet (the empty state) when the component first mounts. Width is 0 until the
// element exists.

import { useEffect, useState } from 'react'

export function useElementWidth(): [(element: HTMLDivElement | null) => void, number] {
  const [element, setElement] = useState<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    if (element === null) return
    const measure = (): void => {
      // A hidden element (a chart behind the full screen map) measures 0: keep the last width, so the page comes back as it was.
      const next = Math.floor(element.getBoundingClientRect().width)
      if (next > 0) setWidth(next)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return [setElement, width]
}
