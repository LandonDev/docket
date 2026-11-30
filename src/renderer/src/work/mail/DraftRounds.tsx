import { Component, useEffect, useState, type ReactNode } from "react";
import { useConvex } from "convex/react";
import { makeFunctionReference, type FunctionReference } from "convex/server";
import { ChevronDown } from "../../chrome/icons";
import { Modal, ModalBody } from "../../chrome/Modal";
import { DialogFooter } from "../../chrome/ConfirmDialog";
import { Button } from "../../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { loadToast } from "../../components/ui/toaster";
import { dayTime } from "../../lib/duration";
import { useMailKit } from "work-kit/mail";
import { Runs } from "./runs";
import { roundAuthor, roundChanges, showsRounds, sidesOf, type PeopleChange, type Pick, type Round, type RoundWords } from "./rounds";

/**
 * A draft's rounds in its head (docs/agents/work-mail.md "Rounds"), the same under Mail → Drafts and beside a chat:
 * a menu of every time an agent wrote it, newest first, and the changes of the one he picks in a dialog. Reading
 * changes nothing; Restore, and Take or Leave on a rewrite that waits, are his presses alone.
 */

const ROUNDS = makeFunctionReference<"query", { id: string }, Round[]>("compose:rounds");
type Words = RoundWords & { threadId?: string };
const GET = makeFunctionReference<"query", { id: string }, { row: { proposed?: { at: number }; message: Words } } | null>("compose:get");
const RESTORE = makeFunctionReference<"mutation", { id: string; n: number }, number>("compose:restoreRound");
const SETTLE = makeFunctionReference<"mutation", { id: string; take: boolean }, boolean>("compose:settleProposal");

/** A live read that never throws into the draft: a LifeOS without rounds yet, or a refused read, answers null. */
function useSoftQuery<T>(ref: FunctionReference<"query", "public", { id: string }, T>, id: string): T | null | undefined {
  const convex = useConvex();
  const [value, setValue] = useState<T | null | undefined>(undefined);
  useEffect(() => {
    const watch = convex.watchQuery(ref, { id });
    const read = (): void => {
      try {
        const now = watch.localQueryResult();
        if (now !== undefined) setValue(now);
      } catch {
        setValue(null);
      }
    };
    read();
    return watch.onUpdate(read);
  }, [convex, ref, id]);
  return value;
}

type Namer = (thread: { host: string; threadId: string }) => string | null;
/** A round's thread by the name the draft's head gives it (the kit's `originLabel`). */
function useThreadName(): Namer {
  const { originLabel } = useMailKit();
  return ({ host, threadId }) => originLabel?.({ origin: { app: "tempcode", host, threadId } })?.name ?? null;
}

/**
 * The rounds in a draft's head, held apart from the composer: a part of them that throws (no LifeOS client above,
 * a round LifeOS cannot give) draws nothing, and the draft stays editable.
 */
export function DraftRounds({ id }: { id: string }) {
  return (
    <Quiet>
      <RoundsMenu id={id} />
    </Quiet>
  );
}

class Quiet extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

function RoundsMenu({ id }: { id: string }) {
  const threadName = useThreadName();
  const rounds = useSoftQuery(ROUNDS, id);
  // The draft as LifeOS holds it now, his saved edits too, and the rewrite waiting in it.
  const row = useSoftQuery(GET, id)?.row ?? null;
  const waiting = row?.proposed ?? null;
  const [pick, setPick] = useState<Pick | null>(null);
  const message = row?.message;
  const live: RoundWords | null = message ? { subject: message.subject, to: message.to, cc: message.cc ?? [], text: message.text } : null;
  if (!rounds || !live || !showsRounds(rounds, live)) return null;
  const newest = rounds[0];
  // A rewrite waits while LifeOS holds it on the draft: the newest round, a proposal, written when the draft's proposal was.
  const waitingRound = newest?.kind === "proposal" && waiting && waiting.at >= newest.at ? newest.n : null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="xs" className="gap-1 text-muted-foreground tabular-nums" />}>
          Round {newest?.n}
          <ChevronDown className="size-3" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-max max-w-80 min-w-56">
          {rounds.map((round) => (
            <DropdownMenuItem key={round.n} onClick={() => setPick({ round: round.n })}>
              <span className="min-w-0 flex-1 truncate">
                Round {round.n}
                <span className="text-muted-foreground"> · {round.n === waitingRound ? "Waiting for you" : roundAuthor(round.by, threadName)}</span>
              </span>
              <span className="shrink-0 ps-3 text-xs text-muted-foreground tabular-nums">{dayTime(round.at)}</span>
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setPick({ sinceFirst: true })}>Compare with the first draft</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {pick ? <RoundDialog id={id} pick={pick} rounds={rounds} live={live} waitingRound={waitingRound} onClose={() => setPick(null)} /> : null}
    </>
  );
}

