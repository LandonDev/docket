import { useEffect, useRef, useState } from "react";
import type { LinkProposal } from "@shared/linkProposal";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { useEnvironments, useEnvironmentStatuses } from "../../lib/connection/status";
import { useLinksMay } from "../../lib/linkMay";
import { linkIdOfHost } from "../shell/actions";
import { useLocalHost } from "./useLinks";
import { pressRow, readProposal, type Result } from "./proposal";

export function ProposalCard({ proposal }: { proposal: LinkProposal }) {
  const local = useLocalHost();
  const may = useLinksMay();
  const statuses = useEnvironmentStatuses();
  const environments = useEnvironments();
  const [results, setResults] = useState<Result[]>([]);
  const [checked, setChecked] = useState<Set<number> | null>(null);
  const [errors, setErrors] = useState<Map<number, string>>(new Map());
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [revision, refresh] = useState(0);
  const { rows } = proposal;
  const repoIds = rows.map(({ repo }) => linkIdOfHost(repo.host, local ?? null));
  const homeIds = rows.map(({ job }) => linkIdOfHost(job.host, local ?? null));
  const writable = homeIds.map(id => !!id && may(id, "work.links.set"));
  // Subscribe to reach and permission changes, not unrelated host activity.
  const connection = [...homeIds, ...repoIds].map(id => id && statuses.get(id)?.transport).join();
  const access = writable.join();

  useEffect(() => {
    if (local === undefined || busy) return;
    let current = true;
    void readProposal(proposal, local).then(next => {
      if (!current || lock.current) return;
      const visible = next.map((result, i): Result => {
        const id = repoIds[i];
        const status = id ? statuses.get(id) : undefined;
        if (result.state === "ready" && (!id || (status && status.transport !== "open"))) {
          return { state: "unavailable", reason: "Out of reach" };
        }
        return result;
      });
      setResults(visible);
      // Only the first read can add ticks. A reconnect must never add to a press.
      setChecked(before => new Set(visible.flatMap((row, i) =>
        row.state === "ready" && writable[i] && (!before || before.has(i)) ? [i] : [],
      )));
    });
    return () => { current = false; };
  }, [proposal, local, connection, access, revision, busy]);

  const done = !busy && results.some(r => r.grant);
  const selectable = (i: number) => writable[i] && results[i]?.state === "ready" && (!done || errors.has(i));
  const selected = rows.flatMap((_, i) => selectable(i) && checked?.has(i) ? [i] : []);
  const linked = rows.flatMap((_, i) => writable[i] && results[i]?.state === "linked" ? [i] : []);
  const count = selected.length;
  const loading = results.length !== rows.length;
  const unavailable = results.some(r => r.state === "unavailable");

  async function press(undo: boolean) {
    if (local === undefined || lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      for (const index of undo ? linked : selected) {
        try {
          const next = await pressRow(proposal, index, local, undo ? results[index].grant : undefined);
          setResults(before => before.map((r, i) => i === index ? next : r));
          setErrors(before => { const after = new Map(before); after.delete(index); return after; });
        } catch {
          setErrors(before => new Map(before).set(index, undo ? "Couldn’t undo" : "Couldn’t link"));
        }
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <section aria-label="Proposed links" className="my-2 min-w-0 rounded-xl border border-border p-3 text-[13px] leading-5 [overflow-wrap:anywhere]">
      <h3 className="font-medium">Proposed links</h3>
      {rows.length > 0 && <p className="mb-2 text-muted-foreground">Threads in each job and repo can read each other’s work and start threads.</p>}
      {rows.map(({ repo, job }, i) => {
        const result = results[i];
        const state = result?.state;
        const duplicate = rows.some(other => other.repo.name === repo.name && other.repo.key !== repo.key);
        const computer = duplicate ? environments.find(e => e.id === repoIds[i])?.name ?? repo.host : null;
        const label = computer ? `${repo.name} (${computer})` : repo.name;
        const pick = selectable(i);
        const status = (state === "ready" || state === "linked" ? errors.get(i) : undefined) ?? result?.reason ?? (state === "linked" ? "Linked" : state === "already" ? "Already linked" :
          state === "removed" ? "Removed" : done && !pick ? "Skipped" : "");
        return (
          <label key={i} className="flex min-h-8 items-center gap-2 py-1 pointer-coarse:min-h-11">
            {pick ? <Checkbox checked={!!checked?.has(i)} disabled={busy} aria-label={`${label} to ${job.name}`}
              onCheckedChange={on => setChecked(before => {
                const next = new Set(before);
                if (on) next.add(i);
                else next.delete(i);
                return next;
              })} /> : <span className="size-4 shrink-0" />}
            <span className="min-w-0 flex-1"><bdi>{repo.name}</bdi>{computer && <span className="text-muted-foreground"> (<bdi>{computer}</bdi>)</span>} → <bdi>{job.name}</bdi></span>
            {status && <span className={errors.has(i) ? "text-destructive" : "text-muted-foreground"}>{status}</span>}
          </label>
        );
      })}
      {(proposal.unresolved.length > 0 || proposal.missed.length > 0) && (
        <div className="mt-2 border-t border-border pt-2">
          {proposal.missed.map((name, i) => <p key={i}>Couldn’t check {name}.</p>)}
          {proposal.unresolved.length > 0 && <h4 className="font-medium not-first:mt-2">Couldn’t match</h4>}
          {proposal.unresolved.map((line, i) => <p key={i}>{line}</p>)}
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2 empty:hidden" aria-live="polite">
        {loading ? "Checking links…" : <>
          {rows.some((_, i) => selectable(i)) &&
            <Button disabled={!count || busy} onClick={() => void press(false)}>Link {count}</Button>}
          {busy && <span>Saving…</span>}
          {done && !errors.size && results.some(r => r.state === "linked") && <span>Done</span>}
          {linked.length > 0 && <Button variant="secondary" disabled={busy} onClick={() => void press(true)}>Undo</Button>}
          {unavailable && <Button variant="ghost" disabled={busy} onClick={() => refresh(n => n + 1)}>Retry</Button>}
          {rows.some((_, i) => !writable[i] && results[i]?.state === "ready") && <span>Link on a computer with access.</span>}
          {!rows.length && <span>No new links.</span>}
        </>}
      </div>
    </section>
  );
}
