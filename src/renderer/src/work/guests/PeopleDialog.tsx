import { useState } from "react";
import type { GuestPersonRow } from "@shared/contract-work-guests";
import { confirmAction, DialogFooter, ErrorLine } from "../../chrome/ConfirmDialog";
import { Modal, ModalBody, useModalClose } from "../../chrome/Modal";
import { BusyLabel, Button } from "../../components/ui/button";
import { registry } from "../../lib/connection";
import { dayTime } from "../../lib/duration";
import { hostFailure } from "../../lib/hostFailure";
import { isLive, shortDay, type GuestLinkRow } from "./api";

/**
 * "People…" on a link with a rule (docs/DESIGN.md "Share"): who proved an email under it, one row each. The name,
 * then the email and when they were last in it; Remove asks first, closes their pages and keeps their mailbox out
 * (`work.guests.removePerson`). The removed stand under the others, muted, with Allow again
 * (`work.guests.allowPerson`). An ended link's people are read only. The rows are the link row's own, as its caller
 * holds it: the caller reads again after a press and on the host's `work.guests` push, and nothing is read here.
 * A key that may not read people (anything but the owner's own computers) gets their count alone, and no presses.
 */

type PeopleLink = Pick<GuestLinkRow, "id" | "name" | "people" | "peopleCount" | "revokedAt" | "expiresAt">;

const NO_PEOPLE: GuestPersonRow[] = [];

/** When a person was last in the link: "in it now", "last seen Mon 2:02 PM", or "not opened yet". */
export const seenWords = (p: Pick<GuestPersonRow, "open" | "lastSeenAt">, now = Date.now()): string => (p.open > 0 ? "in it now" : p.lastSeenAt ? `last seen ${dayTime(p.lastSeenAt, now)}` : "not opened yet");

/** A person's one muted line: the email, then when they were last in it, or the day they were removed. */
export const personFacts = (p: GuestPersonRow, now = Date.now()): string => `${p.email}, ${p.removedAt !== null ? `removed ${shortDay(p.removedAt)}` : seenWords(p, now)}`;

/** A key without details, and no one under the link: the count leaves the removed out, so it is "now", never "ever". */
export const UNDER_NONE = "No one is under this link now.";

/** A press stood but the list did not read again. */
export const STALE = "Done, but the list did not update.";

/** Who a key without people's details hears instead: how many proved, and that this device cannot show who. */
export const countWords = (count: number): string => `${count === 1 ? "1 person" : `${count} people`} proved an email. This device cannot show who.`;

/** Remove's question: their pages close at once, and their mailbox stays out until he allows it again. */
export function confirmRemovePerson(person: Pick<GuestPersonRow, "name" | "email">): Promise<boolean> {
  return confirmAction({ title: `Remove ${person.name}?`, body: `${person.name}'s pages close now, and ${person.email} cannot open this link until you allow it again.`, action: "Remove", danger: true });
}

/** One press asked of the host, Remove or Allow again: null when it stood, else why not, in the host's words. */
async function press(env: string, removing: boolean, linkId: string, personId: string): Promise<string | null> {
  try {
    // The method named here, where the asks guard reads it (lib/workAsksGuard.test.ts).
    await registry.linkOf(env).request(removing ? "work.guests.removePerson" : "work.guests.allowPerson", { linkId, personId });
    return null;
  } catch (err) {
    return hostFailure(env, err, removing ? "did not remove them" : "did not allow them again", true);
  }
}

export function PeopleDialog({ env, link, onChanged, onClose }: { env: string; link: PeopleLink; /** A press stood: the caller reads its links again, and the press spins until it has; false when that read failed. */ onChanged(): Promise<boolean>; onClose(): void }) {
  // The one press out, by its person: the dialog waits for it.
  const [pending, setPending] = useState<string | null>(null);
  return (
    <Modal data-people-dialog="" onClose={onClose} busy={pending !== null} title="People" description={`Link for ${link.name}`} size="sm">
      <PeopleBody env={env} link={link} pending={pending} onPending={setPending} onChanged={onChanged} onClose={onClose} />
    </Modal>
  );
}

