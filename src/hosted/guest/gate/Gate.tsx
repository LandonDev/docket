import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { BusyLabel, Button } from "@renderer/components/ui/button";
import { Input } from "@renderer/components/ui/input";
import { cn } from "@renderer/lib/cn";
import { CODE_MS, type GuestCodeChecked } from "@shared/work/guestCode";
import { SIGNIN_WAYS, type GuestSigninStarted, type SigninWay } from "@shared/work/guestSignin";
import { CantSend, CodeEntry, useCodeEntry, type Resent } from "../../shared/code/CodeEntry";
import { BIG, FIELD, Problem } from "../../shared/code/parts";
import { EXPIRED_CODE, LOCKED_CODE, wrongCode, type CodeRefusal } from "../../shared/code/words";
import type { Who } from "../session";
import { askedOf, newHandle, type Asked, type Failed, type GateApi, type Kept } from "./api";
import { CAPPED, cantSend, checkFields, domainHint, lead, MAIL_FAILED, NAME_TAKEN, NO_NAME, noStash, NOT_EMAIL, REPLACED, sentLine, atDomain, SIGNIN_LABEL, signinProblem } from "./words";

/**
 * The gate of a link that asks who its guest is (docs/agents/work-guests.md "Who can open", "The code"): whose it
 * is, a name and an address, then the six digits mailed to that address. Nothing of the item is known here, so
 * nothing of it is shown. The only way on is a right code: there is no skip, and when no code can be mailed the gate
 * says so and stays shut. A right code earns this device's pass, which the page then opens the link with.
 *
 * Where he turned on Google's or Microsoft's sign-in for guests ("Sign-in"), its press stands under Continue: the
 * browser goes to the provider and comes back to this gate, which then holds a pass, a line that says why not, or
 * one question (a name) when the account's own could not be taken. A way that is off is not drawn.
 */

/** How often the code's state is asked while its step shows. */
export const STATE_EVERY_MS = 2_000;

export interface GateProps {
  who: Who;
  api: GateApi;
  /** where this device's pass is kept (session.ts `passKey`): written once a code is right */
  pass: Kept;
  /** this tab's ask while its code is out (api.ts `askedKey`): a reload stays on the code step */
  asked: Kept;
  /** the pass is kept: the page opens the link with it */
  onPass(): void;
  /** the link opens nothing any more */
  onGone(): void;
  /** he took this person off the link */
  onRemoved(): void;
  /** every seat on the link is taken */
  onFull(): void;
  /** what a sign-in that just came back left: a line to say, or a proof held for want of a name */
  signin?: { problem?: string; held?: { ticket: string; taken: boolean } };
  /**
   * The browser is about to leave for a provider: the page keeps its place under the sign-in's state, then goes.
   * False when the place could not be kept, and nobody is sent away. Absent: no sign-in is offered.
   */
  onAway?(started: GuestSigninStarted): boolean;
  every?: number;
  now?: () => number;
}

/** What the first screen is waiting on: the mailed code's ask, a sign-in's start, or nothing. */
type Going = "code" | SigninWay | null;

type Step = { at: "form" } | { at: "code"; asked: Asked; start?: CodeRefusal } | { at: "name"; asked: Asked; code: string; taken: boolean } | { at: "held"; ticket: string; taken: boolean };

