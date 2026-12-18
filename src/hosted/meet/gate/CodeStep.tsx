import { useEffect, useRef, useState } from 'react'
import { BusyLabel, Button } from '@renderer/components/ui/button'
import { cn } from '@renderer/lib/cn'
import { CantSend, CodeEntry, useCodeEntry, type Resent } from '../../shared/code/CodeEntry'
import { EXPIRED_CODE, LOCKED_CODE, RESEND_MS, wrongCode, type CodeRefusal } from '../../shared/code/words'
import type { Refused, Result } from '../api'
import { BIG } from '../frame'

/**
 * The code step: six digits mailed to the address, one field that takes a
 * paste and the phone's offer of the code (`one-time-code`), the address shown
 * with a way back to change it, Send it again after its wait. A wrong, an
 * expired and a locked code are each said plainly. His Preview shows its code
 * here, since a Preview mails nothing. The field, the wait and the words are
 * every gate's (src/hosted/shared/code); what is Meet's alone is here: a slow
 * code may be gone on without, and a code that can never be mailed lets the
 * visitor on unconfirmed.
 */

/** How long after a send before another may be asked for. */
export { RESEND_MS }
/** How often the page asks whether the code's mail has left, or the visitor may go on without it. */
export const STATE_EVERY_MS = 2_000

/** A refusal of the code as the shared step says it: its words, and whether the code is dead. */
function refusalOf(r: Refused): CodeRefusal {
  if (r.code === 'wrong-code') return wrongCode(r.left)
  if (r.code === 'code-expired') return EXPIRED_CODE
  if (r.code === 'code-locked') return LOCKED_CODE
  return { words: r.message }
}

/** A refusal of the code in the page's words. */
export function codeWords(r: Refused): string {
  const { words, stuck } = refusalOf(r)
  return stuck ? `${words} Send a new one.` : words
}

export function CodeStep({
  email,
  testCode,
  capped: startCapped,
  check,
  again,
  onBack,
  onUnavailable,
  state,
  skip,
  onSkipped,
  every = STATE_EVERY_MS,
  now = Date.now
}: {
  email: string
  /** his name (no longer said here: the visitor's own cost, no invitation, is) */
  owner?: string
  testCode?: string
  /** no code could be sent when the gate was entered */
  capped?: boolean
  /** checks the code; null once it is right */
  check: (code: string) => Promise<Refused | null>
  again: () => Promise<Result<{ ok: true; confirm: 'sent' | 'capped' | 'unavailable' }>>
  onBack: () => void
  /** no code can be mailed at all now: the visitor goes on unconfirmed */
  onUnavailable: () => void
  /** asked every 2 s: once the code is slow (`canSkip`) the visitor may go on without it */
  state?: () => Promise<Result<{ sent: boolean; canSkip: boolean }>>
  skip?: () => Promise<Result<{ ok: true }>>
  /** went on without the code: the address stays unconfirmed */
  onSkipped?: () => void
  /** how often the code's state is asked */
  every?: number
  now?: () => number
}) {
  const [capped, setCapped] = useState(!!startCapped)
  const [slow, setSlow] = useState(false)
  const [skipping, setSkipping] = useState(false)
  const entry = useCodeEntry({
    check: async (value) => {
      const refused = await check(value)
      return refused ? refusalOf(refused) : null
    },
    again: async (): Promise<Resent> => {
      const r = await again()
      if (!r.ok) return { problem: r.message }
      if (r.value.confirm === 'unavailable') {
        onUnavailable()
        return 'left'
      }
      if (r.value.confirm === 'capped') {
        setCapped(true)
        return 'left'
      }
      setCapped(false)
      return 'sent'
    },
    sentAt: startCapped ? null : undefined,
    now
  })

  // A code on its way is asked after every 2 s until its mail has left, or until it has been slow long enough that
  // the visitor may go on without it (the service decides: 20 s).
  const asking = useRef(state)
  asking.current = state
  useEffect(() => {
    if (!asking.current || capped || slow) return
    let stop = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const ask = async () => {
      const r = await asking.current!()
      if (stop) return
      if (r.ok && r.value.canSkip) return setSlow(true)
      if (r.ok && r.value.sent) return
      timer = setTimeout(ask, every)
    }
    timer = setTimeout(ask, every)
    return () => {
      stop = true
      clearTimeout(timer)
    }
  }, [capped, slow, entry.sentAt, every])

  const goOn = async () => {
    if (!skip) return
    setSkipping(true)
    const r = await skip()
    setSkipping(false)
    if (!r.ok) return entry.refuse({ words: r.message })
    onSkipped?.()
  }

  // No code can be sent now: the line says so, and the two ways on are presses of their own.
  if (capped)
    return (
      <CantSend
        line={
          <>
            We can’t send a code to {email ? <span className="font-medium break-all">{email}</span> : 'your address'} right now.
          </>
        }
        problem={entry.problem}
        sending={entry.sending}
        onAgain={entry.sendAgain}
        onBack={onBack}
      />
    )

  return (
    <CodeEntry
      entry={entry}
      onBack={onBack}
      resend={!testCode}
      label={
        testCode ? (
          // his Preview mails nothing: the code is on the page, and nothing is said of a mail
          <>
            Enter the preview code: <span className="tabular-nums">{testCode}</span>
          </>
        ) : (
          // true whether or not the mail has left yet (a slow code may still be on its way)
          <>
            Enter the 6-digit code for {email ? <span className="break-all">{email}</span> : 'your address'}
          </>
        )
      }
    >
      {slow && skip ? (
        // what going on costs the visitor, said before the press: no invitation is mailed to an address not confirmed
        <div className="mt-5 flex flex-col gap-3">
          <p role="status" className="text-[13px] leading-5 text-pretty text-foreground">
            The code is taking a while. If you go on without it, no invitation is mailed to you.
          </p>
          <Button variant="secondary" className={cn(BIG, 'w-full')} onClick={goOn} disabled={skipping}>
            <BusyLabel busy={skipping} label="Go on without the code" busyLabel="Going on" />
          </Button>
        </div>
      ) : null}
    </CodeEntry>
  )
}
