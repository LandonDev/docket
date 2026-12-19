import type { SisterExchange, SisterView } from "@shared/contract-sister";
import { visibleModels } from "@shared/catalog";
import type { SisterPick, SisterSource } from "@shared/sister";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { ArrowUp, Forward, Lock, Square } from "../../../chrome/icons";
import { ChoiceSelect } from "../../../components/choice-select";
import { Button } from "../../../components/ui/button";
import { Textarea } from "../../../components/ui/textarea";
import { WorkingMark } from "../../../components/ui/working-mark";
import { clockTime } from "../../../lib/duration";
import { workOpenPort } from "../../../lib/workSwitch";
import { AgentMarkdown } from "../../../surfaces/AgentMarkdown";
import { EmptyState, SurfaceSkeleton } from "../../../surfaces/SurfaceSkeleton";
import { sisterCalls, useSister } from "./client";
import { sisterMarkdown } from "./markdown";
import { tellMaster } from "./tell";

/**
 * The master's sister, her first plain face (docs/agents/sister.md): his questions and her answers in the 768px
 * column, what she read under each answer, one line while she reads, and her own field docked at the foot with
 * "Answers only" and her model. She starts and changes nothing; Tell the master puts her answer in the master's
 * field for him to send. The answer page of look B (sections, the list of questions, Keep, Update) is slice S4.
 */
export type SisterFaceProps = { masterId: string; environmentId: string; onTold?: () => void };

const SAME = "same";

export default SisterFace;

export function SisterFace({ masterId, environmentId, onTold }: SisterFaceProps) {
  const { state, reload } = useSister(masterId, environmentId);
  if (state.phase === "loading") return <SurfaceSkeleton kind="transcript" label="Loading the sister" />;
  if (state.phase === "failed")
    return (
      <div className="flex min-h-0 flex-1 flex-col justify-center">
        <EmptyState title="The sister could not load" line={state.error} action={{ label: "Try again", onClick: reload }} />
      </div>
    );
  return <Loaded view={state.view} masterId={masterId} environmentId={environmentId} onTold={onTold} />;
}

/** The face over a view as the host gave it: what the preview draws, and the loaded face. */
export function Loaded({ view, masterId, environmentId, onTold }: { view: SisterView; masterId: string; environmentId: string; onTold?: () => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const last = view.exchanges.at(-1);
  const busy = !!last && (last.state === "queued" || last.state === "reading" || last.state === "answering");
  // Follow the newest words while the reader is at the foot; a reader scrolled up stays where he is.
  const pinned = useRef(true);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [last?.id, last?.answer.length, last?.state]);
  // An answer on screen is seen: the host keeps the mark so the Sister tab's dot clears on every computer.
  const newestDone = [...view.exchanges].reverse().find((e) => e.state === "done")?.id ?? 0;
  useEffect(() => {
    if (newestDone > view.seenTo) void sisterCalls.seen(environmentId, masterId, newestDone).catch(() => {});
  }, [newestDone, view.seenTo, environmentId, masterId]);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-sister-face>
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto px-4"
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
          <ol className="mx-auto flex max-w-[768px] flex-col gap-8 py-4">
            {view.exchanges.map((e) => (
              <Exchange key={e.id} exchange={e} masterId={masterId} onTold={onTold} />
            ))}
          </ol>
        )}
      </div>
      <Field view={view} masterId={masterId} environmentId={environmentId} busy={busy} />
    </div>
  );
}

function Exchange({ exchange: e, masterId, onTold }: { exchange: SisterExchange; masterId: string; onTold?: () => void }) {
  const ended = e.state === "done" || e.state === "stopped" || e.state === "failed";
  return (
    <li className="flex flex-col gap-3" data-exchange={e.id}>
      <div className="flex flex-col gap-0.5">
        <p className="text-[14px]/[22px] font-medium text-pretty text-foreground">{e.question}</p>
        <p className="text-[12px]/[16px] text-muted-foreground tabular-nums">{clockTime(e.askedAt)}</p>
      </div>
      {e.answer ? (
        <AgentMarkdown text={sisterMarkdown(e.answer)} streaming={e.state === "answering"} />
      ) : !ended ? (
        <Reading exchange={e} />
      ) : null}
      {e.state === "stopped" && !e.answer ? <p className="text-[13px]/[20px] text-muted-foreground">Stopped before she answered.</p> : null}
      {e.state === "failed" ? <p className="text-[13px]/[20px] text-destructive" role="alert">{e.error ?? "She could not answer."}</p> : null}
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

/** One quiet line where the answer will be: what her newest read is on, and the seconds. */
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
    <p className="flex items-center gap-2 text-[13px]/[20px] text-muted-foreground" aria-live="polite">
      <WorkingMark />
      <span className="min-w-0 truncate">{words}</span>
      <span className="shrink-0 tabular-nums">{seconds}s</span>
    </p>
  );
}

