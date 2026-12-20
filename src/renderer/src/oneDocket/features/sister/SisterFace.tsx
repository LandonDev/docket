import type { SisterExchange, SisterView } from "@shared/contract-sister";
import { visibleModels } from "@shared/catalog";
import type { ThreadType } from "@shared/domain";
import { SISTER_QUESTION_MAX, type SisterPick, type SisterSource } from "@shared/sister";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { COMPOSER_SURFACE } from "../../../chrome/ComposerBar";
import { ArrowUp, Forward, Lock, Square, X } from "../../../chrome/icons";
import { ChoiceSelect } from "../../../components/choice-select";
import { BusyLabel, Button } from "../../../components/ui/button";
import { loadToast } from "../../../components/ui/toaster";
import { WorkingMark } from "../../../components/ui/working-mark";
import { cn } from "../../../lib/cn";
import { clockTime } from "../../../lib/duration";
import { useHostLabel } from "../../../lib/hostState";
import { workOpenPort } from "../../../lib/workSwitch";
import { AgentMarkdown } from "../../../surfaces/AgentMarkdown";
import { LinksOutContext } from "../../../surfaces/markdownContext";
import { EmptyState, SurfaceSkeleton } from "../../../surfaces/SurfaceSkeleton";
import { TypeGlyph } from "../../../surfaces/threads/TypeGlyph";
import { sisterBusy, sisterCalls, sisterFailureWords, useSister } from "./client";
import { sisterMarkdown } from "./markdown";
import { tellMaster } from "./tell";

/**
 * The master's sister, her first plain face (docs/agents/sister.md): his questions as headings and her answers under
 * them in the 768px column, what she read under each answer, one line while she reads, and her own field docked at
 * the foot with "Answers only" and her model. She starts and changes nothing; Tell the master puts her answer in the
 * master's field for him to send. Her words draw no link out of the app: only a thread's link is a link
 * (`LinksOutContext` off, and `sisterMarkdown` before it). The answer page of look B (sections, the list of questions,
 * Keep, Update) is slice S4.
 */
export type SisterFaceProps = { masterId: string; environmentId: string; onTold?: () => void };

const SAME = "same";
const errorWords = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * Start over: her session goes to the archive on the host, and a toast offers Undo, the one way back to her answers
 * (no list holds an archived sister). `done` loads the face again; `settled` ends the button's wait.
 */
function startOver(environmentId: string, masterId: string, done: () => void, settled: () => void): void {
  void loadToast().then((toast) =>
    sisterCalls.startOver(environmentId, masterId).then(
      () => {
        settled();
        done();
        toast("Started over", {
          action: {
            label: "Undo",
            onClick: () => void sisterCalls.restore(environmentId, masterId).then(done, (err: unknown) => toast.error(errorWords(err))),
          },
        });
      },
      () => {
        settled();
        toast.error("Could not start over");
      },
    ),
  );
}

export default SisterFace;

export function SisterFace({ masterId, environmentId, onTold }: SisterFaceProps) {
  const { state, reload, earlier } = useSister(masterId, environmentId);
  const host = useHostLabel(environmentId);
  if (state.phase === "loading") return <SurfaceSkeleton kind="transcript" label="Loading the sister" />;
  if (state.phase === "failed")
    return (
      <div className="flex min-h-0 flex-1 flex-col justify-center">
        <EmptyState title="The sister could not load" line={sisterFailureWords(state.error, host)} action={{ label: "Try again", onClick: reload }} />
      </div>
    );
  return <Loaded view={state.view} masterId={masterId} environmentId={environmentId} onTold={onTold} onEarlier={earlier} onStartedOver={reload} />;
}

