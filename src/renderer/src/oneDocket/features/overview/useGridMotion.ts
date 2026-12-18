import { useLayoutEffect, useRef, type RefObject } from 'react'
import { DUR, EASE_OUT_CSS, SPRING_LAYOUT_CSS } from '../../../lib/ease'
import { useReducedMotion } from '../../../lib/motion'

type Box = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>
type Place = Box & { cell: HTMLElement; tail?: Box & { element: HTMLElement } }

function bounds(box: Box) {
  return { left: box.left + 'px', top: box.top + 'px', width: box.width + 'px', height: box.height + 'px' }
}

// Save the transcript's position while it still has its panel and header.
function transcript(cell: HTMLElement) {
  const element = cell.querySelector<HTMLElement>('.ov-tail')
  if (!element) return
  const origin = cell.getBoundingClientRect()
  const { left, top, width, height } = element.getBoundingClientRect()
  return { element, left: left - origin.left - cell.clientLeft, top: top - origin.top - cell.clientTop, width, height }
}


// Save positions in list coordinates. A manual scroll between two updates
// must not become part of the distance the tiles travel.
function positions(list: HTMLElement) {
  const places = new Map<string, Place>()
  for (const cell of list.querySelectorAll<HTMLElement>('.ov-cell')) {
    const key = cell.querySelector<HTMLElement>('.ov-hit')?.dataset.overviewKey
    if (key)
      places.set(key, {
        cell,
        tail: transcript(cell),
        left: cell.offsetLeft,
        top: cell.offsetTop,
        width: cell.offsetWidth,
        height: cell.offsetHeight
      })
  }
  return places
}

export function useGridMotion(list: RefObject<HTMLElement | null>, visible: boolean, input: string, signature: string) {
  const reduced = useReducedMotion()
  const last = useRef<{ input: string; places: Map<string, Place> } | null>(null)
  useLayoutEffect(() => {
    const root = list.current
    if (!root || !visible) {
      last.current = null
      return
    }
    const old = last.current
    const places = positions(root)
    last.current = { input, places }
    if (old?.input !== input || !root.animate) return
    const animations: Animation[] = []
    const ghosts: HTMLElement[] = []
    function enter(el: HTMLElement, fade = reduced) {
      animations.push(
        el.animate(
          fade
            ? [{ opacity: 0 }, { opacity: 1 }]
            : [
                { opacity: 0, transform: 'translateY(8px)' },
                { opacity: 1, transform: 'none' }
              ],
          { duration: (fade ? DUR.fast : DUR.base) * 1000, easing: EASE_OUT_CSS }
        )
      )
    }
    function leave(el: HTMLElement, parent: HTMLElement, styles: Partial<CSSStyleDeclaration>) {
      // The old subtree has already unmounted. The inert copy holds no
      // session, listener, tab stop or duplicate result key.
      const ghost = el.cloneNode(true) as HTMLElement
      ghost.inert = true
      ghost.setAttribute('aria-hidden', 'true')
      for (const node of ghost.querySelectorAll('[id],[data-overview-key],[data-child-key]')) {
        node.removeAttribute('id')
        node.removeAttribute('data-overview-key')
        node.removeAttribute('data-child-key')
      }
      Object.assign(ghost.style, { position: 'absolute', pointerEvents: 'none' }, styles)
      parent.append(ghost)
      ghosts.push(ghost)
      const exit = getComputedStyle(parent).getPropertyValue('--ease-exit').trim() || EASE_OUT_CSS
      const fade = ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: DUR.fast * 1000, easing: exit })
      fade.onfinish = () => ghost.remove()
      animations.push(fade)
    }
    for (const [key, from] of old.places) {
      const to = places.get(key)
      if (!to) {
        leave(from.cell, root, bounds(from))
        continue
      }
      if (from.tail && !to.tail) leave(from.tail.element, to.cell, { ...bounds(from.tail), margin: '0' })
      if (!from.tail && to.tail) enter(to.tail.element, true)
      if (from.left === to.left && from.top === to.top && from.width === to.width && from.height === to.height) continue
      if (reduced || !to.width || !to.height) enter(to.cell, true)
      else {
        const transform = `translate(${from.left - to.left}px,${from.top - to.top}px)`
        animations.push(
          to.cell.animate([{ transform }, { transform: 'none' }], {
            duration: SPRING_LAYOUT_CSS.ms,
            easing: SPRING_LAYOUT_CSS.easing
          })
        )
      }
    }
    for (const [key, to] of places) if (!old.places.has(key)) enter(to.cell)
    return () => {
      animations.forEach((animation) => animation.cancel())
      ghosts.forEach((ghost) => ghost.remove())
    }
  }, [list, visible, input, signature, reduced])
}
