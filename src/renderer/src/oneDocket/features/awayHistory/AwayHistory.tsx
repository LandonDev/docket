import { sessionStore, useSessionMeta, useWanted } from "../../../lib/tcserver/store";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { shownProject } from "../project/shown";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CATALOG, type ProviderId } from "@server/shared/catalog";
import { ChevronLeft, ChevronRight, Moon } from "../../../chrome/icons";
import { HostGlyph } from "../../../chrome/HostGlyph";
import { Tip } from "../../../components/tip";
import { Facts } from "../../../surfaces/settings/hosts/Facts";
import { Region } from "../../../components/bones";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { dayTime } from "../../../lib/duration";
import { choose } from "../../../lib/workSwitch";
import { ModelMark } from "../../../surfaces/threads/ModelMark";
import { TypeGlyph } from "../../../surfaces/threads/TypeGlyph";
import { canEscape } from "../../frame/Frame";
import { threadKey } from "../../navigation/routes";
import { useResultPlaces } from "../results/places";
import type { FramePorts, WorkspaceKey } from "../../ports";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { coverFrame, frameCovered } from "../../../lib/paneCover";
import { onAwayHistoryDoor } from "./door";
import { watchHistory, type History, type RecordRow } from "./history";
import "./history.css";

const labels = { decision: "Decision", question: "Answered", approval: "Skipped while away", allowed: "Allowed" };
const availability = {
  offline: "is offline.",
  unsupported: "needs an update to show history.",
  denied: "didn’t grant access to history.",
  failed: "did not answer.",
  loading: "is loading history.",
};

export function matching(rows: RecordRow[], query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/);
  if (!terms[0]) return rows;
  return rows.filter((row) => {
    const text = [row.away.text, labels[row.away.kind], row.title, row.workspace, row.project, row.name, row.model, dayTime(row.ts)]
      .join(" ")
      .toLowerCase();
    return terms.every((word) => text.includes(word));
  });
}

/** The project a notice's thread is in, by this window's own rows: the host's page names the row under a repo. */
function projectNow(identity: FramePorts["identity"], thread: SessionMeta | null): string | null {
  const { projects } = workspaceStore.getSnapshot();
  const filed = thread?.projectId ? projects.find((each) => each.id === thread.projectId && each.environmentId === thread.environmentId) : undefined;
  return shownProject(identity, filed) ?? null;
}

export function Result({ row, identity, visit }: { row: HistoryItem; identity: FramePorts["identity"]; visit: () => void }) {
  // A thread archived since still says its project: this window asks for the ones it draws.
  useWanted([row.sessionId]);
  const project = projectNow(identity, useSessionMeta(row.sessionId));
  const { title, workspace, mixed, environmentId, model, provider, ts, away } = row;
  // Keep the entire original string. Only vary the weight when the
  // decision and the reason have a clear boundary.
  const split = away.text.search(/ because |(?<=\?) /i);
  return (
    <Button
      data-away-key={row.key}
      variant="ghost"
      className="away-result grid h-auto w-full items-start gap-x-4 gap-y-2 rounded-none border-t border-border px-2 py-3 text-left whitespace-normal"
      onClick={visit}
    >
      <Tip label={new Date(ts).toLocaleString()}>
        <time dateTime={new Date(ts).toISOString()} className="text-right text-xs font-normal text-muted-foreground tabular-nums">
          {dayTime(ts)}
        </time>
      </Tip>
      <span className="flex min-w-0 flex-col gap-2 [overflow-wrap:anywhere]">
        <span className="font-medium">
          {away.kind !== "decision" && <span className="me-2 font-normal text-muted-foreground">{labels[away.kind]}</span>}
          {split < 0 ? (
            away.text
          ) : (
            <>
              {away.text.slice(0, split)}
              <span className="font-normal text-muted-foreground">{away.text.slice(split)}</span>
            </>
          )}
        </span>
        <span className="flex flex-wrap items-start justify-between gap-2 text-xs font-normal text-muted-foreground">
          <span className="flex min-w-0 flex-1 items-start gap-2">
            <TypeGlyph type={row.threadType} className="mt-px size-3.5" />
            <span className="min-w-0">
              <span className="block text-foreground">{title || "Untitled thread"}</span>
              <Facts
                className="mt-1"
                parts={[
                  workspace,
                  project !== workspace && project,
                  mixed && <HostGlyph environmentId={environmentId} />,
                ]}
              />
            </span>
          </span>
          {Object.hasOwn(CATALOG, provider) && <ModelMark className="max-w-[45%]" meta={{ provider: provider as ProviderId, model }} />}
        </span>
      </span>
      <ChevronRight aria-hidden className="self-center text-muted-foreground" />
    </Button>
  );
}