function RoundDialog({ id, pick, rounds, live, waitingRound, onClose }: { id: string; pick: Pick; rounds: Round[]; live: RoundWords; waitingRound: number | null; onClose(): void }) {
  const convex = useConvex();
  const threadName = useThreadName();
  const [busy, setBusy] = useState(false);
  const sides = sidesOf(pick, rounds, live);
  if (!sides) return null;
  const { before, after, round } = sides;
  const changes = roundChanges(before, after);
  const nothing = !!before && !Object.values(changes).some(Boolean);
  const title = round ? `Round ${round.n}` : "Since the first draft";
  const line = round ? `${round.n === waitingRound ? "A rewrite waiting for you" : roundAuthor(round.by, threadName)} · ${dayTime(round.at)}` : `Round ${rounds.at(-1)?.n ?? 1} to the draft as it is now`;
  // Restore puts a round back; the newest round he has not changed since needs none, and a waiting rewrite is taken or left.
  const restorable = !!round && round.n !== waitingRound && !roundIsLive(round, live);
  const run = async (write: () => Promise<unknown>, failed: string): Promise<void> => {
    setBusy(true);
    try {
      await write();
      onClose();
    } catch (error) {
      setBusy(false);
      const toast = await loadToast();
      toast.error(failed, { description: error instanceof Error ? error.message.replace(/^.*ConvexError:\s*/s, "") : undefined });
    }
  };
  return (
    <Modal title={title} description={line} size="md" busy={busy} onClose={onClose}>
      <ModalBody className="gap-3">
        <Fields changes={changes} />
        {changes.subject ? (
          <p className="text-sm leading-[22px] font-semibold text-balance">
            <Runs ops={changes.subject} />
          </p>
        ) : null}
        {nothing ? (
          <p className="text-sm leading-[22px] text-muted-foreground">No change to the words or who it goes to.</p>
        ) : (
          <div className="text-sm leading-[22px] break-words whitespace-pre-wrap select-text">{changes.body ? <Runs ops={changes.body} /> : after.text.trim()}</div>
        )}
      </ModalBody>
      {round?.n === waitingRound ? (
        <DialogFooter busy={busy}>
          <Button variant="secondary" disabled={busy} onClick={() => void run(() => convex.mutation(SETTLE, { id, take: false }), "The rewrite could not be dropped")}>
            Leave it
          </Button>
          <Button disabled={busy} onClick={() => void run(() => convex.mutation(SETTLE, { id, take: true }), "The rewrite could not be taken")}>
            Take rewrite
          </Button>
        </DialogFooter>
      ) : restorable && round ? (
        <DialogFooter busy={busy}>
          <Button variant="secondary" disabled={busy} onClick={() => void run(() => convex.mutation(RESTORE, { id, n: round.n }), "The round could not be restored")}>
            Restore this round
          </Button>
        </DialogFooter>
      ) : null}
    </Modal>
  );
}

const roundIsLive = (round: Round, live: RoundWords): boolean => !Object.values(roundChanges(round, live)).some(Boolean);

/** To and Cc, named only where they changed: who joined and who left. */
function Fields({ changes }: { changes: { to: PeopleChange | null; cc: PeopleChange | null } }) {
  const rows = (["to", "cc"] as const).flatMap((field) => {
    const change = changes[field];
    return change ? [{ field, change }] : [];
  });
  if (!rows.length) return null;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs leading-5">
      {rows.map(({ field, change }) => (
        <div key={field} className="contents">
          <dt className="text-muted-foreground">{field === "to" ? "To" : "Cc"}</dt>
          <dd className="min-w-0">
            {change.added.length ? <span className="rounded-[2px] bg-(--add-bg) box-decoration-clone">{names(change.added)}</span> : null}
            {change.added.length && change.removed.length ? " " : null}
            {change.removed.length ? <span className="rounded-[2px] bg-(--del-bg) text-(--soft-foreground) line-through box-decoration-clone">{names(change.removed)}</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const names = (people: readonly { name?: string | undefined; address: string }[]): string => people.map((p) => p.name?.trim() || p.address).join(", ");