export function GuestGate(p: GateProps) {
  const now = p.now ?? Date.now;
  const [step, setStep] = useState<Step>(() => {
    // A sign-in that came back wanting a name comes first: its proof is held ten minutes for this page alone.
    if (p.signin?.held) return { at: "held", ...p.signin.held };
    const asked = askedOf(p.asked, now());
    return asked ? { at: "code", asked } : { at: "form" };
  });
  // The one line that names no field: a code that cannot go, or a sign-in that let nobody in.
  const [problem, setProblem] = useState<string | null>(p.signin?.problem ?? null);
  const ways = p.api.start && p.onAway ? SIGNIN_WAYS.filter((way) => p.who.ways.includes(way)) : [];
  // The one choice under way on the first screen: a code asked for, or a sign-in started. Until it fails or the
  // step changes, every other press there holds: one press leads to one next screen.
  const [going, setGoing] = useState<Going>(null);
  const [typed, setTyped] = useState(() => (step.at === "code" ? { name: step.asked.name, email: step.asked.email } : { name: "", email: "" }));
  const canCode = p.who.ways.includes("code");
  // A call that says the link is over, or this person removed, ends the gate; any other failure is words to show.
  const ended = (f: Failed): boolean => {
    if (f.why === "gone") p.onGone();
    else if (f.why === "removed") p.onRemoved();
    else return false;
    return true;
  };
  const sent = (asked: Asked): void => {
    p.asked.set(JSON.stringify(asked));
    setStep({ at: "code", asked });
  };
  const back = (): void => {
    p.asked.set(null);
    setStep({ at: "form" });
  };
  const proven = (pass: string): void => {
    p.pass.set(pass);
    p.asked.set(null);
    p.onPass();
  };

  return (
    // Hung from the top, not centred: the line of whose it is stays where it was as the step under it changes height.
    <main className="flex min-h-dvh justify-center bg-background px-6 pt-10 pb-10 text-foreground sm:pt-[18dvh]">
      <div className="flex h-fit w-full max-w-88 flex-col">
        <h1 className="text-base leading-6 font-semibold tracking-[-0.01em] text-pretty">{lead(p.who.owner)}</h1>
        {!canCode && !ways.length && step.at !== "held" ? (
          <p className="mt-2 text-sm leading-[22px] text-pretty text-muted-foreground">{cantSend(p.who.owner)}</p>
        ) : (
          <div className="mt-6">
            {step.at === "held" ? (
              <HeldNameStep
                api={p.api}
                ticket={step.ticket}
                taken={step.taken}
                ended={ended}
                onProven={proven}
                onFull={p.onFull}
                onRemoved={p.onRemoved}
                onOver={(why) => {
                  setProblem(signinProblem(why, p.who.gate, canCode));
                  setStep({ at: "form" });
                }}
              />
            ) : step.at === "form" ? (
              <>
                {canCode ? <AskStep who={p.who} api={p.api} start={typed} now={now} ended={ended} problem={problem} setProblem={setProblem} going={going} setGoing={setGoing} onTyped={setTyped} onSent={sent} /> : problem ? <Problem>{problem}</Problem> : null}
                {ways.length ? <SigninWays ways={ways} api={p.api} onAway={p.onAway!} ended={ended} setProblem={setProblem} going={going} setGoing={setGoing} code={canCode} spaced={canCode || !!problem} /> : null}
              </>
            ) : step.at === "code" ? (
              <CodeStep
                // a new ask is a new code: its own wait, its own state
                key={step.asked.handle}
                who={p.who}
                api={p.api}
                asked={step.asked}
                start={step.start}
                every={p.every ?? STATE_EVERY_MS}
                now={now}
                ended={ended}
                onAsked={(asked) => p.asked.set(JSON.stringify(asked))}
                onBack={back}
                onProven={proven}
                onName={(asked, code, taken) => setStep({ at: "name", asked, code, taken })}
                onFull={p.onFull}
                onRemoved={p.onRemoved}
              />
            ) : (
              <NameStep api={p.api} asked={step.asked} code={step.code} taken={step.taken} ended={ended} onProven={proven} onRefused={(start) => setStep({ at: "code", asked: step.asked, start })} onFull={p.onFull} onRemoved={p.onRemoved} />
            )}
          </div>
        )}
      </div>
    </main>
  );
}

function Labeled({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm leading-5 font-medium text-foreground">
        {label}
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
  );
}

