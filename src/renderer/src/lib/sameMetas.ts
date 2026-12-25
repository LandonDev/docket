import { metaEqual } from "./tcserver/store";
import type { SessionMeta } from "./tcserver/types";

/**
 * Whether two lists of metas read alike to a reader of `fields`: the same threads in the same order, none of those
 * facts moved. The host pushes a busy thread's meta several times a second (its context, its step, its tasks), and a
 * reader that keeps its answer while this holds does its work only for a push that can change it.
 *
 * The store hands out a new list a push and a new object for the thread that moved alone, so this is a walk of
 * pointers and a compare of one or two metas. It is told nothing about what changed, so nothing can go untold.
 * `fields` is all it trusts: each reader's list has a test that junks every other field (test/offList.ts).
 */
export function sameMetas<K extends keyof SessionMeta>(
  a: readonly Pick<SessionMeta, K | "id">[],
  b: readonly Pick<SessionMeta, K | "id">[],
  fields: readonly K[],
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const was = a[i];
    const now = b[i];
    if (was === now) continue;
    if (was.id !== now.id) return false;
    for (const field of fields) if (!metaEqual(was[field], now[field])) return false;
  }
  return true;
}
