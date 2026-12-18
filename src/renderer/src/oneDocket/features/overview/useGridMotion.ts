import { useLayoutEffect, useRef, type RefObject } from 'react'
import { DUR, EASE_EXIT, EASE_OUT_CSS, SPRING_LAYOUT_CSS } from '../../../lib/ease'
import { useReducedMotion } from '../../../lib/motion'

type Place = { cell: HTMLElement; tail: HTMLElement | null; left: number; top: number; width: number; height: number }
const exit = 'cubic-bezier(' + EASE_EXIT.join(',') + ')'

// Save positions in list coordinates. A manual scroll between two updates
// must not become part of the distance the tiles travel.
function positions(list: HTMLElement) {
  const places = new Map<string, Place>()
  for (const cell of list.querySelectorAll<HTMLElement>('.ov-cell')) {
    const key = cell.querySelector<HTMLElement>('.ov-hit')?.dataset.overviewKey
    if (key)
      places.set(key, {
        cell,
        tail: cell.querySelector('.ov-tail'),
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
      const fade = ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: DUR.fast * 1000, easing: exit })
      fade.onfinish = () => ghost.remove()
      animations.push(fade)
    }
    for (const [key, from] of old.places) {
      const to = places.get(key)
      if (!to) {
        leave(from.cell, root, {
          left: from.left + 'px',
          top: from.top + 'px',
          width: from.width + 'px',
          height: from.height + 'px'
        })
        continue
      }
      if (from.tail && !to.tail) leave(from.tail, to.cell, { inset: '0', overflow: 'hidden' })
      if (!from.tail && to.tail) enter(to.tail, true)
      if (from.left === to.left && from.top === to.top && from.width === to.width && from.height === to.height) continue
      if (reduced || !to.width || !to.height) enter(to.cell, true)
      else {
        const transform = `translate(${from.left - to.left}px,${from.top - to.top}px) scale(${from.width / to.width},${from.height / to.height})`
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
