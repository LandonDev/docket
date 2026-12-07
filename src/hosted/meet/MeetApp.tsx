import { lazy, Suspense, useEffect, useMemo, useState, useSyncExternalStore, type ComponentType } from 'react'
import { Bones } from '@renderer/components/bones'
import { Column, FIELD, BIG, Head, Nothing, PreviewLine, Unreachable } from './frame'
import { fragmentOf, placeOf } from './keep'
import { here, onMove } from './nav'

/**
 * The public meeting pages' one entry (docs/DESIGN.md "The public meeting
 * pages"): the path picks the part, each its own lazy chunk: `/p/<id>` a poll,
 * `/b/<slug>[/<type>]` a booking page, `/d/<id>` a booking's details. The
 * theme follows the visitor's system, live. His Preview (`#t=` in the address)
 * draws one slim line over the page.
 */

/**
 * A part that will not load: a deploy between the page's first load and a later part (Book opening a booking's page)
 * leaves the old chunk's address empty. The page loads itself again once a minute at most, which fetches the new
 * build; failing that, it says the page cannot be reached, with Retry.
 */
function part<P extends object>(load: () => Promise<ComponentType<P>>) {
  const failed: ComponentType<P> = () => <Unreachable retrying={false} onRetry={() => location.reload()} />
  return lazy<ComponentType<P>>(async () => {
    try {
      return { default: await load() }
    } catch {
      // a browser that refuses storage never reloads: it says so, with Retry
      try {
        const last = Number(sessionStorage.getItem('tc-meet:reloaded') ?? 0)
        if (Date.now() - last > 60_000) {
          sessionStorage.setItem('tc-meet:reloaded', String(Date.now()))
          location.reload()
          return new Promise<never>(() => {})
        }
      } catch {
        // no storage
      }
      return { default: failed }
    }
  })
}
const PollPage = part(() => import('./poll/PollPage').then((m) => m.PollPage))
const BookPage = part(() => import('./book/BookPage').then((m) => m.BookPage))
const DetailsPage = part(() => import('./details/DetailsPage').then((m) => m.DetailsPage))

/** The visitor's system theme, followed while the page is open (public/scheme.js set it before the first paint). */
export function useScheme(): 'light' | 'dark' {
  const q = useMemo(() => window.matchMedia('(prefers-color-scheme: dark)'), [])
  const [dark, setDark] = useState(q.matches)
  useEffect(() => {
    const on = () => setDark(q.matches)
    q.addEventListener('change', on)
    return () => q.removeEventListener('change', on)
  }, [q])
  useEffect(() => void document.documentElement.classList.toggle('theme-light', !dark), [dark])
  return dark ? 'dark' : 'light'
}

/** The page's head and a form, drawn from sample words while the part or its first read is on its way. */
export function PageBones({ label = 'Loading' }: { label?: string }) {
  return (
    <Bones label={label}>
      <Column>
        <Head
          owner={{ name: 'Landon Hale', face: false }}
          job="Purdue Esports"
          title="Spring LAN planning call"
          note="Half an hour to settle the venue and the bracket."
          facts={
            <>
              <span>30 min</span>
              <span>Google Meet</span>
              <span>Closes Fri Dec 11</span>
            </>
          }
        />
        <div className="mt-8 flex flex-col gap-5">
          <div className="flex flex-col gap-1.5">
            <span className="text-sm leading-5 font-medium">Name</span>
            <div className={`${FIELD} border border-input`} />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm leading-5 font-medium">Email</span>
            <div className={`${FIELD} border border-input`} />
          </div>
          <div className={`${BIG} mt-2 rounded-lg bg-muted`} />
        </div>
      </Column>
    </Bones>
  )
}

export function MeetApp() {
  useScheme()
  // The tab's address, followed: a booking hands over to its own page without a reload, and Back returns.
  // The place comes from the store's own value: a read of `location` alone would be held by the React Compiler as
  // an answer with no input, and the page would never move.
  const href = useSyncExternalStore(onMove, here, here)
  const place = placeOf(href.replace(/[?#].*$/, ''))
  // His Preview's ticket is read once, from the address the tab opened on.
  const [preview] = useState(() => fragmentOf(location.hash).t ?? null)
  return (
    <>
      {preview ? <PreviewLine /> : null}
      <Suspense fallback={<PageBones />}>
        {place.kind === 'poll' ? (
          <PollPage key={place.id} id={place.id} preview={preview} />
        ) : place.kind === 'page' ? (
          <BookPage key={place.slug} slug={place.slug} type={place.type} preview={preview} />
        ) : place.kind === 'details' ? (
          <DetailsPage key={place.id} id={place.id} />
        ) : (
          <Nothing title="There is nothing here" line="Check the address you were sent." />
        )}
      </Suspense>
    </>
  )
}
