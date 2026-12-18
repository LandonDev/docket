import { type RefObject, useLayoutEffect, useRef, useState } from 'react'
import { sameData, useKept } from '../../../lib/keptValue'
import { formOf, gridOf, holdChange, slots, type Slot } from './form'
import { section, type Item, type View } from './model'

function useSize(list: RefObject<HTMLDivElement | null>, visible: boolean) {
  const [size, set] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const el = list.current
    if (!visible || !el) return
    function measure() {
      const width = el!.offsetWidth
      const height = el!.offsetHeight
      if (width) set((old) => (old.width === width && old.height === height ? old : { width, height }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el, { box: 'border-box' })
    return () => observer.disconnect()
  }, [list, visible])
  return size
}

function place(item: Item, view: View): Slot {
  return {
    key: item.key,
    section:
      view === 'Workspaces'
        ? JSON.stringify([item.space.key, section(item)])
        : item.state === 'Finished'
          ? 'Results'
          : 'In progress'
  }
}

export function useForm(
  list: RefObject<HTMLDivElement | null>,
  visible: boolean,
  view: View,
  reset: string,
  roots: Item[],
  n: number,
  folded: boolean
) {
  const { width, height } = useSize(list, visible)
  const input = JSON.stringify([reset, view, width, height, visible])
  const next = !width || folded ? 'rows' : formOf(n, width, height, view)
  const [held, set] = useState({ input, n, form: next })
  const instant = held.input !== input || !visible || (held.form === 'rows' && next === 'rows')
  const current = instant ? { input, n, form: next } : held
  if (instant && (held.input !== input || held.n !== n)) set(current)
  const { form } = current
  const tiled = form !== 'rows' && form !== 'empty'
  const grid = gridOf(current.n, width, height, form)
  const pressed = useRef(false)
  useLayoutEffect(() => {
    if (!visible) return
    function down() {
      pressed.current = true
    }
    function up() {
      pressed.current = false
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    window.addEventListener('blur', up)
    return () => {
      up()
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
      window.removeEventListener('blur', up)
    }
  }, [visible])
  useLayoutEffect(() => {
    if (current.n === n) return
    const hold = holdChange(
      n > current.n,
      () => pressed.current,
      () => set({ input, n, form: next })
    )
    window.addEventListener('pointerup', hold.release)
    window.addEventListener('pointercancel', hold.release)
    window.addEventListener('blur', hold.release)
    return () => {
      hold.cancel()
      window.removeEventListener('pointerup', hold.release)
      window.removeEventListener('pointercancel', hold.release)
      window.removeEventListener('blur', hold.release)
    }
  }, [input, n, current.n, next])

  const [previous, remember] = useState<{ reset: string; order: Slot[] }>({ reset, order: [] })
  // Keep the old positions while the count settles. Update the facts in
  // surviving tiles immediately, without mounting any extra live panels.
  const waiting = current.n !== n
  const prior = reset === previous.reset ? previous.order : []
  const order = useKept(
    !tiled
      ? []
      : waiting
        ? prior
        : slots(
            prior,
            roots.map((i) => place(i, view))
          ),
    sameData
  )
  if (previous.order !== order || previous.reset !== reset) remember({ reset, order })
  const byKey = new Map(tiled ? roots.map((i) => [i.key, i] as const) : [])
  const tiles = order.map((slot) => byKey.get(slot.key))
  return { form, grid, tiled, tiles, input }
}