function LoadingRows() {
  return [0, 1, 2].map((i) => (
    <div key={i} className="away-result grid items-start gap-x-4 gap-y-2 border-t border-border px-2 py-3">
      <time className="text-right text-xs">00:00</time>
      <div className="flex flex-col gap-2">
        <span>Decision and reason for the choice</span>
        <span className="text-xs">Source thread</span>
        <span className="text-xs">Workspace and project</span>
      </div>
      <ChevronRight className="size-4 self-center" />
    </div>
  ));
}

type HistoryItem = RecordRow & { workspaceKey?: WorkspaceKey; mixed?: boolean };

function HistoryView({ hidden, close, open, ports }: {
  hidden: boolean;
  close: () => void;
  ports: FramePorts;
  open: (row: HistoryItem) => void;
}) {
  const [history, setHistory] = useState<History>({ rows: [], hosts: [] });
  const [attempt, retry] = useState(0);
  const [query, search] = useState("");
  const [limit, show] = useState(50);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => watchHistory(setHistory), [attempt]);
  const places = useResultPlaces(ports);
  const results = useMemo(() => {
    return matching(history.rows.map(row => {
      const place = places.get(threadKey(row));
      const project = projectNow(ports.identity, sessionStore.metaOf(row.sessionId));
      return place ? { ...row, ...place, workspace: place.label, project } : { ...row, project };
    }), query);
  }, [history.rows, query, places, ports.identity]);
  const pending = history.hosts.some((h) => h.state === "loading");

  const available = history.hosts.some((h) => h.state === "online");
  const bookmark = useRef<{ key: string; top: number } | null>(null);
  useLayoutEffect(() => {
    if (hidden || !bookmark.current || !list.current) return;
    const { key, top } = bookmark.current;
    bookmark.current = null;
    list.current.scrollTop = top;
    const saved = Array.from(list.current.querySelectorAll<HTMLButtonElement>(".away-result")).find(
      (button) => button.dataset.awayKey === key,
    );
    (saved ?? list.current.parentElement?.querySelector("input"))?.focus({ preventScroll: true });
  }, [hidden]);
  const visit = (row: RecordRow) => {
    bookmark.current = { key: row.key, top: list.current?.scrollTop ?? 0 };
    open(row);
  };
  return (
    <section
      aria-label="Away history"
      data-away-history={hidden ? undefined : ""}
      hidden={hidden}
      className="z-20 col-span-full row-start-2 row-end-3 flex min-h-0 min-w-0 flex-col bg-background text-[13px]"
    >
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
        <Button size="icon-sm" variant="ghost" aria-label="Back from Away history" onClick={close}>
          <ChevronLeft />
        </Button>
        <Moon aria-hidden className="size-3.5 text-muted-foreground" />
        <h2 className="font-medium">Away history</h2>
      </header>
      <div className="mx-auto flex min-h-0 w-full max-w-[768px] flex-1 flex-col px-3 pt-6 sm:px-6">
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
        <div ref={list} className="mt-3 min-h-0 flex-1 overflow-x-hidden overflow-y-auto pb-4">
          <div role="status" className="text-muted-foreground">
            {history.hosts.filter((host, i, hosts) => hosts.findIndex(h => h.state === host.state) === i).map(
              (h) =>
                h.state !== "online" &&
                (h.state !== "loading" || history.rows.length > 0) && (
                  <div key={h.environmentId} className="flex items-center justify-between gap-2 py-2">
                    <span className={"min-w-0 [overflow-wrap:anywhere]" + (h.state === "failed" ? " text-destructive" : "")}>
                      A computer {availability[h.state]}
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
          <Region loading={pending && !history.rows.length} bones={<LoadingRows />} label="Loading Away history" snap>
            {results.slice(0, limit).map((row) => (
              <Result key={row.key} row={row} identity={ports.identity} visit={() => visit(row)} />
            ))}
          </Region>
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

// Pages opens this page. The slot stays in the header for the way back from a
// thread opened here. Use the frame's content rows for the page, leaving the
// underlying pane, its drafts and its scroll intact.
export function AwayHistory({ ports }: { ports: FramePorts }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const route = ports.getRoute();
  const atSource = !!source && route.kind === "thread" && source === threadKey(route.thread);
  const reached = useRef(false);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(
    () =>
      onAwayHistoryDoor(() => {
        const active = document.activeElement;
        opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
        choose();
        setSource(null);
        setRoot(anchor.current?.closest<HTMLElement>(".one-window") ?? null);
      }),
    [],
  );
  useLayoutEffect(() => {
    if (atSource) reached.current = true;
    else if (source && reached.current) {
      setRoot(null);
      setSource(null);
    }
  }, [atSource, source]);
  function close() {
    setSource(null);
    setRoot(null);
    // Focus goes back to what opened it while that still stands, else to the Pages door, whose list or menu held the row.
    const from = opener.current?.isConnected ? opener.current : root?.querySelector<HTMLElement>(".one-pages");
    from?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!root) return;
    if (source) {
      // Only handle Escape after the frame has opened this specific thread.
      // Editors, dialogs and pending lookups keep their own Escape behavior.
      if (!atSource) return;
      const restore = (event: KeyboardEvent) => {
        if (event.repeat || frameCovered() || !canEscape(event)) return;
        event.preventDefault();
        setSource(null);
      };
      document.addEventListener("keydown", restore);
      return () => document.removeEventListener("keydown", restore);
    }
    // Keep the cover explicit. A :has() on the window restyles every hidden
    // tab when focus moves anywhere in the conversation.
    root.setAttribute("data-show-away", "");
    const uncover = frameCovered() ? undefined : coverFrame(close);
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.repeat || event.isComposing || event.defaultPrevented) return;
      if (!(event.target instanceof Element && event.target.closest("[data-away-history]"))) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    const other = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(".one-top")) setRoot(null);
    };
    root.addEventListener("keydown", escape, true);
    root.addEventListener("click", other, true);
    return () => {
      root.removeAttribute("data-show-away");
      uncover?.();
      root.removeEventListener("keydown", escape, true);
      root.removeEventListener("click", other, true);
    };
  }, [root, source, atSource]);
  return (
    <>
      <span ref={anchor} hidden />
      {source && (
        <Tip label="Back to Away history" side="bottom">
          <Button
            variant="ghost"
            size="sm"
            className="away-trigger"
            aria-label="Back to Away history"
            onClick={() => {
              if (!atSource) choose();
              setSource(null);
            }}
          >
            <ChevronLeft />
            <span>Away history</span>
          </Button>
        </Tip>
      )}
      {root &&
        createPortal(
          <HistoryView
            hidden={!!source}
            close={close}
            ports={ports}
            open={({ host, sessionId, workspaceKey }) => {
              const ref = { host, sessionId };
              reached.current = false;
              setSource(threadKey(ref));
              if (workspaceKey) ports.navigate({ version: 2, kind: "thread", thread: ref, workspaceKey });
              else ports.openThread(ref);
            }}
          />,
          root,
        )}
    </>
  );
}