/** What she read, as the host recorded it: each opens where a press can. "Looked in" when she could not know. */
function Sources({ exchange: e }: { exchange: SisterExchange }) {
  const open = (s: SisterSource) => {
    if (s.kind === "thread" && !s.id.includes(":")) workOpenPort.get()?.(s.id);
  };
  return (
    <div className="flex flex-wrap items-baseline gap-x-1 text-[12px]/[16px] text-muted-foreground" data-sources>
      <span className="shrink-0">{e.unknown ? "Looked in" : "From"}</span>
      {e.sources.map((s, i) => (
        <span key={`${s.kind}:${s.id}`} className="inline-flex items-baseline">
          {s.kind === "thread" ? (
            <Button variant="link" size="xs" className="h-auto p-0 text-[12px]/[16px] text-muted-foreground hover:text-foreground" onClick={() => open(s)}>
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

function Field({ view, masterId, environmentId, busy }: { view: SisterView; masterId: string; environmentId: string; busy: boolean }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  if (view.refusal)
    return (
      <div className="shrink-0 px-4 pb-3">
        <p className="mx-auto max-w-[768px] text-[12px]/[16px] text-muted-foreground">{view.refusal}</p>
      </div>
    );
  const send = async () => {
    const question = text.trim();
    if (!question || sending || busy) return;
    setSending(true);
    setFailure(null);
    try {
      await sisterCalls.open(environmentId, masterId, question);
      setText("");
    } catch (err) {
      setFailure(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };
  return (
    <div className="shrink-0 px-4 pb-3">
      <div className="mx-auto flex max-w-[768px] flex-col gap-1">
        {failure ? (
          <p className="text-[12px]/[16px] text-destructive" role="alert">
            {failure}
          </p>
        ) : null}
        <div className="flex items-end gap-2 rounded-xl border border-input px-1.5 py-2 focus-within:border-ring">
          <Textarea
            aria-label="Ask the sister"
            placeholder="Ask about this batch"
            value={text}
            rows={1}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            className="max-h-40 min-h-7 flex-1 resize-none border-0 bg-transparent px-1.5 py-1 text-[14px]/[22px] focus-visible:ring-0"
          />
          {busy ? (
            <Button size="icon-sm" rounded aria-label="Stop" onClick={() => void sisterCalls.stop(environmentId, masterId).catch(() => {})}>
              <Square />
            </Button>
          ) : (
            <Button size="icon-sm" rounded aria-label="Ask" disabled={!text.trim() || sending} onClick={() => void send()}>
              <ArrowUp />
            </Button>
          )}
        </div>
        <div className="flex h-6 items-center justify-between gap-2 px-1.5 text-[12px] text-muted-foreground">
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

/** Her model: "Same as the master" first, naming what that is now, then each Claude model by name. */
function ModelPick({ view, masterId, environmentId }: { view: SisterView; masterId: string; environmentId: string }) {
  const [pick, setPick] = useState<SisterPick>(view.pick);
  const models = visibleModels("claude");
  const runsOnLabel = models.find((m) => m.id === view.runsOn.model)?.label ?? view.runsOn.model;
  const value = pick.same ? SAME : pick.model;
  const options = [{ value: SAME, label: view.pick.same ? `Same as the master (${runsOnLabel})` : "Same as the master" }, ...models.map((m) => ({ value: m.id, label: m.label }))];
  return (
    <ChoiceSelect
      label="Her model"
      size="sm"
      value={value}
      options={options}
      className="h-6 min-w-0 max-w-[16rem] shrink border-0 bg-transparent px-1.5 text-[12px] text-muted-foreground shadow-none"
      onChange={(next) => {
        const was = pick;
        const chosen: SisterPick = next === SAME ? { same: true } : { same: false, model: next };
        setPick(chosen);
        void sisterCalls.model(environmentId, masterId, chosen).catch(() => setPick(was));
      }}
    />
  );
}
