import { useEffect, useRef, useState } from 'react'
import { BusyLabel, Button } from '@renderer/components/ui/button'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@renderer/components/ui/dialog'
import { cn } from '@renderer/lib/cn'
import { faceUrl, type Auth, type PollApi } from '../api'
import type { Shown } from '../board'
import { BIG, Column, Host, InlinePress, Problem, Quiet } from '../frame'
import { Check, Copy } from '../icons'
import { keepCells } from '../keep'
import { countOf } from '../paint'
import type { PollGrid } from '../wire'
import { firstName, lengthWords } from '../zone'

/**
 * Sent (docs/DESIGN.md "The public meeting pages"): the answer is in, what
 * happens next, and the way back. Its one authored moment plays on arrival
 * only, never on a reload: the tick's disc settles, its mark draws, the words
 * rise behind it.
 */

/** How much the visitor gave, in words: "4 hours free across 3 days", "3 days free, 1 if needed". */
export function givenWords(grid: PollGrid, shown: Shown, cells: string): string | null {
  const free = countOf(cells, '1')
  const maybe = countOf(cells, '2')
  if (!free && !maybe) return null
  if (grid.mode === 'days') return [`${free} day${free === 1 ? '' : 's'} free`, maybe ? `${maybe} if needed` : ''].filter(Boolean).join(', ')
  const days = new Set<number>()
  for (let i = 0; i < cells.length; i++) if (cells[i] === '1' || cells[i] === '2') days.add(shown.pos[i]?.col ?? -1)
  const spread = days.size > 1 ? ` across ${days.size} days` : ''
  const week = grid.mode === 'weekly' ? ' a week' : ''
  const a = free ? `${lengthWords(free * grid.slot)} free${week}` : ''
  const b = maybe ? `${lengthWords(maybe * grid.slot)} if needed` : ''
  return `${[a, b].filter(Boolean).join(' and ')}${spread}`
}

/** How long "Copied" stands before Copy the link comes back. */
const COPIED_MS = 2_000

/** Copies the visitor's own link, saying so in place at the same width. */
export function CopyLink({ label = 'Copy the link', inline, variant = 'ghost' }: { label?: string; inline?: boolean; variant?: 'ghost' | 'secondary' }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), [])
  const copy = async () => {
    const href = location.href
    try {
      await navigator.clipboard.writeText(href)
    } catch {
      // an older browser or a page not on https: the field's own copy
      const field = document.createElement('textarea')
      field.value = href
      field.setAttribute('readonly', '')
      field.style.position = 'fixed'
      field.style.opacity = '0'
      document.body.append(field)
      field.select()
      document.execCommand('copy')
      field.remove()
    }
    setCopied(true)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), COPIED_MS)
  }
  if (inline)
    return (
      <>
        <InlinePress onClick={() => void copy()}>{copied ? 'Copied' : label}</InlinePress>
        <span role="status" className="sr-only">
          {copied ? 'Link copied' : ''}
        </span>
      </>
    )
  return (
    <Button variant={variant} className={cn(BIG, 'gap-2')} onClick={copy}>
      <span className="grid">
        <span className={cn('col-start-1 row-start-1 inline-flex items-center gap-2 transition-opacity duration-(--dur-fast) ease-(--ease-out)', copied && 'opacity-0')}>
          <Copy aria-hidden className="size-4" />
          {label}
        </span>
        <span aria-hidden={!copied} className={cn('col-start-1 row-start-1 inline-flex items-center justify-center gap-2 transition-opacity duration-(--dur-fast) ease-(--ease-out)', !copied && 'opacity-0')}>
          <Check aria-hidden className="size-4" />
          Copied
        </span>
      </span>
    </Button>
  )
}

export function Sent({
  grid,
  shown,
  cells,
  id,
  api,
  auth,
  returnKey,
  arrived,
  closed,
  onChange,
  onForgotten
}: {
  grid: PollGrid
  shown: Shown
  cells: string
  id: string
  api: PollApi
  auth: Auth
  returnKey: string | null
  arrived: boolean
  closed: boolean
  onChange: () => void
  onForgotten: () => void
}) {
  const [asking, setAsking] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const who = firstName(grid.owner.name)
  const given = givenWords(grid, shown, cells)
  const email = grid.me.email
  const mailed = !!email && grid.me.confirmed
  const next = mailed ? `When ${who} picks a time, the invitation goes to ${email}.` : returnKey ? `When ${who} picks a time, this page shows it. To come back to it, keep its link.` : `${who} picks a time and lets everyone know.`
  // where this page's link is how the visitor learns the time, keeping it is the first thing to do
  const linkFirst = !!returnKey && !mailed

  const forget = async () => {
    setRemoving(true)
    setProblem(null)
    const r = await api.forget(auth)
    setRemoving(false)
    if (!r.ok) return setProblem(r.message)
    keepCells(id, null)
    setAsking(false)
    onForgotten()
  }

  return (
    <Column>
      <Host owner={grid.owner} job={grid.job} face={faceUrl('p', id)} />
      <section data-arrived={arrived || undefined} className="mt-10 flex flex-col items-start">
        <span className="mp-tick grid size-10 place-items-center rounded-full bg-primary text-primary-foreground">
          <svg viewBox="0 0 24 24" aria-hidden className="size-5 fill-none stroke-current" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
            <path className="mp-tick-mark" d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        </span>
        <h1 data-rise="" className="mt-4 text-lg leading-[26px] font-semibold tracking-[-0.01em] text-balance text-foreground" style={{ ['--rise' as string]: 0 }}>
          {given ? 'Your times are in' : 'Your answer is in'}
        </h1>
        <p data-rise="" className="mt-1 max-w-[60ch] text-sm leading-[22px] text-pretty text-muted-foreground" style={{ ['--rise' as string]: 1 }}>
          {given ? `${given} for ${grid.title}.` : `You are not free at any of these times.`} {next}
        </p>
        <div data-rise="" className="mt-6 flex flex-wrap gap-2" style={{ ['--rise' as string]: 2 }}>
          {linkFirst ? <CopyLink variant="secondary" /> : null}
          {closed ? null : (
            <Button variant={linkFirst ? 'ghost' : 'secondary'} className={BIG} onClick={onChange}>
              Change my times
            </Button>
          )}
          {returnKey && !linkFirst ? <CopyLink /> : null}
        </div>
        {closed ? null : (
          <Quiet className="mt-4 text-[13px] leading-5" >
            <span data-rise="" style={{ ['--rise' as string]: 3 }} className="block">
              You can also <InlinePress onClick={() => setAsking(true)}>remove your answer</InlinePress>.
            </span>
          </Quiet>
        )}
      </section>
      <AlertDialog open={asking} onOpenChange={(open) => !removing && setAsking(open)}>
        <AlertDialogContent className="p-5">
          <AlertDialogHeader className="pe-0">
            <AlertDialogTitle>Remove your answer?</AlertDialogTitle>
            <AlertDialogDescription className="text-wrap">{who} will no longer see your times or anything you entered. This cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          {problem ? <Problem className="mt-3">{problem}</Problem> : null}
          <AlertDialogFooter className="mt-5">
            <AlertDialogCancel className={BIG} disabled={removing}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction variant="destructive" className={BIG} disabled={removing} onClick={forget}>
              <BusyLabel busy={removing} label="Remove" busyLabel="Removing" />
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Column>
  )
}
