import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { BusyLabel, Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { RadioChoice, RadioGroup } from '@renderer/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@renderer/components/ui/select'
import { Textarea } from '@renderer/components/ui/textarea'
import { cn } from '@renderer/lib/cn'
import type { Refused } from '../api'
import { BIG, FIELD, Problem, Quiet } from '../frame'
import type { Gate as GateShape, GateQuestion } from '../wire'

/**
 * The gate (the plan's §9; docs/DESIGN.md "The public meeting pages"): one
 * short screen before anything else, never called signing in. Name always;
 * email as he set it, the domain rule said plainly before a word is typed;
 * his questions; a field the page hides from people (`website`), which only a
 * naive script fills; one quiet line on who sees the answers and how long
 * they are kept. A refusal that names a field lands on it, in its words.
 */

export type Draft = { name: string; email: string; answers: Record<string, string>; website: string }

export const emptyDraft = (): Draft => ({ name: '', email: '', answers: {}, website: '' })

/** The address the visitor typed, whole: a one-domain gate takes the part before the @ and adds its domain. */
export function addressOf(gate: GateShape, typed: string): string {
  const t = typed.trim()
  if (gate.domains.length === 1 && t && !t.includes('@')) return `${t}@${gate.domains[0]}`
  return t
}

const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** What the page can say before asking the service: a field left empty, an address that is not one, or one outside his domains. */
export function checkDraft(gate: GateShape, d: Draft): Record<string, string> {
  const out: Record<string, string> = {}
  if (!d.name.trim()) out.name = 'Enter your name.'
  if (gate.email !== 'off') {
    const email = addressOf(gate, d.email)
    if (!email) {
      if (gate.email === 'required') out.email = 'Enter your email.'
    } else if (!ADDRESS.test(email)) out.email = 'Enter a whole address, like name@example.com.'
    else if (gate.domains.length && !gate.domains.some((dom) => email.toLowerCase().endsWith(`@${dom.toLowerCase()}`))) out.email = `Use an address at ${listOf(gate.domains, 'or')}.`
  }
  return { ...out, ...checkAnswers(gate.questions, d.answers) }
}

export const listOf = (items: string[], word: 'and' | 'or') => new Intl.ListFormat('en', { type: word === 'and' ? 'conjunction' : 'disjunction' }).format(items)

/** The line under the gate: who sees what, how long it is kept, and how the visitor's own link ends it sooner. */
export function keptLine(o: { owner: string; email: boolean; questions: boolean; names?: boolean; keepDays: number; closes: string; kind?: 'poll' | 'booking' }): string {
  const booking = o.kind === 'booking'
  const what = listOf(['your name', ...(o.email ? ['email'] : []), ...(o.questions ? ['answers'] : []), ...(booking ? [] : ['times'])], 'and')
  const others = o.names ? ' Others who answer see your name and times.' : ''
  const days = `${o.keepDays} day${o.keepDays === 1 ? '' : 's'}`
  return booking
    ? `${o.owner} sees ${what}. They are kept until ${days} after ${o.closes}.`
    : `${o.owner} sees ${what}.${others} They are kept until ${days} after ${o.closes}, and your own link can remove them sooner.`
}

export function Labeled({ id, label, optional, hint, error, children }: { id: string; label: string; optional?: boolean; hint?: ReactNode; error?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} id={`${id}-label`} className="flex items-baseline gap-2 text-sm leading-5 font-medium text-foreground">
        {label}
        {optional ? <span className="text-[13px] font-normal text-muted-foreground">Optional</span> : null}
      </label>
      {children}
      {error ? (
        <Problem id={`${id}-line`}>{error}</Problem>
      ) : hint ? (
        <p id={`${id}-line`} className="text-[13px] leading-5 text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

export function Gate({
  gate,
  draft: start,
  kept,
  notice,
  onSubmit
}: {
  gate: GateShape
  draft: Draft
  /** the line on who sees the answers */
  kept: string
  /** a line over the form: why the visitor is here again */
  notice?: string
  /** sends the gate; a refusal comes back as a value */
  onSubmit: (d: Draft) => Promise<Refused | null>
}) {
  const base = useId()
  const [d, setD] = useState<Draft>(start)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const idOf = (key: string) => `${base}-${key}`
  const focus = (key: string) => {
    requestAnimationFrame(() => {
      const el = form.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)
      const target = el?.matches('input, textarea, button') ? el : el?.querySelector<HTMLElement>('[role="radio"], button, input')
      target?.focus()
    })
  }
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }))
  const answer = (q: string, v: string) => {
    setD((x) => ({ ...x, answers: { ...x.answers, [q]: v } }))
    if (errors[q]) setErrors(({ [q]: _, ...rest }) => rest)
  }
  const one = gate.domains.length === 1 ? gate.domains[0]! : null

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    const found = checkDraft(gate, d)
    setErrors(found)
    setProblem(null)
    const first = ['name', 'email', ...gate.questions.map((q) => q.id)].find((k) => found[k])
    if (first) return focus(first)
    setBusy(true)
    const refused = await onSubmit(d)
    setBusy(false)
    if (!refused) return
    const known = refused.field && (refused.field === 'name' || refused.field === 'email' || gate.questions.some((q) => q.id === refused.field))
    if (known) {
      setErrors({ [refused.field!]: refused.message })
      focus(refused.field!)
    } else setProblem(refused.message)
  }

  const field = (key: string, extra?: string) => ({
    id: idOf(key),
    'data-key': key,
    'aria-invalid': errors[key] ? true : undefined,
    'aria-describedby': errors[key] || extra ? `${idOf(key)}-line` : undefined
  })
  return (
    <form ref={form} noValidate onSubmit={submit} className="flex flex-col">
      {notice ? <p className="mb-5 text-sm leading-[22px] text-muted-foreground">{notice}</p> : null}
      <div className="flex flex-col gap-5">
        <Labeled id={idOf('name')} label="Name" error={errors.name}>
          <Input {...field('name')} value={d.name} maxLength={80} autoComplete="name" onChange={(e) => (set({ name: e.target.value }), errors.name && setErrors(({ name: _, ...rest }) => rest))} className={FIELD} />
        </Labeled>
        {gate.email !== 'off' ? (
          <Labeled
            id={idOf('email')}
            label="Email"
            optional={gate.email === 'optional'}
            hint={!one && gate.domains.length ? `An address at ${listOf(gate.domains, 'or')}.` : undefined}
            error={errors.email}
          >
            {one ? (
              // His one domain follows the typed words, muted, as one address: the words start where every field's
              // do and never jump when an "@" or a whole address arrives. A reader hears the rule instead.
              <div className="relative">
                <Input
                  {...field('email')}
                  aria-describedby={cn(errors.email && `${idOf('email')}-line`, `${idOf('email')}-domain`)}
                  value={d.email}
                  maxLength={254}
                  inputMode="email"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  autoComplete="username"
                  onChange={(e) => (set({ email: e.target.value }), errors.email && setErrors(({ email: _, ...rest }) => rest))}
                  className={FIELD}
                />
                {d.email.includes('@') ? null : (
                  <span aria-hidden data-meet-domain="" className="pointer-events-none absolute inset-0 flex items-center overflow-hidden px-[13px] text-sm whitespace-pre select-none pointer-coarse:text-base">
                    <span className="invisible">{d.email}</span>
                    <span className="text-muted-foreground">@{one}</span>
                  </span>
                )}
                <span id={`${idOf('email')}-domain`} className="sr-only">{`An address at ${one}. The part before the @ is enough.`}</span>
              </div>
            ) : (
              <Input
                {...field('email', gate.domains.length ? 'hint' : undefined)}
                type="email"
                value={d.email}
                maxLength={254}
                inputMode="email"
                autoCapitalize="off"
                autoComplete="email"
                spellCheck={false}
                onChange={(e) => (set({ email: e.target.value }), errors.email && setErrors(({ email: _, ...rest }) => rest))}
                className={FIELD}
              />
            )}
          </Labeled>
        ) : null}
        {gate.questions.map((q) => (
          <QuestionField key={q.id} q={q} id={idOf(q.id)} value={d.answers[q.id] ?? ''} error={errors[q.id]} onChange={(v) => answer(q.id, v)} />
        ))}
      </div>
      {/* For scripts alone: a person never sees it, a reader never reaches it. */}
      <div aria-hidden className="pointer-events-none absolute -left-[9999px] h-px w-px overflow-hidden opacity-0">
        <label>
          Website
          <input name="website" tabIndex={-1} autoComplete="off" value={d.website} onChange={(e) => set({ website: e.target.value })} />
        </label>
      </div>
      {problem ? <Problem className="mt-5">{problem}</Problem> : null}
      <Button type="submit" className={cn(BIG, 'mt-6 w-full')} disabled={busy}>
        <BusyLabel busy={busy} label="Continue" busyLabel="Continue" />
      </Button>
      <Quiet className="mt-4">{kept}</Quiet>
    </form>
  )
}

