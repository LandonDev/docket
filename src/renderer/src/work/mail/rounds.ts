import { diffWords, type InlineOp } from "work-kit/formats/diff";

/**
 * A mail draft's rounds (docs/agents/work-mail.md "Rounds"): each time an agent wrote it, a rewrite it proposed, or
 * his restore of one, as LifeOS keeps them (`compose:rounds`, newest first). His own edits are not rounds: they
 * belong to the round they follow, and show only against the live draft.
 */

type Address = { name?: string | undefined; address: string };
export type RoundWords = { subject: string; to: readonly Address[]; cc: readonly Address[]; text: string };
export type Round = RoundWords & { n: number; by: string; at: number; kind: "write" | "proposal" | "restore" };

/** Who a field gained and lost, by address. */
export type PeopleChange = { added: Address[]; removed: Address[] };
export type RoundChanges = { subject: InlineOp[] | null; body: InlineOp[] | null; to: PeopleChange | null; cc: PeopleChange | null };

const key = (a: Address): string => a.address.trim().toLowerCase();

function people(before: readonly Address[], after: readonly Address[]): PeopleChange | null {
  const had = new Set(before.map(key));
  const has = new Set(after.map(key));
  const added = after.filter((a) => !had.has(key(a)));
  const removed = before.filter((a) => !has.has(key(a)));
  return added.length || removed.length ? { added, removed } : null;
}

/** What `after` changed against `before`: the subject's and the body's words, and who To and Cc gained and lost. With no `before` (the first round) it changed nothing: it is shown as written. */
export function roundChanges(before: RoundWords | null, after: RoundWords): RoundChanges {
  if (!before) return { subject: null, body: null, to: null, cc: null };
  const body = before.text.trim() === after.text.trim() ? null : diffWords(before.text.trim(), after.text.trim());
  return {
    subject: before.subject === after.subject ? null : diffWords(before.subject, after.subject),
    body,
    to: people(before.to, after.to),
    cc: people(before.cc, after.cc),
  };
}

/** Whether a round says what the draft says now. */
export const sameWords = (a: RoundWords, b: RoundWords): boolean => !Object.values(roundChanges(a, b)).some(Boolean);

/** Who wrote a round, in his words: "You" for his restore, the thread by its name, else LifeOS. */
export function roundAuthor(by: string, threadName: (thread: { host: string; threadId: string }) => string | null): string {
  if (by === "owner") return "You";
  const agent = /^agent:([^:]+):(.+)$/.exec(by);
  if (agent?.[1] && agent[2]) return threadName({ host: agent[1], threadId: agent[2] }) ?? "A thread";
  return "LifeOS";
}

/** The menu is worth its place once there is something to compare: two rounds, or one he has changed since. */
export function showsRounds(rounds: readonly Round[] | null | undefined, live: RoundWords | null): boolean {
  if (!rounds?.length) return false;
  if (rounds.length > 1) return true;
  return !!live && !!rounds[0] && !sameWords(rounds[0], live);
}

/** What a picked entry compares: a round against the one before it, or the first round against the draft as it is now. */
export type Pick = { round: number } | { sinceFirst: true };

/** The two sides of a pick, oldest first; null `before` for the first round. */
export function sidesOf(pick: Pick, rounds: readonly Round[], live: RoundWords): { before: RoundWords | null; after: RoundWords; round: Round | null } | null {
  const oldest = rounds.at(-1);
  if ("sinceFirst" in pick) return oldest ? { before: oldest, after: live, round: null } : null;
  const at = rounds.findIndex((r) => r.n === pick.round);
  const round = rounds[at];
  if (!round) return null;
  return { before: rounds[at + 1] ?? null, after: round, round };
}
