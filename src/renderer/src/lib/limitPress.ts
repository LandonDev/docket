import type { LimitPress } from "@server/shared/limitStrip";
import { sessionStore } from "./tcserver/store";
import { batchOver } from "./threadBatch";

const BATCH = { resume: "continueLimit", fallback: "continueAsFallback" } as const;

/** The host a thread lives on, as the store knows it. */
export const limitHostOf = (id: string): string => sessionStore.metaOf(id)?.environmentId ?? "";

/**
 * One of the limits strip's two presses over these threads (a line's
 * `presses[press]`, src/shared/limitStrip.ts): one `session.batch` per
 * host, and one toast of how it went, as every fleet switch gives. The
 * rail's strip presses through here, by the host the store holds each
 * thread on; a master board's limit row through `runLimitPressAt`, by
 * the host its batch lists.
 */
export function runLimitPress(press: LimitPress, ids: readonly string[]): Promise<void> {
  return runLimitPressAt(press, ids.map((id) => ({ id, environmentId: limitHostOf(id) })));
}

export function runLimitPressAt(press: LimitPress, targets: readonly { id: string; environmentId: string }[]): Promise<void> {
  return batchOver(BATCH[press], BATCH[press], targets);
}
