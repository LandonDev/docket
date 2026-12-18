import { useEffect, useState } from "react";
import { registry } from "../../lib/connection";
import { accessWords, gated } from "@shared/work/guestAccess";
import { guestsCall, isLive, linkItem, ROLE_WORDS, shortDay, type GuestLinkRow } from "./api";

/**
 * What a guest link's chip (`[[guest:<id>]]`) stands for, read from the host that holds it (docs/agents/work-guests.md
 * "A thread's link"): its row, never its address. Each host's list is kept a little so many chips ask once, and read
 * again when the host says its links changed.
 */

const kept = new Map<string, { at: number; rows: Promise<{ env: string; rows: GuestLinkRow[] }> }>();
const KEEP_MS = 15_000;

/** Forget what each host said, so the next chip asks again (a test's, between cases). */
export const dropKeptLinks = (): void => kept.clear();

export function linksOf(env: string, fresh = false): Promise<{ env: string; rows: GuestLinkRow[] }> {
  const hit = kept.get(env);
  if (hit && !fresh && Date.now() - hit.at < KEEP_MS) return hit.rows;
  const rows = guestsCall<GuestLinkRow[]>(env, "work.guests.list", {}).then(({ env: home, value }) => ({ env: home, rows: value }));
  kept.set(env, { at: Date.now(), rows });
  rows.catch(() => kept.delete(env));
  return rows;
}

export type ChipLink = { link: GuestLinkRow | null; home: string };

/** The links these chips name, on `env`: each id's row and the host that holds it; undefined while asked, null when the host did not answer. */
export function useChipLinks(env: string | null | undefined, ids: readonly string[]): Map<string, ChipLink> | null | undefined {
  const [got, setGot] = useState<Map<string, ChipLink> | null | undefined>(undefined);
  const key = ids.join(",");
  useEffect(() => {
    if (!env || !key) return setGot(key ? null : new Map());
    let live = true;
    const read = (fresh = false): void =>
      void linksOf(env, fresh).then(
        ({ env: home, rows }) => live && setGot(new Map(key.split(",").map((id) => [id, { link: rows.find((r) => r.id === id) ?? null, home }]))),
        () => live && setGot(null)
      );
    read();
    // A revoke or a new address elsewhere reads again here at once.
    const off = registry.linkOf(env).onPush((push) => push.push === "work.guests" && read(true));
    return () => {
      live = false;
      off();
    };
  }, [env, key]);
  return got;
}

/** A chip's words: what and for whom, then what they can do, who can open it (under a rule) and until when, as the Share sheet's facts say them. */
export function chipWords(l: GuestLinkRow, now = Date.now()): { what: string; facts: string; live: boolean } {
  const what = `${linkItem(l)} for ${l.name}`;
  if (!isLive(l, now)) return { what, facts: "no longer opens", live: false };
  return { what, facts: [ROLE_WORDS[l.role], gated(l.access) ? accessWords(l.access) : null, `until ${shortDay(l.expiresAt)}`].filter(Boolean).join(", "), live: true };
}

/**
 * A held mail's line for one link it carries, above the Send that carries it: "Q3 budget with Ken Ito: Edit, ends Dec 29",
 * and under a rule ", opens for ken@acme.com after proving their address" (no way of proving is named: the row
 * carries none, and a link whose only way is a sign-in mails no code). His Send is the press that covers the link's codes.
 */
export function shareLine(l: GuestLinkRow, now = Date.now()): string {
  if (!isLive(l, now)) return `${linkItem(l)} with ${l.name}: no longer opens, so this mail cannot go`;
  return `${linkItem(l)} with ${l.name}: ${ROLE_WORDS[l.role]}, ends ${shortDay(l.expiresAt)}${gated(l.access) ? `, opens for ${accessWords(l.access)} after proving their address` : ""}`;
}

/**
 * A chip's link for Mail's composer (work-kit's `MailKit.guestLink`): asked of every connected computer, since a draft
 * names no host; the first that lists it answers, with the host that holds it. Null for an id none lists.
 */
export async function chipLinkOf(id: string): Promise<ChipLink | null> {
  const envs = registry.links().filter((l) => l.connected).map((l) => l.environmentId);
  const all = await Promise.allSettled(envs.map((env) => linksOf(env)));
  for (const got of all) if (got.status === "fulfilled") {
    const row = got.value.rows.find((r) => r.id === id);
    if (row) return { link: row, home: got.value.env };
  }
  return null;
}
