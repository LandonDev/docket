import { diffWords, type InlineOp } from "work-kit/formats/diff";

/**
 * A mail draft's rounds (docs/agents/work-mail.md "Rounds"): each time an agent wrote it, his own words as they
 * stood before an agent's edit landed ("mine"), and his restores, as LifeOS keeps them (`compose:rounds`, newest
 * first). A "proposal" round is one from before agents edited drafts in place (1.0.419), shown as any other.
 */

type Address = { name?: string | undefined; address: string };
/** A file as a round names it. */
export type RoundFile = { name: string; size?: number | undefined };
export type RoundWords = { subject: string; to: readonly Address[]; cc: readonly Address[]; bcc?: readonly Address[] | undefined; files?: readonly RoundFile[] | undefined; text: string };
export type Round = RoundWords & { n: number; by: string; at: number; kind: "write" | "mine" | "proposal" | "restore" };

/** Who a field gained and lost, by address. */
export type PeopleChange = { added: Address[]; removed: Address[] };
/** Which files a round added and took off, by name. */
export type FilesChange = { added: RoundFile[]; removed: RoundFile[] };
export type RoundChanges = { subject: InlineOp[] | null; body: InlineOp[] | null; to: PeopleChange | null; cc: PeopleChange | null; bcc: PeopleChange | null; files: FilesChange | null };

const key = (a: Address): string => a.address.trim().toLowerCase();

function people(before: readonly Address[], after: readonly Address[]): PeopleChange | null {
  const had = new Set(before.map(key));
  const has = new Set(after.map(key));
  const added = after.filter((a) => !had.has(key(a)));
  const removed = before.filter((a) => !has.has(key(a)));
  return added.length || removed.length ? { added, removed } : null;
}

function filesChange(before: readonly RoundFile[], after: readonly RoundFile[]): FilesChange | null {
  const had = new Set(before.map((f) => f.name));
  const has = new Set(after.map((f) => f.name));
  const added = after.filter((f) => !had.has(f.name));
  const removed = before.filter((f) => !has.has(f.name));
  return added.length || removed.length ? { added, removed } : null;
}

/** What `after` changed against `before`: the subject's and the body's words, who To, Cc and Bcc gained and lost, and the files added and taken off. With no `before` (the first round) it changed nothing: it is shown as written. */
export function roundChanges(before: RoundWords | null, after: RoundWords): RoundChanges {
  if (!before) return { subject: null, body: null, to: null, cc: null, bcc: null, files: null };
  const body = before.text.trim() === after.text.trim() ? null : diffWords(before.text.trim(), after.text.trim());
  return {
    subject: before.subject === after.subject ? null : diffWords(before.subject, after.subject),
    body,
    to: people(before.to, after.to),
    cc: people(before.cc, after.cc),
    // A round from before LifeOS kept Bcc and files names neither: it is read as unchanged there.
    bcc: before.bcc && after.bcc ? people(before.bcc, after.bcc) : null,
    files: before.files && after.files ? filesChange(before.files, after.files) : null,
  };
}

/** Whether a round says what the draft says now. */
export const sameWords = (a: RoundWords, b: RoundWords): boolean => !Object.values(roundChanges(a, b)).some(Boolean);

/** Who wrote a round, in his words: "You" for his own words and his restores, the thread by its name, else LifeOS. */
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