/** The face over a view as the host gave it: what the preview draws, and the loaded face. */
export function Loaded({
  view,
  masterId,
  environmentId,
  onTold,
  onEarlier,
  onStartedOver,
}: {
  view: SisterView;
  masterId: string;
  environmentId: string;
  onTold?: () => void;
  /** Ask the host for the page before the oldest shown, and put it in front. */
  onEarlier?: () => Promise<void>;
  onStartedOver?: () => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const last = view.exchanges.at(-1);
  const busy = !!last && (last.state === "queued" || last.state === "reading" || last.state === "answering");
  // Follow the newest words while the reader is at the foot; a reader scrolled up stays where he is, until he asks.
  const pinned = useRef(true);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [last?.id, last?.answer.length, last?.state]);
  // An older page put in front keeps what he was reading where it was.
  const firstId = view.exchanges[0]?.id;
  const heightBefore = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && heightBefore.current !== null) el.scrollTop += el.scrollHeight - heightBefore.current;
    heightBefore.current = null;
  }, [firstId]);
  // An answer on screen is seen: the host keeps the mark so the Sister tab's dot clears on every computer.
  const newestDone = [...view.exchanges].reverse().find((e) => e.state === "done")?.id ?? 0;
  useEffect(() => {
    if (newestDone > view.seenTo) void sisterCalls.seen(environmentId, masterId, newestDone).catch(() => {});
  }, [newestDone, view.seenTo, environmentId, masterId]);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [startingOver, setStartingOver] = useState(false);

  // A master she may not answer for, with nothing asked yet: one state that says why, with no invitation and no field.
  if (view.refusal && view.exchanges.length === 0)
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col justify-center" data-sister-face>
        <EmptyState title="No sister here" line={view.refusal} />
      </div>
    );
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-sister-face>
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-4"
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
      >
        {view.exchanges.length === 0 ? (
          <div className="flex h-full flex-col justify-center">
            <EmptyState title="Ask about this batch" line="Where a thread is at, what landed, what needs you. Asking starts and changes nothing." />
          </div>
        ) : (
          <div className="mx-auto flex max-w-[768px] flex-col gap-4 pt-3 pb-6">
            {(view.more && onEarlier) || !busy ? (
            <div className="-mx-2 flex h-6 items-center justify-between">
              {view.more && onEarlier ? (
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={loadingEarlier}
                  onClick={() => {
                    heightBefore.current = scroller.current?.scrollHeight ?? null;
                    setLoadingEarlier(true);
                    void onEarlier().finally(() => setLoadingEarlier(false));
                  }}
                >
                  <BusyLabel busy={loadingEarlier} label="Earlier answers" align="start" />
                </Button>
              ) : (
                <span />
              )}
              {busy ? null : (
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={startingOver}
                  onClick={() => {
                    setStartingOver(true);
                    startOver(environmentId, masterId, () => onStartedOver?.(), () => setStartingOver(false));
                  }}
                >
                  <BusyLabel busy={startingOver} label="Start over" align="end" />
                </Button>
              )}
            </div>
            ) : null}
            <ol className="flex flex-col gap-8">
              {view.exchanges.map((e) => (
                <Exchange key={e.id} exchange={e} masterId={masterId} onTold={onTold} />
              ))}
            </ol>
          </div>
        )}
      </div>
      <Field
        view={view}
        masterId={masterId}
        environmentId={environmentId}
        busy={busy}
        onAsked={() => {
          // His own question brings the foot back, wherever he had scrolled.
          pinned.current = true;
          const el = scroller.current;
          if (el) el.scrollTop = el.scrollHeight;
        }}
      />
    </div>
  );
}

function Exchange({ exchange: e, masterId, onTold }: { exchange: SisterExchange; masterId: string; onTold?: () => void }) {
  const ended = e.state === "done" || e.state === "stopped" || e.state === "failed";
  return (
    <li className="flex flex-col gap-3" data-exchange={e.id}>
      <div className="flex flex-col gap-0.5">
        <h3 className="text-[15px]/[22px] font-semibold text-pretty text-foreground">{e.question}</h3>
        <p className="text-xs text-muted-foreground tabular-nums">{clockTime(e.askedAt)}</p>
      </div>
      {e.answer ? (
        <LinksOutContext.Provider value={false}>
          <AgentMarkdown text={sisterMarkdown(e.answer)} streaming={e.state === "answering"} />
        </LinksOutContext.Provider>
      ) : !ended ? (
        <Reading exchange={e} />
      ) : null}
      {e.state === "stopped" && !e.answer ? <p className="text-[13px]/[20px] text-muted-foreground">Stopped before she answered.</p> : null}
      {e.state === "failed" ? (
        <p className="text-[13px]/[20px] text-destructive" role="alert">
          {e.error ?? "She could not answer."}
        </p>
      ) : null}
      {ended && (e.sources.length > 0 || e.unknown) ? <Sources exchange={e} /> : null}
      {e.state === "done" && e.answer ? (
        <div className="-ml-2 flex">
          <Button
            variant="ghost"
            size="xs"
            onClick={() => {
              tellMaster(masterId, e.answer);
              onTold?.();
            }}
          >
            <Forward />
            Tell the master
          </Button>
        </div>
      ) : null}
    </li>
  );
}

