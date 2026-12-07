import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { BusyLabel, Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { cn } from '@renderer/lib/cn'
import type { Refused, Result } from '../api'
import { BIG, InlinePress, Problem, Quiet } from '../frame'
import { firstName } from '../zone'

/**
 * The code step: six digits mailed to the address, one field that takes a
 * paste and the phone's offer of the code (`one-time-code`), the address shown
 * with a way back to change it, Send it again after its wait. A wrong, an
 * expired and a locked code are each said plainly. His Preview shows its code
 * here, since a Preview mails nothing.
 */

/** How long after a send before another may be asked for. */
export const RESEND_MS = 30_000
/** How often the page asks whether the code's mail has left, or the visitor may go on without it. */
export const STATE_EVERY_MS = 2_000

/** A refusal of the code in the page's words. */
export function codeWords(r: Refused): string {
  if (r.code === 'wrong-code') return r.left === undefined ? 'That code is not right.' : r.left <= 0 ? 'That code is not right, and no tries are left. Send a new one.' : `That code is not right. ${r.left} ${r.left === 1 ? 'try' : 'tries'} left.`
  if (r.code === 'code-expired') return 'That code has expired. Send a new one.'
  if (r.code === 'code-locked') return 'Too many wrong codes. Send a new one.'
  return r.message
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function CodeStep({
  email,
  owner = 'He',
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
  /** his name: who will see the address is not confirmed */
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
  const id = useId()
  const field = useRef<HTMLInputElement>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [stuck, setStuck] = useState(false)
  const [capped, setCapped] = useState(!!startCapped)
  const [sentAt, setSentAt] = useState<number | null>(() => (startCapped ? null : now()))
  const [sending, setSending] = useState(false)
  const [told, setTold] = useState<string | null>(null)
  const [, tick] = useState(0)
  const wait = sentAt === null ? 0 : sentAt + RESEND_MS - now()
  const [slow, setSlow] = useState(false)
  const [skipping, setSkipping] = useState(false)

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
  }, [capped, slow, sentAt, every])

  const goOn = async () => {
    if (!skip) return
    setSkipping(true)
    const r = await skip()
    setSkipping(false)
    if (!r.ok) return setProblem(r.message)
    onSkipped?.()
  }
  useEffect(() => {
    if (wait <= 0) return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [wait > 0])

  const submit = async (value: string, e?: FormEvent) => {
    e?.preventDefault()
    if (busy || stuck) return
    if (value.length !== 6) {
      setProblem('Enter all six digits.')
      field.current?.focus()
      return
    }
    setBusy(true)
    setProblem(null)
    const refused = await check(value)
    setBusy(false)
    if (!refused) return
    setProblem(codeWords(refused))
    if (refused.code === 'code-expired' || refused.code === 'code-locked' || (refused.code === 'wrong-code' && refused.left !== undefined && refused.left <= 0)) setStuck(true)
    setCode('')
    field.current?.focus()
  }

  const sendAgain = async () => {
    setSending(true)
    setTold(null)
    const r = await again()
    setSending(false)
    if (!r.ok) return setProblem(r.message)
    if (r.value.confirm === 'unavailable') return onUnavailable()
    if (r.value.confirm === 'capped') {
      setCapped(true)
      return
    }
    setCapped(false)
    setStuck(false)
    setProblem(null)
    setSentAt(now())
    setTold('A new code is on its way.')
    requestAnimationFrame(() => field.current?.focus())
  }

  const againPress = (
    <InlinePress onClick={sendAgain} disabled={sending || wait > 0}>
      {sending ? 'Sending' : 'Send it again'}
    </InlinePress>
  )
  const backPress = <InlinePress onClick={onBack}>use another address</InlinePress>

  if (capped)
    return (
      <div className="flex flex-col">
        <p className="text-sm leading-[22px] text-foreground">
          We can’t send a code to {email ? <span className="font-medium break-all">{email}</span> : 'your address'} right now.
        </p>
        {problem ? <Problem className="mt-3">{problem}</Problem> : null}
        <Quiet className="mt-3 text-[13px] leading-5">
          <InlinePress onClick={sendAgain} disabled={sending}>
            {sending ? 'Trying' : 'Try again'}
          </InlinePress>{' '}
          later, or {backPress}.
        </Quiet>
      </div>
    )

  return (
    <form noValidate onSubmit={(e) => submit(code, e)} className="flex flex-col">
      <label htmlFor={id} className="text-sm leading-5 font-medium text-foreground">
        The code we sent to {email ? <span className="break-all">{email}</span> : 'your address'}
      </label>
      {testCode ? <Quiet className="mt-1 text-[13px] leading-5">Preview code: {testCode}</Quiet> : null}
      <Input
        ref={field}
        id={id}
        value={code}
        autoFocus
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${id}-line` : undefined}
        disabled={stuck}
        onChange={(e) => {
          // A paste of "418 203" or "Your code: 418203" is the six digits.
          const digits = e.target.value.replace(/\D/g, '').slice(0, 6)
          setCode(digits)
          if (problem && !stuck) setProblem(null)
          if (digits.length === 6) void submit(digits)
        }}
        className="mt-2 h-14 rounded-lg text-center text-2xl tracking-[0.3em] tabular-nums"
      />
      {problem ? (
        <Problem id={`${id}-line`} className="mt-2">
          {stuck ? (
            // the way on is in the line itself: a new code, once its wait is over
            <>
              {problem.replace(/ Send a new one\.$/, '')}{' '}
              {wait > 0 ? (
                <span className="text-muted-foreground">
                  A new one can be sent in <span className="tabular-nums">{clock(wait)}</span>.
                </span>
              ) : (
                <InlinePress onClick={sendAgain} disabled={sending}>
                  {sending ? 'Sending' : 'Send a new one'}
                </InlinePress>
              )}
            </>
          ) : (
            problem
          )}
        </Problem>
      ) : told ? (
        <p role="status" className="mt-2 text-[13px] leading-5 text-muted-foreground">
          {told}
        </p>
      ) : null}
      {stuck ? null : (
        <Button type="submit" className={cn(BIG, 'mt-6 w-full')} disabled={busy}>
          <BusyLabel busy={busy} label="Continue" />
        </Button>
      )}
      {slow && skip ? (
        <p role="status" className="mt-4 text-[13px] leading-5 text-pretty text-foreground">
          The code is taking a while. You can go on without it; {firstName(owner)} will see the address is not confirmed.{' '}
          <InlinePress onClick={goOn} disabled={skipping}>
            {skipping ? 'Going on' : 'Go on without the code'}
          </InlinePress>
        </p>
      ) : null}
      {stuck ? (
        <Quiet className="mt-4 text-[13px] leading-5">Or {backPress}.</Quiet>
      ) : (
      <Quiet className="mt-4 text-[13px] leading-5">
        {wait > 0 ? (
          <>
            No mail yet? You can send it again in <span className="tabular-nums">{clock(wait)}</span>, or {backPress}.
          </>
        ) : (
          <>
            No mail yet? {againPress}, or {backPress}.
          </>
        )}
      </Quiet>
      )}
    </form>
  )
}
