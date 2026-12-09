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
import { workErrorWords } from "../../lib/workErrorWords";
import { useMailKit } from "work-kit/mail";
import { Runs } from "./runs";
import { roundAuthor, roundChanges, showsRounds, sidesOf, type Pick, type Round, type RoundChanges, type RoundWords } from "./rounds";

/**
 * A draft's rounds in its head (docs/agents/work-mail.md "Rounds"), the same under Mail → Drafts and beside a chat:
 * a menu of every round, newest first, and the changes of the one he picks in a dialog. An agent's edit is already in
 * the draft; reading a round changes nothing, and Restore, his press alone, is the one thing a round offers.
 */

const ROUNDS = makeFunctionReference<"query", { id: string }, Round[]>("compose:rounds");
type Words = Omit<RoundWords, "files"> & { attachments?: readonly { name: string; size?: number }[] };
const GET = makeFunctionReference<"query", { id: string }, { row: { message: Words } } | null>("compose:get");
const RESTORE = makeFunctionReference<"mutation", { id: string; n: number }, number>("compose:restoreRound");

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
  // The draft as LifeOS holds it now, his saved edits too.
  const message = useSoftQuery(GET, id)?.row.message;
  const [pick, setPick] = useState<Pick | null>(null);
  const live: RoundWords | null = message
    ? { subject: message.subject, to: message.to, cc: message.cc ?? [], bcc: message.bcc ?? [], files: (message.attachments ?? []).map(({ name, size }) => ({ name, size })), text: message.text }
    : null;
  if (!rounds || !live || !showsRounds(rounds, live)) return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="xs" className="gap-1 text-muted-foreground tabular-nums" />}>
          Round {rounds[0]?.n}
          <ChevronDown className="size-3" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-max max-w-80 min-w-56">
          {rounds.map((round) => (
            <DropdownMenuItem key={round.n} onClick={() => setPick({ round: round.n })}>
              {/* One comma sentence in one ink (DESIGN "Typography"); the time in its own right-hand column. */}
              <span className="min-w-0 flex-1 truncate">{`Round ${round.n}, ${roundAuthor(round.by, threadName)}`}</span>
              <span className="shrink-0 ps-3 text-xs text-muted-foreground tabular-nums">{dayTime(round.at)}</span>
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setPick({ sinceFirst: true })}>Compare with the first draft</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {pick ? <RoundDialog id={id} pick={pick} rounds={rounds} live={live} onClose={() => setPick(null)} /> : null}
    </>
  );
}

function RoundDialog({ id, pick, rounds, live, onClose }: { id: string; pick: Pick; rounds: Round[]; live: RoundWords; onClose(): void }) {
  const convex = useConvex();
  const threadName = useThreadName();
  const [busy, setBusy] = useState(false);
  const sides = sidesOf(pick, rounds, live);
  if (!sides) return null;
  const { before, after, round } = sides;
  const changes = roundChanges(before, after);
  const nothing = !!before && !Object.values(changes).some(Boolean);
  const title = round ? `Round ${round.n}` : "Since the first draft";
  const line = round ? `${roundAuthor(round.by, threadName)}, ${dayTime(round.at)}` : `Round ${rounds.at(-1)?.n ?? 1} to the draft as it is now`;
  // Restore puts a round back; one the draft already says needs none.
  const restorable = !!round && !roundIsLive(round, live);
  const restore = async (n: number): Promise<void> => {
    setBusy(true);
    try {
      await convex.mutation(RESTORE, { id, n });
      onClose();
    } catch (error) {
      setBusy(false);
      const toast = await loadToast();
      // LifeOS's own refusal, past Convex's wrapping, worded once as every Work error is; a raw one says nothing more.
      const said = error instanceof Error ? error.message.replace(/^.*ConvexError:\s*/s, "") : error;
      toast.error("The round could not be restored", { description: workErrorWords(said) || undefined });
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
          <p className="text-sm leading-[22px] text-muted-foreground">No change to the words, who it goes to or its files.</p>
        ) : (
          <div className="text-sm leading-[22px] break-words whitespace-pre-wrap select-text">{changes.body ? <Runs ops={changes.body} /> : after.text.trim()}</div>
        )}
      </ModalBody>
      {restorable && round ? (
        <DialogFooter busy={busy}>
          <Button variant="secondary" disabled={busy} onClick={() => void restore(round.n)}>
            Restore this round
          </Button>
        </DialogFooter>
      ) : null}
    </Modal>
  );
}

const roundIsLive = (round: Round, live: RoundWords): boolean => !Object.values(roundChanges(round, live)).some(Boolean);

const ADD = "rounded-[2px] bg-(--add-bg) box-decoration-clone";
const DEL = "rounded-[2px] bg-(--del-bg) text-(--soft-foreground) line-through box-decoration-clone";

/** To, Cc, Bcc and Files, named only where they changed: who or what joined, and who or what left. */
function Fields({ changes }: { changes: RoundChanges }) {
  const rows = ([
    ["To", changes.to],
    ["Cc", changes.cc],
    ["Bcc", changes.bcc],
    ["Files", changes.files],
  ] as const).flatMap(([label, change]) => (change ? [{ label, added: change.added.map(nameOf), removed: change.removed.map(nameOf) }] : []));
  if (!rows.length) return null;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs leading-5">
      {rows.map(({ label, added, removed }) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0">
            {added.length ? <span className={ADD}>{added.join(", ")}</span> : null}
            {added.length && removed.length ? " " : null}
            {removed.length ? <span className={DEL}>{removed.join(", ")}</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** A person by name, else address; a file by its name. */
const nameOf = (one: { name?: string | undefined; address?: string }): string => one.name?.trim() || one.address || "";