/** One quiet line where the answer will be: what her newest read is on (said to a screen reader), and the seconds (not). */
function Reading({ exchange: e }: { exchange: SisterExchange }) {
  const since = e.reading?.since ?? e.askedAt;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const seconds = Math.max(0, Math.round((now - since) / 1000));
  const words = e.state === "queued" ? "Waiting to start" : e.reading ? `Reading ${e.reading.name}` : "Reading";
  return (
    <p className="flex items-center gap-2 text-[13px]/[20px] text-muted-foreground">
      <WorkingMark />
      <span className="min-w-0 truncate" aria-live="polite">
        {words}
      </span>
      <span className="shrink-0 tabular-nums" aria-hidden>
        {seconds}s
      </span>
    </p>
  );
}

/** What she read, as the host recorded it: a thread opens on press, with its type's glyph. "Looked in" when she could not know. */
function Sources({ exchange: e }: { exchange: SisterExchange }) {
  const open = (s: SisterSource) => {
    if (s.kind === "thread" && !s.id.includes(":")) workOpenPort.get()?.(s.id);
  };
  return (
    <div className="flex flex-wrap items-baseline gap-x-1 text-xs text-muted-foreground" data-sources>
      <span className="shrink-0">{e.unknown ? "Looked in" : "From"}</span>
      {e.sources.map((s, i) => (
        <span key={`${s.kind}:${s.id}`} className="inline-flex items-baseline">
          {s.kind === "thread" ? (
            <Button variant="link" size="xs" className="h-auto gap-1 p-0 text-xs text-muted-foreground hover:text-foreground" onClick={() => open(s)}>
              <TypeGlyph type={(s.type ?? null) as ThreadType | null} className="size-3 shrink-0 self-center" />
              {s.name}
            </Button>
          ) : (
            <span>{s.name}</span>
          )}
          {i < e.sources.length - 1 ? <span aria-hidden>,</span> : null}
        </span>
      ))}
      {e.unknown?.settle ? <span className="basis-full">Would settle it: {e.unknown.settle}</span> : null}
    </div>
  );
}

