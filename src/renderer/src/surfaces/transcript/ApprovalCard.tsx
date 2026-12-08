// A9 (notices): the approval under an action row.
import { useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { loadToast } from "../../components/ui/toaster";
import { StatusMark } from "../../components/ui/status";
import { Outbox } from "../../chrome/icons";
import { shell } from "../../stores/shell";
import { wantOutbox } from "../../lib/outboxWant";
import { useTranscriptHost, useTranscriptSession } from "../transcriptSession";
import type { ApprovalDecision } from "../../lib/harness";
import { cn } from "../../lib/cn";
import { registerToastSeat } from "../../lib/toastAnchor";
import { registry, useHostHeld } from "../../lib/connection";
import { approveElsewhere, useLinkMay } from "../../lib/linkMayCore";
import { HeldTip } from "../../components/heldTip";
import { type Block } from "../../lib/session";
import { dialogsChunk } from "../chunks";

const KeyAskDialog = dialogsChunk.surface("KeyAskDialog");
const CodeAskDialog = dialogsChunk.surface("CodeAskDialog");

type Approval = NonNullable<Block["approval"]>;

/** The two buttons' words: Allow and Deny, Run now and Skip for a
 *  computer step that waited for the Mac to be free, Enter key… for a
 *  thread's addon_key card, or Enter code… for a computer code card. */
export function choiceWords(approval: Approval): { allow: string; deny: string } {
  if (approval.choices === "run-skip") return { allow: "Run now", deny: "Skip" };
  if (approval.code) return { allow: "Enter code…", deny: "Deny" };
  return approval.key ? { allow: "Enter key…", deny: "Deny" } : { allow: "Allow", deny: "Deny" };
}

/** The decided approval's one line. An automatic denial is a timeout or a
 *  person's Stop, and the event does not say which, so the line says neither. */
export function decidedLine(approval: Approval): string {
  // a code card that went without his code lapsed (the field went, the turn stopped): no longer waiting, as B3's cards
  if (approval.code) return approval.decided === "allow" ? "Code entered" : approval.auto ? "No longer waiting" : "Denied";
  const runSkip = approval.choices === "run-skip";
  if (approval.decided === "allow") return runSkip ? "Ran now" : "Allowed";
  if (runSkip) return approval.auto ? "Skipped automatically" : "Skipped";
  return approval.auto ? "Denied automatically" : "Denied";
}

/** A Work thread's call the host held for the owner's press ("Held as item 12: Send to Dana Lee: Re: budget. It waits…",
 *  work/outbox/words.ts): the act in his words; null for any other result. */
export function heldOf(block: Pick<Block, "tool" | "approval">): { n: number; act: string } | null {
  const text = block.tool?.detail;
  // Only a call the hold answers (an add-on's tool, the bridge's addon_call, a computer step): a shell echoing the words draws nothing.
  if (!text || block.approval || !/^(mcp__|addon_call$|computer_)/.test(block.tool?.name ?? "")) return null;
  const match = /Held as item (\d+): ([\s\S]+?)\. It waits for the owner's press\./.exec(text);
  return match ? { n: Number(match[1]), act: match[2]!.trim() } : null;
}

/**
 * A Work thread's held call, as one quiet line in the call's place (docs/DESIGN.md
 * "Held is not Needs you", "A thread's head"): the Outbox glyph in the row's glyph
 * column, "Held" then the act in his words, all muted, since the thread's head
 * says what waits; it opens the Outbox on that item (its host's number, the
 * thread's host). Never amber, never a card: the turn went on.
 */
function HeldLine({ n, act }: { n: number; act: string }) {
  const host = useTranscriptHost();
  return (
    // A transcript line, drawn on the one Button: it lifts its words on hover and focus, with no fill and no press.
    <Button
      variant="ghost"
      data-slot="held"
      onClick={() => {
        if (host) wantOutbox({ environmentId: host, n });
        shell.openOutbox();
      }}
      className="h-auto min-h-7 in-data-[table]:min-h-8 w-full min-w-0 justify-start gap-2 rounded-md px-0 in-data-[table]:px-3 text-left font-sans font-normal text-muted-foreground hover:bg-transparent hover:text-foreground focus-visible:text-foreground active:bg-transparent"
    >
      <span className="flex w-3.5 shrink-0 justify-center">
        <Outbox className="size-3.5" />
      </span>
      <span className="min-w-0 truncate">
        Held {act}
      </span>
    </Button>
  );
}

/**
 * An approval, under the action row that already says what it asks (the
 * command, the path). Undecided: one 28px line, the amber mark in the row's
 * glyph column and Allow and Deny (Run now and Skip for a computer step
 * waiting for the Mac) where the row's words start. Decided: the
 * verdict, one muted line at the words, fading in when the decision lands on
 * screen (a verdict that mounts decided just shows). Not a bordered card.
 * In a table: the waiting row is 40px, 6px round the buttons, so their drop
 * clears the table's clipped frame; the mark at its 12px inset; the verdict
 * a 32px row at 34px. The amber mark is drawn here alone: the call's row
 * above keeps its tool icon while this line asks.
 * Waiting, it seats the toast stack above itself (`registerToastSeat`), so
 * another thread's toast never covers Allow and Deny.
 * A click draws the verdict at once, before the host's decided row comes
 * back, so a second click can send nothing more; a decision the host never
 * took puts the buttons back and says so in a toast.
 */
export function ApprovalCard({
  block,
  onApproval,
}: {
  block: Block;
  onApproval?: (requestId: string | number, decision: ApprovalDecision) => void | Promise<unknown>;
}) {
  const approval = block.approval;
  // Seen waiting on this mount: only then is the verdict news worth a fade.
  const sawWaiting = useRef(!!approval && !approval.decided);
  const [sent, setSent] = useState<ApprovalDecision | null>(null);
  if (!approval) {
    const held = heldOf(block);
    return held ? <HeldLine n={held.n} act={held.act} /> : null;
  }
  const decide = (decision: ApprovalDecision) => {
    if (sent) return;
    setSent(decision);
    const delivered = onApproval?.(approval.requestId, decision);
    void Promise.resolve(delivered).catch(() => {
      setSent(null);
      void loadToast().then((toast) => toast.error("Couldn't send the decision"));
    });
  };
  if (approval.decided || sent) {
    return (
      <div
        data-slot="approval"
        className={cn(
          "flex min-h-7 in-data-[table]:min-h-8 items-center pl-5.5 in-data-[table]:pl-8.5 font-sans text-[13px] leading-5 text-muted-foreground",
          sawWaiting.current && "animate-in fade-in-0 duration-(--dur-fast) ease-(--ease-out)",
        )}
      >
        {approval.decided ? decidedLine(approval) : decidedLine({ ...approval, decided: sent ?? undefined })}
      </div>
    );
  }
  return (
    <div ref={registerToastSeat} data-toast-seat="" data-slot="approval" className="flex min-h-7 in-data-[table]:min-h-8 min-w-0 items-center gap-2 in-data-[table]:px-3 in-data-[table]:py-1.5 font-sans">
      {/* On the first line's 28px axis, so who can answer may wrap under it (S F3.1, round 4). */}
      <span data-approval-mark className="flex h-7 w-3.5 shrink-0 items-center justify-center self-start">
        <StatusMark state="waiting" word={false} />
      </span>
      <WaitingChoices
        words={choiceWords(approval)}
        keyAsk={approval.key}
        codeAsk={approval.code ? { requestId: String(approval.requestId), ask: approval.code } : undefined}
        decide={decide}
        given={() => setSent("allow")}
      />
    </div>
  );
}

/**
 * The waiting approval's two presses. The host's link and the key are read here, in the waiting branch alone, so
 * a settled row under every action row subscribes to nothing (D5, transcript-09). While the host is away both are
 * held, the host's state their tooltip; a key that may not approve gets who can, in the buttons' place. An addon_key
 * card's first press opens the key's dialog, which saves the value into the grant and only then allows.
 */
function WaitingChoices({
  words,
  keyAsk,
  codeAsk,
  decide,
  given,
}: {
  words: { allow: string; deny: string };
  keyAsk?: Approval["key"];
  /** A code card: the first press opens the code's dialog, which sends it to the host; the host's row settles the card. */
  codeAsk?: { requestId: string; ask: NonNullable<Approval["code"]> };
  decide: (decision: ApprovalDecision) => void;
  given: () => void;
}) {
  const host = useTranscriptHost();
  const sessionId = useTranscriptSession();
  const held = useHostHeld(host);
  const may = useLinkMay(host ?? "", "session.approve");
  const [asking, setAsking] = useState(false);
  if (!may) return <span data-approve-elsewhere className="min-w-0 py-1 text-[13px] leading-5 text-pretty text-muted-foreground">{approveElsewhere(registry.environment(host ?? "")?.name ?? host ?? "")}</span>;
  const dialogAsk = !!keyAsk || !!codeAsk;
  const link = dialogAsk && host ? registry.link(host) : undefined;
  const buttons = (
    <>
      <Button size="sm" disabled={!!held || (dialogAsk && !link)} {...(dialogAsk ? dialogsChunk.intent : {})} onClick={() => (dialogAsk ? setAsking(true) : decide("allow"))}>
        {words.allow}
      </Button>
      <Button size="sm" variant="secondary" disabled={!!held} onClick={() => decide("deny")}>
        {words.deny}
      </Button>
    </>
  );
  const dialog = !asking || !link ? null : keyAsk ? (
    <KeyAskDialog link={link} ask={keyAsk} onSaved={() => decide("allow")} onClose={() => setAsking(false)} />
  ) : codeAsk && host && sessionId ? (
    <CodeAskDialog
      host={host}
      give={(code) => link.request("computer.code", { sessionId, requestId: codeAsk.requestId, code })}
      ask={codeAsk.ask}
      onGiven={given}
      onClose={() => setAsking(false)}
    />
  ) : null;
  // Held, the pair shares one tooltip: a disabled button takes no pointer, so the wrapper takes the hover.
  return held ? (
    <HeldTip held={held}>
      <span className="flex items-center gap-2">{buttons}</span>
    </HeldTip>
  ) : (
    <>
      {buttons}
      {dialog}
    </>
  );
}
