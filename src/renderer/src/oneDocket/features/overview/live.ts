import { useLayoutEffect, useState, type RefObject } from 'react'
import { sessionStore } from '../../../lib/tcserver/store'

type Claim = { id: string; peek: boolean; grant: (id: string | null) => void }

// A grid can still be leaving when the peek mounts. Release before adding,
// and share a hold if two views show the same thread during a change.
const claims = new Set<Claim>()
const held = new Set<string>()

function reconcile() {
  const all = [...claims]
  const peek = all.findLast(c => c.peek)
  // Work docks also use this set. Never release a dock's hold for it.
  const apart = sessionStore.shownApart()
  const other = [...apart].filter(id => !held.has(id))
  const shown: Claim[] = []
  const ids = new Set(other)
  for (const claim of document.hidden ? [] : peek ? [peek] : all) {
    if (ids.size >= 4 && !ids.has(claim.id)) continue
    ids.add(claim.id)
    shown.push(claim)
    if (shown.length === 4) break
  }
  const next = new Set(shown.map(c => c.id))
  for (const id of held) {
    if (next.has(id)) continue
    sessionStore.showApart(id, false)
    held.delete(id)
  }
  for (const id of next) {
    if (apart.has(id)) continue
    sessionStore.showApart(id, true)
    held.add(id)
  }
  for (const claim of all) {
    claim.grant(shown.includes(claim) ? claim.id : null)
  }
}

function useLive(id: string | null, panel?: RefObject<HTMLElement | null>) {
  const [live, grant] = useState<string | null>(null)
  useLayoutEffect(() => {
    if (!id) {
      grant(null)
      return
    }
    const claim = { id, peek: !panel, grant }
    const target = panel?.current
    let inView = !target || typeof IntersectionObserver === 'undefined'
    let done = false
    function update() {
      if (done) return
      if (inView && !document.hidden) claims.add(claim)
      else {
        claims.delete(claim)
        grant(null)
      }
      reconcile()
    }
    const observer = inView ? null : new IntersectionObserver(entries => {
      inView = entries[entries.length - 1].isIntersecting
      update()
    })
    if (target) observer?.observe(target.closest('.ov-tile') ?? target)
    document.addEventListener('visibilitychange', update)
    update()
    return () => {
      done = true
      observer?.disconnect()
      document.removeEventListener('visibilitychange', update)
      if (claims.delete(claim)) reconcile()
    }
  }, [id, panel])
  return live === id ? id : null
}

export function useLivePanel(id: string | null, panel: RefObject<HTMLElement | null>) {
  return useLive(id, panel)
}

export function useLivePeek(id: string | null) {
  return useLive(id)
}
