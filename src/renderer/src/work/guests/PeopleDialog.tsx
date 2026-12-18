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

/** Who a key without people's details hears instead: how many proved, and that this computer cannot show who. */
export const countWords = (count: number): string => `${count === 1 ? "1 person" : `${count} people`} proved an email. This computer cannot show who.`;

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

export function PeopleDialog({ env, link, onChanged, onClose }: { env: string; link: PeopleLink; /** A press stood: the caller reads its links again, and the press spins until it has. */ onChanged(): Promise<void>; onClose(): void }) {
  // The one press out, by its person: the dialog waits for it.
  const [pending, setPending] = useState<string | null>(null);
  return (
    <Modal data-people-dialog="" onClose={onClose} busy={pending !== null} title="People" description={`Link for ${link.name}`} size="sm">
      <PeopleBody env={env} link={link} pending={pending} onPending={setPending} onChanged={onChanged} onClose={onClose} />
    </Modal>
  );
}

function PeopleBody({ env, link, pending, onPending, onChanged, onClose }: { env: string; link: PeopleLink; pending: string | null; onPending(pending: string | null): void; onChanged(): Promise<void>; onClose(): void }) {
  const close = useModalClose();
  const [failed, setFailed] = useState<{ id: string; why: string } | null>(null);
  const live = isLive(link);
  const people = link.people ?? NO_PEOPLE;
  // Those who may open it, then the removed; each in the host's order.
  const rows = [...people.filter((p) => p.removedAt === null), ...people.filter((p) => p.removedAt !== null)];
  const act = async (person: GuestPersonRow): Promise<void> => {
    if (pending) return;
    const removing = person.removedAt === null;
    if (removing && !(await confirmRemovePerson(person))) return;
    onPending(person.id);
    setFailed(null);
    const why = await press(env, removing, link.id, person.id);
    // A press that stood spins on until the rows read again, so a removed person never shows a live Remove.
    if (!why) await onChanged().catch(() => undefined);
    onPending(null);
    if (why) setFailed({ id: person.id, why });
  };
  return (
    <>
      <ModalBody>
        {link.people === undefined ? (
          <p data-people-count="" className="text-[13px] text-muted-foreground">
            {link.peopleCount ? countWords(link.peopleCount) : live ? "Nobody has proved an email yet." : "Nobody proved an email."}
          </p>
        ) : rows.length === 0 ? (
          <p data-people-empty="" className="text-[13px] text-muted-foreground">
            {live ? "Nobody has proved an email yet." : "Nobody proved an email."}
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
                    <Button variant="ghost" size="xs" aria-label={removed ? `Allow ${p.name} again` : `Remove ${p.name}`} disabled={pending !== null} onClick={() => void act(p)}>
                      <BusyLabel busy={pending === p.id} label={removed ? "Allow again" : "Remove"} />
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </ModalBody>
      <DialogFooter confirmLabel="Done" busy={pending !== null} onConfirm={() => (close ? close(onClose) : onClose())} />
    </>
  );
}
