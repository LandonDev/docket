import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react'
import { BusyLabel, Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { cn } from '@renderer/lib/cn'
import { BIG, InlinePress, Problem, Quiet } from './parts'
import { clock, digitsOf, RESEND_MS, type CodeRefusal } from './words'

/**
 * The code step every gate shares: six digits mailed to an address, one field that takes a paste and the phone's
 * offer of the code (`one-time-code`) and sends itself at six, Send it again after its wait, and a dead code's ways
 * on in its own line. The gate says what a typed code is (`check`) and what asking again did (`again`); whether a
 * visitor may go on without a code is no part of this: a gate that lets one draws that itself, under Continue.
 */

/** What asking for another code did: `sent`; `left` when the gate itself went elsewhere; or the words of why not. */
export type Resent = 'sent' | 'left' | { problem: string }

export interface CodeEntryState {
  field: RefObject<HTMLInputElement | null>
  code: string
  busy: boolean
  problem: string | null
  /** the code is dead: the field is held, and only a new code or another address goes on */
  stuck: boolean
  /** when the code now standing was asked for; null when none was sent */
  sentAt: number | null
  sending: boolean
  told: string | null
  /** how long until another code may be asked for; 0 or less: now */
  wait: number
  type(value: string): void
  submit(value: string, e?: FormEvent): Promise<void>
  sendAgain(): Promise<void>
  /** says a refusal the gate learned of some other way (a state it asked for, a press of its own) */
  refuse(r: CodeRefusal): void
}

export function useCodeEntry({
  check,
  again,
  sentAt: startSent,
  start,
  resendMs = RESEND_MS,
  now = Date.now
}: {
  /** checks the code; null once it is right */
  check: (code: string) => Promise<CodeRefusal | null>
  again: () => Promise<Resent>
  /** when the standing code was asked for (a page that came back to its code step); null: none was sent; left out: now */
  sentAt?: number | null
  /** a refusal the step opens with */
  start?: CodeRefusal | null
  resendMs?: number
  now?: () => number
}): CodeEntryState {
  const field = useRef<HTMLInputElement>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(start?.words ?? null)
  const [stuck, setStuck] = useState(!!start?.stuck)
  const [sentAt, setSentAt] = useState<number | null>(() => (startSent === undefined ? now() : startSent))
  const [sending, setSending] = useState(false)
  const [told, setTold] = useState<string | null>(null)
  const [, tick] = useState(0)
  const wait = sentAt === null ? 0 : sentAt + resendMs - now()

  useEffect(() => {
    if (wait <= 0) return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [wait > 0])

  const refuse = (r: CodeRefusal) => {
    setProblem(r.words)
    if (r.stuck) setStuck(true)
  }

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
    refuse(refused)
    setCode('')
    field.current?.focus()
  }

  const type = (value: string) => {
    const digits = digitsOf(value)
    setCode(digits)
    if (problem && !stuck) setProblem(null)
    if (digits.length === 6) void submit(digits)
  }

  const sendAgain = async () => {
    setSending(true)
    setTold(null)
    const r = await again()
    setSending(false)
    if (r === 'left') return
    if (r !== 'sent') return setProblem(r.problem)
    setStuck(false)
    setProblem(null)
    setSentAt(now())
    setTold('A new code is on its way.')
    requestAnimationFrame(() => field.current?.focus())
  }

  return { field, code, busy, problem, stuck, sentAt, sending, told, wait, type, submit, sendAgain, refuse }
}

export function CodeEntry({
  entry,
  label,
  hint,
  resend = true,
  onBack,
  children
}: {
  entry: CodeEntryState
  /** the field's label: whose code this is */
  label: ReactNode
  /** one muted line under the label: what was done with the address */
  hint?: ReactNode
  /** false: no mail was sent, so none is offered again (a preview's code is on the page) */
  resend?: boolean
  onBack: () => void
  /** the gate's own, under Continue */
  children?: ReactNode
}) {
  const id = useId()
  const { field, code, busy, problem, stuck, sending, told, wait, type, submit, sendAgain } = entry
  const againPress = (
    <InlinePress onClick={sendAgain} disabled={sending || wait > 0}>
      {sending ? 'Sending' : 'Send it again'}
    </InlinePress>
  )
  const backPress = <InlinePress onClick={onBack}>use another address</InlinePress>

  return (
    <form noValidate onSubmit={(e) => submit(code, e)} className="flex flex-col">
      <label htmlFor={id} className="text-sm leading-5 font-medium text-foreground">
        {label}
      </label>
      {hint ? (
        <p id={`${id}-hint`} className="mt-1 text-[13px] leading-5 text-pretty text-muted-foreground">
          {hint}
        </p>
      ) : null}
      <Input
        ref={field}
        id={id}
        value={code}
        autoFocus
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        aria-invalid={problem ? true : undefined}
        aria-describedby={cn(hint && `${id}-hint`, problem && `${id}-line`) || undefined}
        disabled={stuck}
        onChange={(e) => type(e.target.value)}
        className={cn('h-14 rounded-lg text-center text-2xl tracking-[0.3em] tabular-nums', hint ? 'mt-3' : 'mt-2')}
      />
      {problem ? (
        <Problem id={`${id}-line`} className="mt-2">
          {stuck ? (
            // the ways on are in the line itself: a new code once its wait is over, or another address
            <>
              {problem}{' '}
              {wait > 0 ? (
                <span className="text-muted-foreground">
                  Send a new one <span className="whitespace-nowrap tabular-nums">in {clock(wait)}</span>, or {backPress}.
                </span>
              ) : (
                <span className="text-muted-foreground">
                  <InlinePress onClick={sendAgain} disabled={sending}>
                    {sending ? 'Sending' : 'Send a new one'}
                  </InlinePress>
                  , or {backPress}.
                </span>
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
      {children}
      {stuck ? null : !resend ? (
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

/** No code can be sent now: the line says so, and the two ways on are presses of their own. */
export function CantSend({ line, problem, sending, onAgain, onBack }: { line: ReactNode; problem?: string | null; sending: boolean; onAgain: () => void; onBack: () => void }) {
  return (
    <div className="flex flex-col">
      <p className="text-sm leading-[22px] text-foreground">{line}</p>
      {problem ? <Problem className="mt-3">{problem}</Problem> : null}
      <div className="mt-5 flex flex-wrap gap-2">
        <Button variant="secondary" className={BIG} onClick={onAgain} disabled={sending}>
          <BusyLabel busy={sending} label="Try again" busyLabel="Trying" />
        </Button>
        <Button variant="ghost" className={BIG} onClick={onBack}>
          Use another address
        </Button>
      </div>
    </div>
  )
}
