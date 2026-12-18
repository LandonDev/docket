import type { View } from './model'

export type Form = 'empty' | 'panels' | 'lead' | 'briefs' | 'rows'
export type Grid = { cols: number; rows: number; rowHeight: number; spanLast: boolean }
export type Slot = { key: string; section: string }

export function formOf(n: number, width: number, height: number, view: View): Form {
  if (!n) return 'empty'
  if (view === 'Inspector' || view === 'Timeline' || n >= 9) return 'rows'
  if (n <= 2 || (n <= 4 && width >= 680)) return 'panels'
  return n >= 5 && width >= 1360 && height >= 640 ? 'lead' : 'briefs'
}

export function gridOf(n: number, width: number, height: number, form: Form): Grid {
  const capacity = Math.max(1, Math.min(4, Math.floor(width / 340)))
  const rows = Math.max(1, Math.ceil(n / capacity))
  const cols = form === 'panels' ? Math.max(1, Math.ceil(n / rows)) : capacity
  return { cols, rows, rowHeight: Math.max(300, height / rows), spanLast: form === 'panels' && rows > 1 && cols > 1 && n % cols === 1 }
}

// Preserve the established section order when Activity moves whole workspaces.
// Within a section, only a thread that changed sections loses its place.
export function slots(prev: readonly Slot[], next: readonly Slot[]): Slot[] {
  const groups = new Map<string, Map<string, Slot>>()
  for (const slot of next) {
    if (!groups.has(slot.section)) groups.set(slot.section, new Map())
    groups.get(slot.section)!.set(slot.key, slot)
  }
  const kept = new Map<string, Slot[]>()
  for (const { key, section } of prev) {
    const group = groups.get(section)
    if (!group) continue
    if (!kept.has(section)) kept.set(section, [])
    const found = group.get(key)
    if (found) {
      kept.get(section)!.push(found)
      group.delete(key)
    }
  }
  const order = [...kept.keys()]
  const current = [...groups.keys()]
  // Insert new sections beside their next neighbour in the requested order.
  for (let i = current.length - 1; i >= 0; i--) {
    if (!kept.has(current[i]))
      order.splice(i + 1 === current.length ? order.length : order.indexOf(current[i + 1]), 0, current[i])
  }
  return order.flatMap((id) => [...(kept.get(id) ?? []), ...groups.get(id)!.values()])
}

export const HOLD_MS = 1500

// A pointer press can defer expansion. Never leave extra transcripts mounted
// while waiting for a release when the next layout is denser.
export function holdChange(denser: boolean, pressed: () => boolean, apply: () => void) {
  let ready = false
  const timer = setTimeout(() => {
    if (denser || !pressed()) apply()
    else ready = true
  }, HOLD_MS)
  return {
    release() {
      if (ready) apply()
      ready = false
    },
    cancel() {
      clearTimeout(timer)
      ready = false
    }
  }
}

export function gridTarget(index: number, count: number, cols: number, key: string) {
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  if (key === 'ArrowLeft') return index % cols ? index - 1 : index
  if (key === 'ArrowRight') return (index + 1) % cols && index + 1 < count ? index + 1 : index
  if (key === 'ArrowUp') return index >= cols ? index - cols : index
  if (key === 'ArrowDown' && (Math.floor(index / cols) + 1) * cols < count) return Math.min(index + cols, count - 1)
  return index
}
