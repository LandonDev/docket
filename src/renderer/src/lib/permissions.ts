import { KIND_RULES, VERBS, actingKind, mayAct, type Caller, type ComputerKind, type HostKind, type Target, type Verb } from "@shared/computerKind";
import { namesWords } from "./syncView";

/**
 * A computer's Permissions section (docs/DESIGN.md "Computers"; plan-CX-KHTVYn5-u "One click sync, with options",
 * "Permissions"): what the code already decides, `mayAct` (src/shared/computerKind.ts), said as two short lists, what it
 * may do to his other computers and what they may do to it. No right is made here, and a cell that waits for a switch
 * nobody has built is said as not allowed.
 */

/** Each verb as a phrase about the computer it acts on. */
const VERB_WORDS: Record<Verb, string> = {
  name: "rename it",
  update: "update Docket",
  restart: "restart Docket",
  manage: "change its settings",
  want: "set the version it runs",
  syncPolicy: "change its sync options",
  syncNow: "sync it",
  move: "move threads to it",
  command: "run threads or commands",
  ports: "open its dev sites",
  threads: "read its threads",
  answer: "answer its asks",
  answerFloor: "answer its sudo and keychain asks",
};

/** The verbs a caller may do to a target now. */
export const verbsFor = (caller: Caller, target: Target): Verb[] => VERBS.filter((verb) => mayAct(caller, target, verb));

/** "rename it, update Docket and restart Docket". */
export const verbsWords = (verbs: readonly Verb[]): string => namesWords(verbs.map((v) => VERB_WORDS[v]));

/** Another computer, by its name and kind; the box has the kind `box`. */
export type Party = { name: string; kind: HostKind | "box" };

/** One line: who, and what. */
export type PermissionLine = { who: string; what: string };

/** Parties grouped by what the rule says of them, in the order first met. */
function grouped<K>(parties: readonly Party[], key: (party: Party) => K | null, words: (key: K) => string): PermissionLine[] {
  const groups = new Map<string, { names: string[]; what: string }>();
  for (const party of parties) {
    const k = key(party);
    if (k === null) continue;
    const what = words(k);
    if (!what) continue;
    const group = groups.get(what) ?? { names: [], what };
    group.names.push(party.name);
    groups.set(what, group);
  }
  return [...groups.values()].map((g) => ({ who: namesWords(g.names), what: g.what }));
}

/** What a computer of this kind may do to each of the others: one line for each set of computers it may do the same to. */
export function itMayLines(kind: HostKind, others: readonly Party[]): PermissionLine[] {
  // An old full key acts as given: it may do nothing to another computer.
  const caller: Caller = kind === "admin" ? "admin" : actingKind(kind);
  return grouped(
    others,
    (party) => (party.kind === "admin" ? actingKind("admin") : party.kind) as Target,
    (target) => {
      const verbs = verbsFor(caller, target);
      return verbs.length ? verbsWords(verbs) : "";
    },
  );
}

/** What the others may do to a computer of this kind: the giver's window and his phone, then his own computers. Given
 *  and managed computers, old full keys and threads may do nothing to any computer. */
export function othersMayLines(kind: ComputerKind, others: readonly Party[], phone = true): PermissionLine[] {
  const callers: Party[] = [...others.filter((o) => o.kind === "giver" || o.kind === "own"), ...(phone ? [{ name: "your phone", kind: "giver" as const }] : [])];
  return grouped(
    callers,
    (party) => party.kind as Caller,
    (caller) => {
      const verbs = verbsFor(caller, kind);
      return verbs.length ? verbsWords(verbs) : "";
    },
  );
}

/** "May be watched from my other computers": its own switch, set on that computer, where its kind may be watched at all.
 *  The giver adds the watch rule's "if turned on": one of his own computers watches it only once turned on there
 *  (Watches this Mac's screen, on that computer's page in the giver's window). */
export const watchWords = (kind: ComputerKind, name: string): string =>
  !KIND_RULES[kind].watched ? "Never" : kind === "giver" ? `Set on ${name} itself, in Computer use. Your own computers only once you turn them on there` : `Set on ${name} itself, in Computer use`;
