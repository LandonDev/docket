import { useState } from "react";
import { BusyLabel, Button } from "../../components/ui/button";
import { loadToast } from "../../components/ui/toaster";
import { Region } from "../../components/bones";
import { SAMPLE_NOW } from "./samples";
import { timeOf } from "./model";
import { loadResults, resultLines, undoneWord, undoResult, undoToastWords, useResults, type HostResult } from "./results";
import { pressFailWords } from "./failWords";

/**
 * A Work thread's Results (docs/DESIGN.md "Around the canvas"): what it and
 * its subagents sent and wrote that lasts, split by whether it can still be
 * taken back. Each row is the act in his words, then where and when, with
 * its way back. Listed only while there is one (lib/rightPanel.ts). A read
 * that failed is its red line with Retry, over the rows already read, never
 * an empty list.
 */
export function ResultsSection({ environmentId, sessionId }: { environmentId: string; sessionId: string }) {
  const { rows, loaded, error, reading } = useResults(environmentId, sessionId, true);
  const waits = !loaded && rows.length === 0;
  const can = rows.filter((r) => r.undo && !r.undoneAt);
  const cannot = rows.filter((r) => !r.undo || r.undoneAt);
  // The list's shape is known: it waits as its own group from the sample, at rest, never a spinner (R1-O3).
  return (
    <Region fill loading={waits} label="Loading the results" bones={ResultsBones}>
      {waits ? null : (
        <div data-slot="results" className={LIST}>
          {error ? (
            <div role="alert" className="flex min-h-7 items-center gap-2 text-xs">
              <span className="min-w-0 flex-1 text-destructive">{error}</span>
              <Button variant="ghost" size="xs" disabled={reading} onClick={() => loadResults(environmentId, sessionId)}>
                <BusyLabel busy={reading} label="Retry" />
              </Button>
            </div>
          ) : null}
          {can.length ? <Group title="Can undo" rows={can} /> : null}
          {cannot.length ? <Group title="Can't undo" rows={cannot} /> : null}
        </div>
      )}
    </Region>
  );
}

const LIST = "flex min-h-0 flex-col gap-4 overflow-x-hidden overflow-y-auto px-3 pb-3";

/** Two writes a thread made, at rest: what each did, where, at a fixed time, its way back. */
const SAMPLE_RESULTS: HostResult[] = [
  { id: "sample:1", environmentId: "sample", sessionId: "sample", rootId: "sample", workspaceId: null, kind: "task", summary: "Book the bus for Saturday", account: "Spring LAN", ref: null, undo: { pillar: "tasks", verb: "remove", args: null }, undoneAt: null, createdAt: SAMPLE_NOW },
  { id: "sample:2", environmentId: "sample", sessionId: "sample", rootId: "sample", workspaceId: null, kind: "cells", summary: "Budget.xlsx: 3 cells", account: "Team files", ref: null, undo: { pillar: "office", verb: "revert", args: null }, undoneAt: null, createdAt: SAMPLE_NOW },
];

function ResultsBones() {
  return (
    <div className={LIST}>
      <Group title="Can undo" rows={SAMPLE_RESULTS} />
    </div>
  );
}

function Group({ title, rows }: { title: string; rows: HostResult[] }) {
  return (
    <section aria-label={title} className="flex flex-col">
      <div className="flex h-7 items-center text-xs font-medium text-muted-foreground">{title}</div>
      <ul className="flex flex-col">
        {rows.map((row) => (
          <ResultRow key={row.id} row={row} />
        ))}
      </ul>
    </section>
  );
}

function ResultRow({ row }: { row: HostResult }) {
  const [busy, setBusy] = useState(false);
  const undo = async () => {
    setBusy(true);
    try {
      const done = await undoResult(row);
      // What the host left as it was is on the row it answers: the toast says the word with the row's own reason,
      // and claims nothing either way while the outcome is unknown ("Undo unconfirmed", Sol R10-S2).
      void loadToast().then((t) => t(undoToastWords(done)));
    } catch (err) {
      void loadToast().then((t) => t.error(pressFailWords(err, "It was not undone")));
    } finally {
      setBusy(false);
    }
  };
  const where = [row.account, timeOf(row.createdAt)].filter(Boolean).join(", ");
  // What an Undo left goes under the row's own words, with the right word leading it (Sol R10-S2).
  const { title, line } = resultLines(row);
  return (
    <li className="flex min-w-0 items-start gap-2 border-t border-border py-1.5 first:border-t-0">
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[13px] leading-5">{title}</span>
        {line ? <span className="text-xs leading-4 text-muted-foreground">{line}</span> : null}
        <span className="truncate text-xs leading-4 text-muted-foreground">{where}</span>
      </span>
      {row.undoneAt ? (
        <span className="shrink-0 text-xs leading-6 text-muted-foreground">{undoneWord(row)}</span>
      ) : row.undo ? (
        <Button variant="ghost" size="xs" className="-mt-0.5 shrink-0" disabled={busy} onClick={() => void undo()}>
          <BusyLabel busy={busy} label={row.undo.label ?? "Undo"} />
        </Button>
      ) : null}
    </li>
  );
}
