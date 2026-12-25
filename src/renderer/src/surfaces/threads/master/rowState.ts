import type { BoardDigest } from "@server/shared/contract-batch";
import { STATUS_WORD, type ThreadState } from "../../../components/ui/status";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { boardLine, NOT_LANDED } from "./rowBody";
import type { BoardGroupId } from "./boardModel";
import { landingsOf, rowPlace, type LayoutFacts } from "./useMasterModel";

/**
 * A batch thread's state as one mark and one word, for the run plan (runPlan/): the board's own decision (`rowPlace`
 * for where the thread sits, `boardLine` for its glyph), with the word the board's headings carry said on the row.
 * The plan has no state of its own for a thread that began, so it cannot disagree with the board beside it.
 */
export type RowState = { group: BoardGroupId; state: ThreadState; word: string; /** why it only waits, where it does */ why: string };

const NO_DIGEST = {} as BoardDigest;

export function rowStateOf(meta: SessionMeta, digest: BoardDigest | undefined, facts: LayoutFacts, at: { down?: boolean; model?: string; hostName?: string } = {}, landingOf = landingsOf(facts.landed, facts.hostIdOf)): RowState {
  const { group, wait, landing } = rowPlace(meta, digest, facts, landingOf, !!at.down);
  const line = boardLine(meta, digest ?? NO_DIGEST, { group, landed: !!landing, blocked: null, wait, model: at.model ?? "", ...(at.hostName ? { hostName: at.hostName } : {}) });
  if (group === "landed") return { group, state: "done", word: landing ? "Landed" : line.detail === NOT_LANDED ? NOT_LANDED : STATUS_WORD.done, why: "" };
  if (group === "waiting") return { group, state: "queued", word: wait?.kind === "host-link" ? "Offline" : meta.status === "queued" ? STATUS_WORD.queued : "Waiting", why: wait?.kind === "host-link" ? "" : line.detail };
  return { group, state: line.state, word: line.state === "watching" ? STATUS_WORD.working : STATUS_WORD[line.state], why: "" };
}
