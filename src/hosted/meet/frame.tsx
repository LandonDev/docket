/**
 * The frame every public meeting page shares (docs/DESIGN.md "The public
 * meeting pages"): who is asking (his face, his name, the job), the title, his
 * note and the facts, in one column; the page's one empty state for a page
 * that opens nothing or did not load; and the sizes a stranger's phone needs,
 * 44px controls and 16px fields on touch, so iOS never zooms.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { Avatar } from '@renderer/components/ui/avatar'
import { BusyLabel, Button } from '@renderer/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@renderer/components/ui/empty'
import { cn } from '@renderer/lib/cn'
import { ChevronLeft } from './icons'
import type { Owner } from './wire'

/** A field on a public page: 36px and 14px words under a mouse; 44px and 16px on touch (`pointer: coarse`), where iOS zooms into anything smaller. */
export const FIELD = 'h-9 rounded-lg px-3 text-sm pointer-coarse:h-11 pointer-coarse:text-base'
/** A big press: 36px under a mouse, 44px on touch. */
export const BIG = 'h-9 px-4 text-sm pointer-coarse:h-11'

/** A desktop's width (768px and up): the side-by-side frame, a centred dialog in place of a bottom sheet. */
export function useWide(): boolean {
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.('(min-width: 768px)').matches)
  useEffect(() => {
    const q = window.matchMedia?.('(min-width: 768px)')
    if (!q) return
    const on = () => setWide(q.matches)
    q.addEventListener('change', on)
    return () => q.removeEventListener('change', on)
  }, [])
  return wide
}

/** The page's column: a form's measure, or the grid's wider one. */
export function Column({ wide, className, children }: { wide?: boolean; className?: string; children: ReactNode }) {
  return <main className={cn('mx-auto flex w-full flex-1 flex-col px-4 pt-6 pb-10 sm:pt-12', wide ? 'max-w-5xl md:px-8' : 'max-w-[30rem]', className)}>{children}</main>
}

/** Who is asking: his face (his own picture where he has one, `face`, else his initials), his name, the job. */
export function Host({ owner, job, face }: { owner: Owner; job: string; face?: string | null }) {
  return (
    <div className="flex items-center gap-3">
      <Avatar name={owner.name} src={owner.face && face ? face : null} size={40} />
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-sm leading-5 font-medium text-foreground">{owner.name}</span>
        <span className="truncate text-[13px] leading-5 text-muted-foreground">{job}</span>
      </div>
    </div>
  )
}

/** The page's head: who asks, the title, his note, then the facts as one line of glyphs and words. */
export function Head({ owner, job, face, title, note, facts }: { owner: Owner; job: string; face?: string | null; title: string; note?: string; facts?: ReactNode }) {
  return (
    <header className="flex flex-col">
      <Host owner={owner} job={job} face={face} />
      <h1 className="mt-5 text-lg leading-[26px] font-semibold tracking-[-0.01em] text-balance text-foreground">{title}</h1>
      {note ? <p className="mt-1 max-w-[60ch] text-sm leading-[22px] whitespace-pre-line text-pretty text-muted-foreground">{note}</p> : null}
      {facts ? <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] leading-5 text-foreground [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground">{facts}</div> : null}
    </header>
  )
}

/** One fact: a glyph and its words. */
export function Fact({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {icon}
      {children}
    </span>
  )
}

/** The page's one empty state: a page that opens nothing, a page that ended, a page that did not load. */
export function Ending({ title, line, action, children, side }: { title: string; line?: ReactNode; action?: ReactNode; children?: ReactNode; side?: boolean }) {
  // `side`: under a page's own head it starts at the column's edge, as every line above it does (on a desktop, on the
  // side's title line), not centred apart
  const start = side && 'mx-0 items-start pt-2 text-start md:pt-0'
  return (
    <Empty className={cn('max-w-[30rem] flex-none px-0 py-10', start)}>
      {/* the line takes the measure it is given: no early break to balance it */}
      <EmptyHeader className={cn('max-w-none', side && 'items-start')}>
        <EmptyTitle className="text-base leading-6 font-semibold tracking-[-0.01em]">{title}</EmptyTitle>
        {line ? <EmptyDescription className="text-sm leading-[22px] text-pretty">{line}</EmptyDescription> : null}
      </EmptyHeader>
      {action ? <EmptyContent className={cn(side && 'items-start')}>{action}</EmptyContent> : null}
      {children}
    </Empty>
  )
}

/** A page that did not load: says so, with Retry, its press turning until the page answers. */
export function Unreachable({ retrying, onRetry }: { retrying: boolean; onRetry: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-4">
      <Ending
        title="This page cannot be reached right now"
        line="Check your connection, or try again in a minute."
        action={
          <Button variant="secondary" className={BIG} disabled={retrying} onClick={onRetry}>
            <BusyLabel busy={retrying} label="Retry" busyLabel="Retrying" />
          </Button>
        }
      />
    </div>
  )
}

/** A whole page with nothing to show: centred in the window. */
export function Nothing({ title, line }: { title: string; line?: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-4">
      <Ending title={title} line={line} />
    </div>
  )
}

/** His Preview of his own page: one slim line over it. */
export function PreviewLine() {
  return (
    <div role="note" className="flex h-8 shrink-0 items-center justify-center border-b border-border bg-card px-4 text-xs text-muted-foreground">
      Preview: nothing you do here is real
    </div>
  )
}

/** A line of words that says what went wrong, in the page's red, announced. */
export function Problem({ id, children, className }: { id?: string; children: ReactNode; className?: string }) {
  return (
    <p id={id} role="alert" className={cn('text-[13px] leading-5 text-destructive', className)}>
      {children}
    </p>
  )
}

/** A quiet line under a form: who sees what, how long it is kept, a way back. */
export function Quiet({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('text-xs leading-[18px] text-pretty text-muted-foreground', className)}>{children}</p>
}

/** A step back up the page's way (‹ Your booking, ‹ Choose another length): a muted ghost press pulled in by its own
 * padding so its chevron keeps the column's edge, 44px tall under a finger. */
export function BackPress({ onClick, children, className }: { onClick: () => void; children: ReactNode; className?: string }) {
  return (
    <Button variant="ghost" size="sm" className={cn('-ms-3 w-fit gap-1 text-muted-foreground pointer-coarse:h-11', className)} onClick={onClick}>
      <ChevronLeft aria-hidden className="size-3.5" />
      {children}
    </Button>
  )
}

/** An inline press in a quiet line: the link's words, underlined. Under a finger it answers over 44px of height (an
 * invisible box 12px above and below the line's words), so it is as easy to hit as any press, and looks the same. */
export function InlinePress({ onClick, disabled, children }: { onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <Button variant="link" disabled={disabled} onClick={onClick} className="relative inline h-auto rounded-sm p-0 align-baseline text-[length:inherit] leading-[inherit] font-normal text-link underline decoration-current/40 underline-offset-2 hover:decoration-current pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1 pointer-coarse:after:-inset-y-3 pointer-coarse:after:content-['']">
      {children}
    </Button>
  )
}
