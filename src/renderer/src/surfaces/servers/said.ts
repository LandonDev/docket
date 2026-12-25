import type { ServerKey } from "@shared/contract-servers";
import { serversErrorOf, type ServersErrorCode } from "@shared/servers/words";
import { registry } from "../../lib/connection/registry";
import { dialogErrorWords } from "../../lib/dialogErrorWords";
import { dayTime, dayShort } from "../../lib/duration";
import { nameInLine } from "../../lib/hostWords";

/** The words every Servers screen says alike: an error, a computer, a key. */

const raw = (err: unknown): string => (err instanceof Error ? err.message : String(err ?? "")).replace(/^servers\.[\w.]+:\s+(?=\S)/, "");

/** A refused or failed call, as its red line. */
export const lineOf = (err: unknown): string => serversErrorOf(raw(err))?.words ?? dialogErrorWords(err, "The computer that keeps your servers");
export const codeOf = (err: unknown): ServersErrorCode | null => serversErrorOf(raw(err))?.code ?? null;

/** A computer by its environment id; null is home. */
export function computerName(env: string | null, home: string): string {
  const id = env ?? home;
  return registry.environment(id)?.name ?? "Another computer";
}
export const computerInLine = (env: string | null, home: string): string => nameInLine(computerName(env, home));

export const countOf = (n: number, one: string): string => `${n || "No"} ${one}${n === 1 ? "" : "s"}`;

const KIND = { ed25519: "Ed25519", rsa: "RSA", ecdsa: "ECDSA" } as const;
/** "Ed25519, made Nov 3, last used 2:41 PM", and the computer that holds it where that is not home. */
export function keyFacts(key: ServerKey, home: string, now = Date.now()): string {
  const born = `${key.from === "made" ? "made" : "imported"} ${dayShort(key.createdAt, now)}`;
  const used = key.lastUsedAt === null ? "not used yet" : `last used ${dayTime(key.lastUsedAt, now)}`;
  return [KIND[key.kind], born, used, ...(key.heldAt ? [`kept on ${computerInLine(key.heldAt, home)}`] : [])].join(", ");
}
