import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CATALOG, type ProviderId } from "@server/shared/catalog";
import { ChevronLeft, ChevronRight, Moon } from "../../../chrome/icons";
import { HostGlyph } from "../../../chrome/HostGlyph";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { dayTime } from "../../../lib/duration";
import { choose } from "../../../lib/workSwitch";
import { ModelMark } from "../../../surfaces/threads/ModelMark";
import { TypeGlyph } from "../../../surfaces/threads/TypeGlyph";
import type { FramePorts } from "../../ports";
import { coverFrame, frameCovered } from "../../switch/cover";
import { watchHistory, type History, type RecordRow } from "./history";
import "./history.css";

const labels = { decision: "Decision", question: "Answered", approval: "Denied", allowed: "Allowed" };
const availability = {
  offline: "is offline",
  unsupported: "needs an update to show history",
  denied: "didn’t grant access to history",
  failed: "couldn’t load history",
  loading: "is loading history",
};

export function matching(rows: RecordRow[], query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/);
  if (!terms[0]) return rows;
  return rows.filter((row) => {
    const text = [
      row.away.text,
      labels[row.away.kind],
      row.title,
      row.workspace,
      row.project,
      row.name,
      row.model,
      dayTime(row.ts),
    ]
      .join(" ")
      .toLowerCase();
    return terms.every((word) => text.includes(word));
  });
}

function Result({ row, visit }: { row: RecordRow; visit: () => void }) {
  const { title, project, workspace, name, environmentId, model, provider, ts, away } = row;
  return (
    <Button
      variant="ghost"
      className="away-result grid h-auto w-full items-start gap-x-4 gap-y-2 rounded-none border-t border-border px-2 py-3.5 text-left whitespace-normal"
      onClick={visit}
    >
      <time
        dateTime={new Date(ts).toISOString()}
        title={new Date(ts).toLocaleString()}
        className="text-right text-xs font-normal text-muted-foreground tabular-nums"
      >
        {dayTime(ts)}
      </time>
      <span className="flex min-w-0 flex-col gap-2 [overflow-wrap:anywhere]">
        <span className="font-semibold">
          {away.kind !== "decision" && <span className="me-2 font-normal text-muted-foreground">{labels[away.kind]}</span>}
          {away.text}
        </span>
        <span className="flex flex-wrap items-start justify-between gap-1.5 text-xs font-normal text-muted-foreground">
          <span className="flex min-w-0 flex-1 items-start gap-2">
            <TypeGlyph type={row.threadType} className="mt-px size-3.5" />
            <span className="min-w-0">
              <span className="block text-foreground">{title || "Untitled thread"}</span>
              <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                {workspace && <span>{workspace}</span>}
                {project && <span>{project}</span>}
                <span className="inline-flex min-w-0 items-center gap-1">
                  <HostGlyph environmentId={environmentId} bare />
                  {name}
                </span>
              </span>
            </span>
          </span>
          {Object.hasOwn(CATALOG, provider) && (
            <ModelMark className="max-w-[45%]" meta={{ provider: provider as ProviderId, model }} />
          )}
        </span>
      </span>
      <ChevronRight aria-hidden className="self-center text-muted-foreground" />
    </Button>
  );
}

export function HistoryView({ close, open }: { close: () => void; open: FramePorts["openThread"] }) {
  const [history, setHistory] = useState<History>({ rows: [], hosts: [] });
  const [attempt, retry] = useState(0);
  const [query, search] = useState("");
  const [limit, show] = useState(50);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => watchHistory(setHistory), [attempt]);
  const results = useMemo(() => matching(history.rows, query), [history.rows, query]);
  const pending = history.hosts.some((h) => h.state === "loading");
  const available = history.hosts.some((h) => h.state === "online");
  const visit = (row: RecordRow) => open({ host: row.host, sessionId: row.sessionId });
  return (
    <section
      aria-label="Away history"
      data-away-history=""
      className="z-20 col-span-full row-start-2 row-end-4 flex min-h-0 min-w-0 flex-col bg-background text-[13px]"
    >
      <div className="mx-auto flex min-h-0 w-full max-w-[752px] flex-1 flex-col px-3 sm:px-4">
        <div className="flex items-center gap-2 py-3">
          <Button size="icon" variant="ghost" aria-label="Back from Away history" onClick={close}>
            <ChevronLeft />
          </Button>
          <h2 className="font-semibold">Away history</h2>
        </div>
        <Input
          autoFocus
          aria-label="Search Away history"
          placeholder="Search decisions, threads or workspaces"
          value={query}
          onChange={(e) => {
            search(e.target.value);
            show(50);
            if (list.current) list.current.scrollTop = 0;
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.repeat) return;
            if (e.key === "Enter" && results[0]) visit(results[0]);
            if (e.key === "ArrowDown") {
              e.preventDefault();
              list.current?.querySelector<HTMLButtonElement>(".away-result")?.focus();
            }
          }}
        />
        <div ref={list} className="mt-3 min-h-0 flex-1 overflow-y-auto pb-4">
          <div role="status" className="text-muted-foreground">
            {history.hosts.map(
              (h) =>
                h.state !== "online" && (
                  <div key={h.environmentId} className="flex items-center justify-between gap-2 py-2">
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {h.name} {availability[h.state]}
                    </span>
                    {h.state === "failed" && (
                      <Button variant="ghost" size="sm" onClick={() => retry((n) => n + 1)}>
                        Retry
                      </Button>
                    )}
                  </div>
                ),
            )}
            {!history.hosts.length && <p className="py-4">No computers connected.</p>}
            {!pending && available && !results.length && (
              <p className="py-4">{query.trim() ? "No matching decisions." : "No decisions recorded yet."}</p>
            )}
          </div>
          {results.slice(0, limit).map((row) => (
            <Result key={row.key} row={row} visit={() => visit(row)} />
          ))}
          {results.length > limit && (
            <Button variant="ghost" className="my-2" onClick={() => show((n) => n + 50)}>
              Show more
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

// The feature slot lives in the header. Use the frame's content rows for
// the page, leaving the underlying pane, its drafts and its scroll intact.
export function AwayHistory({ ports }: { ports: FramePorts }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  function close() {
    setRoot(null);
    trigger.current?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!root) return;
    const uncover = frameCovered() ? undefined : coverFrame(close);
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      if (!(event.target instanceof Element && event.target.closest("[data-away-history], .away-trigger"))) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    const other = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(".one-top") && !event.target.closest(".away-trigger"))
        setRoot(null);
    };
    root.addEventListener("keydown", escape, true);
    root.addEventListener("click", other, true);
    return () => {
      uncover?.();
      root.removeEventListener("keydown", escape, true);
      root.removeEventListener("click", other, true);
    };
  }, [root]);
  return (
    <>
      <Button
        ref={trigger}
        variant="ghost"
        size="sm"
        className="away-trigger"
        title="Away history"
        aria-label="Away history"
        aria-expanded={!!root}
        onClick={(event) => {
          if (root) return close();
          choose();
          setRoot(event.currentTarget.closest<HTMLElement>(".one-window"));
        }}
      >
        <Moon />
        <span>Away history</span>
      </Button>
      {root &&
        createPortal(
          <HistoryView
            close={close}
            open={(ref) => {
              setRoot(null);
              ports.openThread(ref);
            }}
          />,
          root,
        )}
    </>
  );
}