function Field({ view, masterId, environmentId, busy, onAsked }: { view: SisterView; masterId: string; environmentId: string; busy: boolean; onAsked: () => void }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // A question asked while she answers waits here, and goes the moment she is done: she takes one at a time.
  const [next, setNext] = useState<string | null>(null);
  // The host said she is answering while this window thought her free: the question waits for the next push, the
  // view this one was sent under being the mark (a push makes a new view), so nothing is sent twice at one state.
  const [heldAt, setHeldAt] = useState<SisterView | null>(null);
  const host = useHostLabel(environmentId);
  // Two plain callbacks, never a try with a condition inside: the React Compiler refuses that shape.
  const ask = (question: string) => {
    setSending(true);
    setFailure(null);
    onAsked();
    void sisterCalls.open(environmentId, masterId, question).then(
      () => setSending(false),
      (err: unknown) => {
        setSending(false);
        const words = errorWords(err);
        if (sisterBusy(words)) {
          setHeldAt(view);
          setNext(question);
          return;
        }
        setFailure(sisterFailureWords(words, host));
        setText((now) => now || question);
      },
    );
  };
  useEffect(() => {
    if (busy || sending || next === null || heldAt === view) return;
    const question = next;
    setNext(null);
    ask(question);
  });
  if (view.refusal)
    return (
      <div className="shrink-0 px-4 pt-3 pb-3">
        <p className="mx-auto max-w-[768px] text-xs text-muted-foreground">{view.refusal}</p>
      </div>
    );
  const submit = () => {
    const question = text.trim();
    if (!question || sending) return;
    setText("");
    if (busy) setNext(question);
    else ask(question);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };
  return (
    <div className="shrink-0 px-4 pt-3 pb-3">
      <div className="mx-auto flex max-w-[768px] flex-col gap-1">
        {failure ? (
          <p className="px-1.5 text-xs text-destructive" role="alert">
            {failure}
          </p>
        ) : null}
        {next !== null ? (
          <div className="flex min-w-0 items-center gap-2 px-1.5 text-xs text-muted-foreground" data-next>
            <span className="shrink-0">Next</span>
            <span className="min-w-0 flex-1 truncate text-foreground">{next}</span>
            <Button variant="ghost" size="icon-xs" aria-label="Do not ask it" onClick={() => setNext(null)}>
              <X />
            </Button>
          </div>
        ) : null}
        {/* The field's ring at the box's edge when the field holds the keyboard (`focus-field`), as Work's message
            composer draws it; a button inside keeps its own ring. */}
        <div className={cn("focus-field flex items-end gap-2 rounded-xl px-1.5 py-2 [&:focus-within:not(:has(textarea:focus))]:border-border [&:focus-within:not(:has(textarea:focus))]:shadow-none", COMPOSER_SURFACE)}>
          <textarea
            aria-label="Ask the sister"
            placeholder={busy ? "Ask next" : "Ask about this batch"}
            value={text}
            rows={1}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            maxLength={SISTER_QUESTION_MAX}
            className="field-sizing-content max-h-40 min-h-7 min-w-0 flex-1 resize-none bg-transparent px-1.5 py-[3px] text-[14px]/[22px] outline-none placeholder:text-muted-foreground"
          />
          {busy && !text.trim() ? (
            <Button size="icon-sm" rounded aria-label="Stop" onClick={() => void sisterCalls.stop(environmentId, masterId).catch(() => {})}>
              <Square />
            </Button>
          ) : (
            <Button size="icon-sm" rounded aria-label={busy ? "Ask next" : "Ask"} disabled={!text.trim() || sending} onClick={submit}>
              <ArrowUp />
            </Button>
          )}
        </div>
        <div className="flex h-6 items-center justify-between gap-2 px-1.5 text-xs text-muted-foreground">
          <span className="flex shrink-0 items-center gap-1.5">
            <Lock className="size-3.5 shrink-0" />
            <span>Answers only</span>
          </span>
          <ModelPick view={view} masterId={masterId} environmentId={environmentId} />
        </div>
      </div>
    </div>
  );
}

/** Her model: the model's name first, so a narrow pane keeps it; "the master's" when it follows the master. */
function ModelPick({ view, masterId, environmentId }: { view: SisterView; masterId: string; environmentId: string }) {
  const [pick, setPick] = useState<SisterPick>(view.pick);
  const models = visibleModels("claude");
  const runsOnLabel = models.find((m) => m.id === view.runsOn.model)?.label ?? view.runsOn.model;
  const value = pick.same ? SAME : pick.model;
  const options = [{ value: SAME, label: view.pick.same ? `${runsOnLabel}, the master's` : "The master's" }, ...models.map((m) => ({ value: m.id, label: m.label }))];
  return (
    <ChoiceSelect
      label="Her model"
      size="sm"
      value={value}
      options={options}
      className="h-6 min-w-0 max-w-[16rem] shrink border-0 bg-transparent px-1.5 text-xs text-muted-foreground shadow-none"
      onChange={(chosenValue) => {
        const was = pick;
        const chosen: SisterPick = chosenValue === SAME ? { same: true } : { same: false, model: chosenValue };
        setPick(chosen);
        void sisterCalls.model(environmentId, masterId, chosen).catch(() => setPick(was));
      }}
    />
  );
}
