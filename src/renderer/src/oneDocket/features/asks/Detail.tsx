import { useState } from "react";
import type { Ask, AskStep } from "@shared/askList";
import { Pencil, X } from "../../../chrome/icons";
import { IconButton } from "../../../chrome/TitleBar";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { StatusMark } from "../../../components/ui/status";
import { AskMark, type AskParts } from "./Rows";
import { proposalWords, stateDetail, whenWords } from "./words";

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-xs/7 text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  );
}

const BUBBLE = "w-fit max-w-full rounded-xl bg-card px-3 py-2 text-[13px]/5 text-pretty whitespace-pre-line [overflow-wrap:anywhere]";

function Step({ step, now, parts, onThread }: { step: AskStep; now: number; parts: AskParts; onThread: (ask: NonNullable<Ask["thread"]>) => void }) {
  const at = whenWords(step.at, now);
  if (step.kind === "shipped") return <li><StatusMark state="done" word="Shipped" detail={step.release ? `in ${step.release}, ${at}` : at} /></li>;
  if (step.kind === "dropped") return <li><StatusMark state="stopped" word="Dropped" detail={step.why ? `${step.why}, ${at}` : at} /></li>;
  if (step.kind === "wrong") {
    return (
      <li className="flex flex-col items-start gap-1">
        <StatusMark state="failed" word="Still wrong" detail={at} />
        {step.said ? <p className={BUBBLE}>{step.said}</p> : null}
      </li>
    );
  }
  const thread = step.thread;
  return (
    <li className="flex flex-col items-start gap-1">
      <div className="flex max-w-full min-w-0 items-baseline gap-1 text-xs text-muted-foreground">
        <span className="shrink-0 tabular-nums">{thread?.title ? `${at}, to` : at}</span>
        {thread?.title ? (
          <Button variant="link" size="xs" className="h-4 min-w-0 shrink px-0 font-normal" onClick={() => onThread(thread)}>
            <span className="truncate">{thread.title}</span>
          </Button>
        ) : null}
      </div>
      {step.picture ? <div className="w-64 max-w-full overflow-hidden rounded-md">{parts.picture(step.picture, "What you pointed at", false)}</div> : null}
      <p className={BUBBLE}>{step.said}</p>
    </li>
  );
}

/**
 * One ask, opened: his words, where it stands, the picture that proves it, the thread that has it, the review,
 * and every time he said it. Still wrong reopens it in one press; the field that follows takes what is wrong.
 */
export function AskDetail({ ask, all, now, parts, mayPress, onThread, onWrong, onNote, onEdit, onClose, onProposal }: {
  ask: Ask;
  all: boolean;
  now: number;
  parts: AskParts;
  /** This window may change the list (his own). */
  mayPress: boolean;
  onThread: (thread: NonNullable<Ask["thread"]>) => void;
  onWrong: (ask: Ask) => void;
  onNote: (ask: Ask, said: string) => Promise<void>;
  onEdit: (ask: Ask) => void;
  /** Close the pane beside the list; a narrow window has its return line instead. */
  onClose: () => void;
  /** His yes or no to a thread's proposal to drop it. */
  onProposal: (ask: Ask, drop: boolean) => void;
}) {
  const [said, setSaid] = useState("");
  const [sending, setSending] = useState(false);
  // The field stands while his last word on the ask is a press with nothing typed yet.
  const last = ask.steps.at(-1);
  const awaits = last?.kind === "wrong" && !last.said;
  const proof = ask.picture?.kind === "proof" ? ask.picture : undefined;
  const place = ask.place;
  // A send that failed keeps his words in the field (the caller has said why).
  const send = () => {
    const words = said.trim();
    if (!words || sending) return;
    setSending(true);
    void onNote(ask, words).then(
      () => {
        setSaid("");
        setSending(false);
      },
      () => setSending(false),
    );
  };
  return (
    <article className="flex min-w-0 flex-col gap-5">
      <header className="flex flex-col gap-2">
        <div className="flex items-start gap-2">
          <h3 className="min-w-0 flex-1 text-base/6 font-semibold tracking-[-0.01em] text-pretty [overflow-wrap:anywhere]">{ask.words}</h3>
          <div className="-me-1.5 flex shrink-0 items-center gap-1">
            {mayPress && (
              <IconButton label="Edit ask…" onClick={() => onEdit(ask)}>
                <Pencil />
              </IconButton>
            )}
            <span className="max-[760px]:hidden">
              <IconButton label="Close" onClick={onClose}>
                <X />
              </IconButton>
            </span>
          </div>
        </div>
        <div className="flex min-h-7 items-center gap-2">
          <AskMark ask={ask} detail={ask.proposal ? undefined : stateDetail(ask)} className="text-[13px]" />
          {ask.state === "shipped" && mayPress && (
            <Button size="sm" variant="secondary" className="ms-auto shrink-0" onClick={() => onWrong(ask)}>
              Still wrong
            </Button>
          )}
        </div>
        {ask.proposal ? (
          <div className="flex flex-col gap-2 border-t border-border pt-3">
            <div className="flex flex-col gap-0.5 [overflow-wrap:anywhere]">
              <p className="font-medium text-warning">{proposalWords(ask.proposal)}</p>
              {ask.proposal.why ? <p className="text-pretty text-muted-foreground">{ask.proposal.why}</p> : null}
            </div>
            {mayPress && (
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" onClick={() => onProposal(ask, true)}>
                  Drop
                </Button>
                <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => onProposal(ask, false)}>
                  Keep
                </Button>
              </div>
            )}
          </div>
        ) : null}
        {awaits && mayPress && (
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              send();
            }}
          >
            <Input autoFocus aria-label="What is still wrong" placeholder="Say what is still wrong" value={said} onChange={(event) => setSaid(event.target.value)} />
            <Button type="submit" variant="secondary" disabled={!said.trim() || sending}>
              Send
            </Button>
          </form>
        )}
      </header>
      {proof ? <div className="overflow-hidden rounded-lg">{parts.picture(proof, ask.words, false)}</div> : null}
      <dl className="grid grid-cols-[4.75rem_minmax(0,1fr)] gap-x-2 gap-y-1">
        {ask.thread ? (
          <Fact label="Thread">
            <Button variant="ghost" size="sm" className="-ms-2.5 max-w-full min-w-0 shrink justify-start font-normal" onClick={() => onThread(ask.thread!)}>
              <span className="truncate">{ask.thread.title || "Untitled thread"}</span>
            </Button>
            {parts.threadState(ask.thread)}
          </Fact>
        ) : null}
        {ask.score !== undefined ? (
          <Fact label="Score">
            {/* A thread gives the score; nothing of the app's review stands behind it. */}
            <span className="leading-7 tabular-nums">{ask.score} of 10, by its thread</span>
          </Fact>
        ) : null}
        {place ? (
          <Fact label={all ? "Workspace" : "Project"}>
            <span className="flex min-h-7 min-w-0 items-center gap-1.5">
              {all && parts.mark(place)}
              <span className="truncate">{all ? [parts.nameOf(place), place.project?.name].filter(Boolean).join(", ") : (place.project?.name ?? parts.nameOf(place))}</span>
            </span>
          </Fact>
        ) : null}
      </dl>
      <section className="flex flex-col gap-3">
        <h4 className="text-xs font-medium text-muted-foreground">You said</h4>
        <ol className="flex flex-col gap-3">
          {ask.steps.map((step, index) => (
            <Step key={index} step={step} now={now} parts={parts} onThread={onThread} />
          ))}
        </ol>
      </section>
    </article>
  );
}