function PeopleBody({ env, link, pending, onPending, onChanged, onClose }: { env: string; link: PeopleLink; pending: string | null; onPending(pending: string | null): void; onChanged(): Promise<boolean>; onClose(): void }) {
  const close = useModalClose();
  const [failed, setFailed] = useState<{ id: string; why: string } | null>(null);
  // A press stood but the list did not read again: the rows held then are old, so nothing is pressed on them until a
  // read brings new ones (the caller's Retry here, or the host's push).
  const [staleRows, setStaleRows] = useState<PeopleLink["people"] | null>(null);
  const stale = staleRows !== null && staleRows === link.people;
  const [retrying, setRetrying] = useState(false);
  const live = isLive(link);
  const people = link.people ?? NO_PEOPLE;
  // Those who may open it, then the removed; each in the host's order.
  const rows = [...people.filter((p) => p.removedAt === null), ...people.filter((p) => p.removedAt !== null)];
  const act = async (person: GuestPersonRow): Promise<void> => {
    if (pending || stale) return;
    const removing = person.removedAt === null;
    if (removing && !(await confirmRemovePerson(person))) return;
    onPending(person.id);
    setFailed(null);
    const why = await press(env, removing, link.id, person.id);
    // A press that stood spins on until the rows read again, so a removed person never shows a live Remove.
    if (!why && !(await onChanged().catch(() => false))) setStaleRows(link.people);
    onPending(null);
    if (why) setFailed({ id: person.id, why });
  };
  const reread = async (): Promise<void> => {
    setRetrying(true);
    if (await onChanged().catch(() => false)) setStaleRows(null);
    setRetrying(false);
  };
  return (
    <>
      <ModalBody>
        {stale ? <ErrorLine error={STALE} /> : null}
        {link.people === undefined ? (
          <p data-people-count="" className="text-[13px] text-muted-foreground">
            {link.peopleCount ? countWords(link.peopleCount) : UNDER_NONE}
          </p>
        ) : rows.length === 0 ? (
          <p data-people-empty="" className="text-[13px] text-muted-foreground">
            {live ? "No one has proved an email yet." : "No one proved an email."}
          </p>
        ) : (
          // Rows 4px apart, each 4px into itself: more room between two people than inside one.
          <ul className="-my-1 flex flex-col gap-1">
            {rows.map((p) => {
              const removed = p.removedAt !== null;
              return (
                <li key={p.id} data-person={p.id} data-removed={removed ? "" : undefined} className="flex min-h-11 min-w-0 items-center gap-2.5 py-1">
                  {/* A face goes first here, before the words (milestone 4); nothing is drawn yet. */}
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className={removed ? "truncate text-[13px] text-muted-foreground" : "truncate text-[13px] text-foreground"}>{p.name}</span>
                    {failed?.id === p.id ? <ErrorLine error={failed.why} /> : <span className="truncate text-xs text-muted-foreground tabular-nums">{personFacts(p)}</span>}
                  </div>
                  {live ? (
                    <Button variant="ghost" size="xs" aria-label={removed ? `Allow ${p.name} again` : `Remove ${p.name}`} disabled={pending !== null || stale} onClick={() => void act(p)}>
                      <BusyLabel busy={pending === p.id} label={removed ? "Allow again" : "Remove"} />
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </ModalBody>
      <DialogFooter
        start={
          stale ? (
            <Button variant="ghost" size="sm" disabled={retrying} onClick={() => void reread()}>
              <BusyLabel busy={retrying} label="Retry" />
            </Button>
          ) : undefined
        }
        confirmLabel="Done"
        busy={pending !== null}
        onConfirm={() => (close ? close(onClose) : onClose())} />
    </>
  );
}