/** The first screen: a name and an address, and Continue asks for the code. */
function AskStep({
  who,
  api,
  start,
  now,
  ended,
  problem,
  setProblem,
  going,
  setGoing,
  onTyped,
  onSent,
}: {
  /** the first screen's one choice under way, and how this step takes or gives it back */
  going: Going;
  setGoing(going: Going): void;
  who: Who;
  api: GateApi;
  start: { name: string; email: string };
  now: () => number;
  ended(f: Failed): boolean;
  problem: string | null;
  setProblem(words: string | null): void;
  onTyped(t: { name: string; email: string }): void;
  onSent(asked: Asked): void;
}) {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const [name, setName] = useState(start.name);
  const [email, setEmail] = useState(start.email);
  const [website, setWebsite] = useState("");
  const [errors, setErrors] = useState<{ name?: string; email?: string }>({});
  const busy = going === "code";
  const domains = who.gate.kind === "domain" ? (who.gate.domains ?? []) : [];
  const fail = (found: { name?: string; email?: string }): void => {
    setErrors(found);
    const key = found.name ? "name" : "email";
    requestAnimationFrame(() => form.current?.querySelector<HTMLElement>(`[data-key="${key}"]`)?.focus());
  };

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    // A sign-in on its way out holds this press too.
    if (going) return;
    setProblem(null);
    const found = checkFields(who.gate, name, email);
    if (found.name || found.email) return fail(found);
    setErrors({});
    const asked: Asked = { handle: newHandle(), email: email.trim(), name: name.trim(), at: 0 };
    onTyped({ name: asked.name, email: asked.email });
    setGoing("code");
    const got = await api.ask({ email: asked.email, name: asked.name, handle: asked.handle, website });
    setGoing(null);
    if (!got.ok) return ended(got) ? undefined : setProblem(got.words);
    const said = got.value.state;
    if (said === "sent") return onSent({ ...asked, at: now() });
    if (said === "domain") return fail({ email: domains.length ? atDomain(domains) : NOT_EMAIL });
    if (said === "email") return fail({ email: NOT_EMAIL });
    if (said === "noname") return fail({ name: NO_NAME });
    if (said === "name") return fail({ name: NAME_TAKEN });
    // No code can go now: said, and the gate stays shut.
    setProblem(said === "capped" ? CAPPED : cantSend(who.owner));
  };

  const field = (key: "name" | "email", hint = false) => ({ id: `${id}-${key}`, "data-key": key, "aria-invalid": errors[key] ? true : undefined, "aria-describedby": errors[key] || hint ? `${id}-${key}-line` : undefined });
  return (
    <form ref={form} noValidate onSubmit={submit} className="flex flex-col">
      <div className="flex flex-col gap-5">
        <Labeled id={`${id}-name`} label="Name" error={errors.name}>
          <Input {...field("name")} value={name} maxLength={80} autoComplete="name" autoFocus onChange={(e) => (setName(e.target.value), errors.name && setErrors(({ name: _, ...rest }) => rest))} className={FIELD} />
        </Labeled>
        <Labeled id={`${id}-email`} label="Email" hint={domains.length ? domainHint(domains) : undefined} error={errors.email}>
          <Input
            {...field("email", domains.length > 0)}
            type="email"
            value={email}
            maxLength={254}
            inputMode="email"
            autoCapitalize="off"
            autoComplete="email"
            spellCheck={false}
            onChange={(e) => (setEmail(e.target.value), errors.email && setErrors(({ email: _, ...rest }) => rest))}
            className={FIELD}
          />
        </Labeled>
      </div>
      {/* For scripts alone: a person never sees it, a reader never reaches it. */}
      <div aria-hidden className="pointer-events-none absolute -left-[9999px] h-px w-px overflow-hidden opacity-0">
        <label>
          Website
          <input name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
        </label>
      </div>
      {problem ? <Problem className="mt-5">{problem}</Problem> : null}
      <Button type="submit" className={cn(BIG, "mt-6 w-full")} disabled={going !== null}>
        <BusyLabel busy={busy} label="Continue" />
      </Button>
    </form>
  );
}

/**
 * The sign-ins he turned on, under the form: one press a way. A press asks the host where to go, the page keeps its
 * place, and the browser leaves; the press spins until it has. One that could not start says why in the gate's line.
 */
function SigninWays({
  ways,
  api,
  onAway,
  ended,
  setProblem,
  going,
  setGoing,
  code,
  spaced,
}: {
  /** the first screen's one choice under way: while a code is asked for, these presses hold */
  going: Going;
  setGoing(going: Going): void;
  ways: readonly SigninWay[];
  api: GateApi;
  onAway(started: GuestSigninStarted): boolean;
  ended(f: Failed): boolean;
  setProblem(words: string | null): void;
  /** a code can be mailed on this link: what a refusal offers in a sign-in's place */
  code: boolean;
  spaced: boolean;
}) {
  // Back from the provider by the browser's own Back, the page as it was left: its press is a press again.
  useEffect(() => {
    const shown = (e: PageTransitionEvent): void => void (e.persisted && setGoing(null));
    window.addEventListener("pageshow", shown);
    return () => window.removeEventListener("pageshow", shown);
  }, [setGoing]);
  const go = async (way: SigninWay): Promise<void> => {
    if (going) return;
    setProblem(null);
    setGoing(way);
    const got = await api.start!(way);
    if (!got.ok) {
      setGoing(null);
      return ended(got) ? undefined : setProblem(got.words);
    }
    if (onAway(got.value)) return;
    setGoing(null);
    setProblem(noStash(code));
  };
  return (
    // 24px from the form's own press, 8px between its own: two groups told apart by space.
    <div data-signin-ways="" className={cn("flex flex-col gap-2", spaced && "mt-6")}>
      {ways.map((way) => (
        <Button key={way} type="button" variant="outline" className={cn(BIG, "w-full")} disabled={going !== null} onClick={() => void go(way)}>
          <BusyLabel busy={going === way} label={SIGNIN_LABEL[way]} />
        </Button>
      ))}
    </div>
  );
}