/** One of his questions, labelled, with its error wired to it: the gate's and a length's alike. */
export function QuestionField({ q, id, value, error, onChange }: { q: GateQuestion; id: string; value: string; error?: string; onChange: (value: string) => void }) {
  const props = { id, 'data-key': q.id, 'aria-invalid': error ? true : undefined, 'aria-describedby': error ? `${id}-line` : undefined }
  let control
  if (q.type === 'long') control = <Textarea {...props} value={value} rows={3} maxLength={2000} onChange={(e) => onChange(e.target.value)} className="min-h-24 resize-none px-3 py-2 text-sm pointer-coarse:text-base" />
  else if (q.type === 'choice')
    control = (
      <RadioGroup<string> data-key={q.id} data-meet-choice="" value={value} onValueChange={(next) => onChange(next)} aria-labelledby={`${id}-label`} aria-describedby={props['aria-describedby']} aria-invalid={props['aria-invalid']} className="gap-0.5 pointer-coarse:-mt-3">
        {(q.options ?? []).map((o) => (
          <RadioChoice key={o} value={o} label={<span className="text-sm leading-5 pointer-coarse:text-[15px]">{o}</span>} className="min-h-8 items-center py-1.5 pointer-coarse:min-h-11" />
        ))}
      </RadioGroup>
    )
  else if (q.type === 'dropdown')
    control = (
      <Select<string> value={value || null} onValueChange={(next) => onChange(next ?? '')}>
        <SelectTrigger {...props} className={cn(FIELD, 'w-full ps-3 data-[size=default]:h-9 pointer-coarse:data-[size=default]:h-11')} aria-labelledby={`${id}-label`}>
          <SelectValue placeholder="Choose" />
        </SelectTrigger>
        <SelectContent>
          {(q.options ?? []).map((o) => (
            <SelectItem key={o} value={o} className="pointer-coarse:min-h-11 pointer-coarse:text-[15px]">
              {o}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    )
  else
    control = (
      <Input
        {...props}
        value={value}
        maxLength={q.type === 'phone' ? 40 : 300}
        onChange={(e) => onChange(e.target.value)}
        className={FIELD}
        {...(q.type === 'phone' ? { type: 'tel', inputMode: 'tel' as const, autoComplete: 'tel' } : { autoComplete: 'off' })}
      />
    )
  return (
    <Labeled id={id} label={q.label} optional={!q.required} error={error}>
      {control}
    </Labeled>
  )
}

/** What the page says of his questions left empty before it asks the service. */
export function checkAnswers(questions: GateQuestion[], answers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const q of questions) if (q.required && !(answers[q.id] ?? '').trim()) out[q.id] = q.type === 'choice' || q.type === 'dropdown' ? 'Pick one.' : 'Answer this question.'
  return out
}
