import type { SisterCompaction, SisterExchange } from "@shared/contract-sister";
import { useState } from "react";
import { COMPACTING_WORDS } from "@shared/statusWords";
import type { Block } from "../../../lib/session";
import { CompactionCard } from "../../../surfaces/CompactionCard";

/**
 * Her context compacted, on the answer it fell in or followed (docs/agents/sister.md "Her context"): the transcript's
 * own row (surfaces/CompactionCard.tsx), one line for its whole life, "Compacting context" with its clock while her
 * harness compacts, then "Context compacted" with the before and after, or why it failed. A row that came to the
 * page at work lands with the page's one entrance; one drawn with the page stands still.
 *
 * Each is drawn where it happened: `during`, those that began while she worked on the answer, under her reads; else
 * those that began once the answer had ended, under the answer's own actions.
 */
export function Compactions({ exchange, during = false }: { exchange: SisterExchange; during?: boolean }) {
  // The rows the section was drawn with stand still; one that comes after, running or already ended, is an arrival.
  const [drawnWith] = useState(() => new Set(exchange.compactions?.map((c) => c.id)));
  const rows = exchange.compactions?.filter((c) => duringAnswer(c, exchange) === during);
  if (!rows?.length) return null;
  return (
    <div className="flex min-w-0 flex-col" data-compactions={during ? "during" : "after"}>
      {rows.map((c) => (
        <Row key={c.id} compaction={c} arrival={!drawnWith.has(c.id)} />
      ))}
    </div>
  );
}

/** It began before her answer ended (or she is still on it). */
const duringAnswer = (c: SisterCompaction, exchange: SisterExchange): boolean => exchange.endedAt === null || c.startedAt < exchange.endedAt;

function Row({ compaction: c, arrival }: { compaction: SisterCompaction; arrival: boolean }) {
  const [arrived] = useState(arrival || c.phase === "start");
  return (
    <div className={arrived ? "step-land" : undefined} data-compaction={c.phase}>
      <CompactionCard block={blockOf(c)} />
    </div>
  );
}

/** Her record as the transcript's compaction block, which the card reads. */
function blockOf(c: SisterCompaction): Block {
  return {
    id: `compaction:${c.id}`,
    role: "system",
    text: COMPACTING_WORDS,
    compaction: {
      phase: c.phase,
      startedAt: c.startedAt,
      ...(c.endedAt !== null ? { endedAt: c.endedAt } : {}),
      ...(c.trigger ? { trigger: c.trigger } : {}),
      ...(c.preTokens !== undefined ? { preTokens: c.preTokens } : {}),
      ...(c.postTokens !== undefined ? { postTokens: c.postTokens } : {}),
      ...(c.durationMs !== undefined ? { durationMs: c.durationMs } : {}),
      ...(c.error ? { error: c.error } : {}),
      ...(c.overflow ? { overflow: true } : {}),
    },
  };
}