/** A sign-in proved the address and the account's name could not be taken (or it gave none): only a name is asked, and the held proof is finished with it. */
function HeldNameStep({
  api,
  ticket,
  taken,
  ended,
  onProven,
  onFull,
  onRemoved,
  onOver,
}: {
  api: GateApi;
  ticket: string;
  taken: boolean;
  ended(f: Failed): boolean;
  onProven(pass: string): void;
  onFull(): void;
  onRemoved(): void;
  /** the held proof is no more: back to the gate's first screen, with why */
  onOver(why: "unverified" | "rule" | "expired" | "failed"): void;
}) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(taken ? NAME_TAKEN : null);
  const [busy, setBusy] = useState(false);
  const say = (words: string): void => {
    setError(words);
    field.current?.focus();
  };
  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (busy || !api.finish) return;
    if (!name.trim()) return say(NO_NAME);
    setBusy(true);
    const got = await api.finish({ ticket, name: name.trim() });
    setBusy(false);
    if (!got.ok) return ended(got) ? undefined : say(got.words);
    const said = got.value;
    if (said.state === "ok") return onProven(said.pass);
    if (said.state === "name") return say(NAME_TAKEN);
    if (said.state === "noname") return say(NO_NAME);
    if (said.state === "full") return onFull();
    if (said.state === "removed") return onRemoved();
    onOver(said.state);
  };
  return (
    <form noValidate onSubmit={submit} className="flex flex-col">
      <Labeled id={id} label="Name" error={error ?? undefined}>
        <Input ref={field} id={id} value={name} maxLength={80} autoComplete="name" autoFocus aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-line` : undefined} onChange={(e) => (setName(e.target.value), setError(null))} className={FIELD} />
      </Labeled>
      <Button type="submit" className={cn(BIG, "mt-6 w-full")} disabled={busy}>
        <BusyLabel busy={busy} label="Continue" />
      </Button>
    </form>
  );
}

/** What a checked code that is not right, or not enough, says; null for the answers that leave the step. */
function refusalOf(said: GuestCodeChecked): CodeRefusal | null {
  if (said.state === "wrong") return wrongCode(said.left);
  if (said.state === "expired") return EXPIRED_CODE;
  if (said.state === "locked") return LOCKED_CODE;
  if (said.state === "replaced") return REPLACED;
  return null;
}

/** The code step: the six digits, asked again after the wait, with the code's state read every two seconds. */
function CodeStep({
  who,
  api,
  asked: first,
  start,
  every,
  now,
  ended,
  onAsked,
  onBack,
  onProven,
  onName,
  onFull,
  onRemoved,
}: {
  who: Who;
  api: GateApi;
  asked: Asked;
  start?: CodeRefusal;
  every: number;
  now: () => number;
  ended(f: Failed): boolean;
  onAsked(asked: Asked): void;
  onBack(): void;
  onProven(pass: string): void;
  onName(asked: Asked, code: string, taken: boolean): void;
  onFull(): void;
  onRemoved(): void;
}) {
  // The ask whose code stands: Send it again makes a new one, with a handle of its own.
  const [asked, setAsked] = useState(first);
  // The mail will not arrive (a domain rule alone is told): the step says so and offers another try.
  const [failed, setFailed] = useState(false);
  // A code being checked is not asked after: a right one is used up, and its state would read as replaced.
  const checking = useRef(false);

  const entry = useCodeEntry({
    start,
    sentAt: asked.at,
    now,
    check: async (code) => {
      checking.current = true;
      const got = await api.check({ email: asked.email, code, handle: asked.handle });
      if (!got.ok) {
        checking.current = false;
        return ended(got) ? null : { words: got.words };
      }
      const said = got.value;
      if (said.state === "ok") return onProven(said.pass), null;
      if (said.state === "name" || said.state === "noname") return onName(asked, code, said.state === "name"), null;
      if (said.state === "full") return onFull(), null;
      if (said.state === "removed") return onRemoved(), null;
      checking.current = false;
      return refusalOf(said);
    },
    again: async (): Promise<Resent> => {
      const next: Asked = { ...asked, handle: newHandle(), at: 0 };
      const got = await api.ask({ email: next.email, name: next.name, handle: next.handle, website: "" });
      if (!got.ok) return ended(got) ? "left" : { problem: got.words };
      const said = got.value.state;
      if (said === "unavailable") return { problem: cantSend(who.owner) };
      if (said === "capped") return { problem: CAPPED };
      // The address or the name no longer passes: back to where they are typed.
      if (said !== "sent") return onBack(), "left";
      next.at = now();
      onAsked(next);
      setAsked(next);
      setFailed(false);
      return "sent";
    },
  });

  const live = useRef({ api, ended, entry, now });
  live.current = { api, ended, entry, now };
  const named = who.gate.kind === "emails";
  const stuck = entry.stuck;
  useEffect(() => {
    if (stuck || failed) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async (): Promise<void> => {
      const got = await live.current.api.state(asked.handle);
      if (stop) return;
      if (!got.ok && live.current.ended(got)) return;
      if (got.ok && !checking.current) {
        // Nothing stands for this ask before its own ten minutes are up: a newer ask for the address took its place.
        if (got.value.code === "none") return live.current.entry.refuse(live.current.now() - asked.at < CODE_MS ? REPLACED : EXPIRED_CODE);
        // A named rule says nothing of a mail, whatever came.
        if (!named && got.value.mail === "failed") return setFailed(true);
      }
      timer = setTimeout(ask, every);
    };
    timer = setTimeout(ask, every);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [asked.handle, asked.at, stuck, failed, named, every]);

  if (failed) return <CantSend line={MAIL_FAILED} problem={entry.problem} sending={entry.sending} onAgain={entry.sendAgain} onBack={onBack} />;
  return (
    <CodeEntry
      entry={entry}
      onBack={onBack}
      hint={sentLine(who.gate)}
      label={
        <>
          Enter the 6-digit code for <span className="wrap-anywhere">{asked.email}</span>
        </>
      }
    />
  );
}

/** The code was right and the name is not free (or none came): only another name is asked, and the same code is checked again with it. */
function NameStep({
  api,
  asked,
  code,
  taken,
  ended,
  onProven,
  onRefused,
  onFull,
  onRemoved,
}: {
  api: GateApi;
  asked: Asked;
  code: string;
  taken: boolean;
  ended(f: Failed): boolean;
  onProven(pass: string): void;
  onRefused(start: CodeRefusal): void;
  onFull(): void;
  onRemoved(): void;
}) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(asked.name);
  const [error, setError] = useState<string | null>(taken ? NAME_TAKEN : NO_NAME);
  const [busy, setBusy] = useState(false);
  const say = (words: string): void => {
    setError(words);
    field.current?.focus();
  };
  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (busy) return;
    if (!name.trim()) return say(NO_NAME);
    setBusy(true);
    const got = await api.check({ email: asked.email, code, handle: asked.handle, name: name.trim() });
    setBusy(false);
    if (!got.ok) return ended(got) ? undefined : say(got.words);
    const said = got.value;
    if (said.state === "ok") return onProven(said.pass);
    if (said.state === "name") return say(NAME_TAKEN);
    if (said.state === "noname") return say(NO_NAME);
    if (said.state === "full") return onFull();
    if (said.state === "removed") return onRemoved();
    // The code died meanwhile: its step says how.
    onRefused(refusalOf(said) ?? EXPIRED_CODE);
  };
  return (
    <form noValidate onSubmit={submit} className="flex flex-col">
      <Labeled id={id} label="Name" error={error ?? undefined}>
        <Input ref={field} id={id} value={name} maxLength={80} autoComplete="name" autoFocus aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-line` : undefined} onChange={(e) => (setName(e.target.value), setError(null))} className={FIELD} />
      </Labeled>
      <Button type="submit" className={cn(BIG, "mt-6 w-full")} disabled={busy}>
        <BusyLabel busy={busy} label="Continue" />
      </Button>
    </form>
  );
}
