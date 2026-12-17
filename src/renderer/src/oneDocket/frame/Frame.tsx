import { coverFrame } from "../../lib/paneCover";
import { useRailRecents } from "../../stores/project";
import { normalizeProjectPath } from "../../lib/recents";
import { shell } from "../../stores/shell";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Blocks, ChevronLeft, Inbox, Layers, PanelLeft, Plus, Search, Settings } from "../../chrome/icons";
import { RowsMenu, type MenuRow } from "../../chrome/menuRows";
import { IconButton, TrafficLightSpacer } from "../../chrome/TitleBar";
import { WindowControls } from "../../chrome/WindowControls";
import { StatusMark } from "../../components/ui/status";
import { Spinner } from "../../components/ui/spinner";
import { Button } from "../../components/ui/button";
import { useTabGroupLabels } from "../../hooks/useTabGroupLabels";
import { registry } from "../../lib/connection";
import { bareKey } from "../../lib/keys";
import { isWebMode } from "../../lib/native";
import { placeState } from "../../lib/placeScheme";
import { leaveParked } from "../../lib/parked";
import { useLastSeen, useSeenFloor } from "../../lib/sessionSeen";
import type { WorkspaceMeta } from "../../lib/tcserver/types";
import { useSessionMetas } from "../../lib/tcserver/store";
import { workspaceByPath, workspaceIdOf, workspaceLabelKey, workspaceNameAt } from "../../lib/tcserver/workspaces";
import { housedIds, threadRow } from "../../lib/workspaceSessions";
import { choose, stillChosen, workViewNow } from "../../lib/workSwitch";
import { workPlaceRows } from "../../lib/workPlaces";
import { TypeGlyph } from "../../surfaces/threads/TypeGlyph";
import { workViewRows } from "../../work/views/registry";
import type { ActivitySnapshot } from "../features/activity/activity";
import { activityRoots, section as activitySection } from "../features/sidebar/scope";
import { placeAlive, restorePlace } from "../../stores/placeVisits";
import { bringThreadForward } from "../../lib/openWorkChild";
import { useShownSubagent } from "../../lib/shownSubagent";
import { displayedRoute, overviewCaller } from "../navigation/overviewCaller";
import { pendingVisit } from "../navigation/history";
import { allowedPage, loadThreadOwner, provisional, openNative, type Failure, type RailEntry } from "../navigation/native";
import { refKey, threadKey, validRoute, type Mode, type Route, type ThreadRef, type Utility } from "../navigation/routes";
import { usePlaces } from "../navigation/usePlaces";
import type { FramePorts, SlotName } from "../ports";
import { joinActivity } from "../ports/features";
import { useFeatures } from "../ports/useFeatures";
import { Boundary, type FrameProps } from "./Mount";
import { groupedRows, type Row } from "./rows";
import { WorkspaceRow } from "./WorkspaceRow";
import "./frame.css";

const overviewRoute = { version: 1, kind: "overview" } as const;
const utility = (utility: Utility): Route => ({ version: 1, kind: "utility", utility });
const chats: Route = { version: 1, kind: "chats", scope: "global", target: null };

export function canEscape(event: KeyboardEvent) {
  return (
    event.key === "Escape" &&
    bareKey(event) &&
    !event.defaultPrevented &&
    !event.isComposing &&
    !event.repeat &&
    event.keyCode !== 229 &&
    !(
      event.target instanceof Element &&
      event.target.closest("input,textarea,select,[contenteditable],.monaco-editor,.xterm,[role=textbox],[role=combobox],[role=listbox],[data-driving],[aria-haspopup][aria-expanded=true]")
    ) &&
    // Files and Messages keep listboxes mounted. Only a popup or the focused list owns Escape.
    !Array.from(
      document.querySelectorAll(
        "[role=dialog],[role=menu],[role=alertdialog],dialog[open],[data-slot=select-content],[data-slot=popover-content],[data-slot=dropdown-menu-content],[data-base-ui-portal] [role=listbox],[data-base-ui-portal] [data-open]",
      ),
    ).some((node) => !node.closest("[hidden],[inert],[aria-hidden=true],[data-parked],[data-closed]"))
  );
}

export default function Frame({ actions, park, railRef, backRef, nativeOverlay, activityOpen, setActivityOpen }: FrameProps) {
  const { slots, catalogSnapshot: catalog, activitySnapshot: activity, ...providers } = useFeatures();
  const { workspaces, projects, current, target, host, local, statuses, workHosts, cwd, location, route, places, index } = usePlaces(catalog);
  const child = useShownSubagent(route.kind === "thread" ? route.thread.sessionId : null);
  const displayed = displayedRoute(route, child, host);
  const displayedKey = displayed.kind === "thread" ? threadKey(displayed.thread) : null;
  const visitLocation = JSON.stringify([location, child?.id]);
  const lookup = useRef<number | null>(null);
  const openingId = useRef<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [showWait, setShowWait] = useState(false);
  useEffect(() => {
    if (!opening) return setShowWait(false);
    const timer = setTimeout(() => setShowWait(true), 300);
    return () => clearTimeout(timer);
  }, [opening]);
  function cancelLookup() {
    openingId.current = null;
    lookup.current = null;
    setOpening(false);
  }
  const [retrying, setRetrying] = useState<number | null>(null);
  const [failure, fail] = useState<(Failure & { route: Route; mode: Mode; rail?: RailEntry }) | null>(null);
  const caller = useRef<(ReturnType<typeof overviewCaller> & { location: string }) | null>(null);
  const [overview, showOverview] = useState(false);
  const [visited, visit] = useState(false);
  // A late slot must not replace a focused fallback row during a retry
  // or a thread round trip. Upgrade on the next fresh Overview visit.
  const [fallbackVisit, keepFallback] = useState(false);
  const fallbackOverview = fallbackVisit || !slots.overview;
  const [returnTo, remember] = useState<string | null>(null);
  const transition = useRef<typeof placeState.pending>(null);
  const cancelled = useRef<typeof placeState.pending>(null);
  const pending = useRef<ReturnType<typeof pendingVisit>>(null);
  const [previewed, setPreview] = useState<ThreadRef | null>(null);
  function preview(next: ThreadRef | null) {
    if (next) {
      choose();
      cancelLookup();
      clearFailure();
      pending.current = null;
      remember(null);
      cancelled.current = placeState.pending;
      transition.current = null;
    }
    setPreview(next);
  }
  const focus = useRef<HTMLElement | null>(null);
  const alertOrigin = useRef<HTMLElement | null>(null);
  const alert = useRef<HTMLDivElement>(null);
  function dismissFailure() {
    // If the original destination is gone, dismissing its error lets the
    // next Back leave the list. Retry still uses the exact original address.
    if (failure?.mode === "restore" && overview) caller.current = null;
    clearFailure();
  }
  function clearFailure() {
    if (alert.current?.contains(document.activeElement)) alertOrigin.current?.focus({ preventScroll: true });
    fail(null);
    setRetrying(null);
  }
  const directory = useRef<HTMLDivElement>(null);

  const metas = useSessionMetas();
  const seen = useLastSeen();
  const floor = useSeenFloor();
  const labels = useTabGroupLabels();
  const active = target ? refKey(target) : "";
  const joined = useMemo(() => {
    if (!activity) return [];
    if (catalog) return joinActivity(catalog, activity);
    return activity.rows.map((row) => ({ row, workspace: undefined, project: undefined }));
  }, [catalog, activity]);
  const threads = useMemo(() => {
    const housed = housedIds(metas);
    const byThread = new Map(joined.map((item) => [threadKey(item.row.ref), item]));
    return metas
      .filter((m) => !m.archived && !m.parentId && !housed.has(m.id))
      .map((m) => {
        const ref = { host: host(m.environmentId), sessionId: m.id };
        const match = byThread.get(threadKey(ref));
        const workspaceId = workspaceIdOf(m, projects, workspaces);
        const workspace = match?.workspace && match.row.workspace ? match.row.workspace : workspaceId && { host: ref.host, workspaceId };
        const native = threadRow(m, seen, floor);
        const step = match?.row.latestStep ?? match?.row.currentTask;
        return {
          ...native,
          ref,
          key: workspace ? refKey(workspace) : "",
          needsYou: native.needsYou || match?.row.needsYou === true,
          activity: typeof step === "string" && step ? step : native.activity,
        };
      });
  }, [metas, joined, projects, workspaces, seen, floor, host]);
  const counts = useMemo(() => {
    const byKey = new Map<string, number>();
    let unread = 0,
      running = 0;
    // A resting master can have a running child. Count the same roots as
    // Overview once its provider and slot register, retaining the native fallback.
    if (slots.overview && !(overview && fallbackVisit) && activity) {
      const roots = activityRoots(undefined, activity as ActivitySnapshot, undefined, seen, floor);
      for (const item of roots.values()) {
        const group = activitySection(item);
        if (item.unread) unread++;
        if (group === "Running") running++;
        if (!item.unread && group !== "Running" && group !== "Needs you") continue;
        const key = item.row.workspace ? refKey(item.row.workspace) : "";
        byKey.set(key, (byKey.get(key) ?? 0) + 1);
      }
      return { byKey, unread, running };
    }
    for (const t of threads) {
      if (t.unread) unread++;
      if (t.running) running++;
      if (t.unread || t.running || t.needsYou) byKey.set(t.key, (byKey.get(t.key) ?? 0) + 1);
    }
    return { byKey, unread, running };
  }, [threads, slots.overview, overview, fallbackVisit, activity, seen, floor]);
  const recents = useRailRecents();
  const visiblePaths = useMemo(() => new Set(recents.map(row => row.path)), [recents]);
  const native = workspaces
    .filter((w) => (w.kind !== "work" || workHosts.has(w.environmentId)) && workspaceByPath(workspaces, w.path) === w)
    .map((w) => {
      const target = { host: host(w.environmentId), workspaceId: w.id };
      const key = refKey(target);
      return {
        target,
        path: normalizeProjectPath(w.path),
        label: index.get(key)?.label || workspaceNameAt(workspaces, w.path, labels) || w.name,
        glyph: workspaceLabelKey(workspaces, w.path, w.name),
        environmentId: w.environmentId,
        hostName: registry.environment(w.environmentId)?.name ?? w.environmentId,
        count: counts.byKey.get(key) ?? 0,
        offline: statuses.get(w.environmentId)?.transport !== "open",
      };
    });

  const rows = groupedRows(native.filter(row => visiblePaths.has(row.path)), catalog, active);

  // Keep the same cover through an Overview to Activity switch. Even a synchronous
  // reveal between those screens could mark the hidden pane read on the host.
  const covered = overview || activityOpen;
  useLayoutEffect(() => {
    if (!covered) return;
    return coverFrame(() => {
      choose();
      cancelLookup();
      clearFailure();
      showOverview(false);
      setActivityOpen(false);
      preview(null);
    });
  }, [covered, setActivityOpen]);
  useLayoutEffect(() => {
    park(overview);
    if (overview) {
      const prior = focus.current;
      const landing = prior?.isConnected ? prior : directory.current;
      landing?.focus({ preventScroll: true });
    }
    return () => park(false);
  }, [overview, park]);
  useLayoutEffect(() => {
    if (overview) leaveParked();
  }, [overview]);
  useLayoutEffect(() => {
    // A passive refresh can resolve the previous pane while an open is
    // still pending. Only the requested thread or a newer action wins.
    if (lookup.current !== null && stillChosen(lookup.current, null, "") &&
        !(displayed.kind === "thread" && displayed.thread.sessionId === openingId.current)) return;
    // A native shortcut or rail click must also uncover the destination.
    transition.current = null;
    cancelLookup();
    pending.current?.(displayed);
    pending.current = null;
    showOverview(false);
    preview(null);
    remember((id) => (id === displayedKey ? id : null));
    setActivityOpen(false);
    clearFailure();
  }, [visitLocation, nativeOverlay, setActivityOpen]);
  useEffect(() => {
    const wide = window.matchMedia?.("(min-width: 761px)");
    const resize = () => {
      if (wide?.matches) setActivityOpen(false);
    };
    wide?.addEventListener?.("change", resize);
    return () => {
      wide?.removeEventListener?.("change", resize);
      setActivityOpen(false);
    };
  }, [setActivityOpen]);

  function stopOpening() {
    if (lookup.current !== null && stillChosen(lookup.current, null, "")) {
      choose();
      cancelled.current = placeState.pending;
    }
    cancelLookup();
    pending.current = null;
    remember(!overview && returnTo ? displayedKey : null);
  }
  function closePreview() {
    preview(null);
    const row = focus.current;
    (row?.isConnected ? row : directory.current)?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    // A missing task also closes the sheet. Only an actual dismissal
    // supersedes an open that is waiting on a host or a theme change.
    const dismiss = (event: Event) => {
      if (workViewNow()?.view !== "tasks" || !(event.target instanceof Element)) return;
      const target = event.target;
      if (event instanceof KeyboardEvent) {
        if (event.key === "Escape" && target.closest('[data-slot="sheet-content"]')) choose();
      } else if (event.type === "click" ? target.closest('[data-slot="sheet-close"]') : target.closest('[data-slot="sheet-overlay"]')) {
        choose();
      }
    };
    const dismissEvents = ["click", "pointerdown", "keydown"];
    for (const type of dismissEvents) window.addEventListener(type, dismiss, true);
    // A popup can unmount in the target handler before the event bubbles here.
    const claimed = new WeakSet<KeyboardEvent>();
    const capture = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !canEscape(e)) claimed.add(e);
    };
    window.addEventListener("keydown", capture, true);
    const escape = (e: KeyboardEvent) => {
      if (!claimed.has(e) && canEscape(e) && backRef.current?.()) e.preventDefault();
    };
    window.addEventListener("keydown", escape);
    return () => {
      // Only retire this frame’s pending navigation.
      if ((transition.current && transition.current === placeState.pending) ||
          (lookup.current !== null && stillChosen(lookup.current, null, ""))) choose();
      lookup.current = null;
      backRef.current = null;
      for (const type of dismissEvents) window.removeEventListener(type, dismiss, true);
      window.removeEventListener("keydown", capture, true);
      window.removeEventListener("keydown", escape);
    };
  }, [backRef]);

  function navigate(next: Route, mode: Mode = "push", rail?: RailEntry) {
    if (!validRoute(next)) return;
    const mine = choose();
    if (overview && document.activeElement instanceof HTMLElement && directory.current?.contains(document.activeElement)) {
      if (!document.activeElement.closest("[data-thread-preview]")) focus.current = document.activeElement;
    }
    pending.current = null;
    cancelLookup();
    if (document.activeElement instanceof HTMLElement && !alert.current?.contains(document.activeElement)) {
      alertOrigin.current = document.activeElement;
    }
    clearFailure();
    if (next.kind === "thread") {
      const before = workViewNow();
      const loading = loadThreadOwner(next.thread, local);
      if (loading) {
        lookup.current = mine;
        setOpening(true);
        void loading.then((found) => {
          if (lookup.current !== mine) return;
          cancelLookup();
          if (!stillChosen(mine, before, before?.workspaceId ?? "")) return;
          if (found) navigate(next, mode);
          else fail({ reason: "This thread is no longer available on this computer.", route: next, mode });
        });
        return;
      }
    }
    preview(null);
    if (next.kind === "overview") {
      setActivityOpen(false);
      if (!overview && !returnTo) {
        caller.current = { ...overviewCaller(displayed), location: visitLocation };
        keepFallback(!slots.overview || !activity);
        focus.current = null;
      }
      visit(true);
      showOverview(true);
      remember(null);
      return;
    }
    pending.current = pendingVisit(next, mode);
    // A Work child or a cold session can await its owner before starting the
    // theme change. Observe the native open as well as the location commit.
    const open = {
      ...actions,
      rail,
      thread: async (id: string, anchor?: number, _choice?: number, owner?: WorkspaceMeta) => {
        const request = choose();
        lookup.current = request;
        openingId.current = id;
        setOpening(true);
        try {
          await actions.thread(id, anchor, request, owner);
        } catch {
          if (lookup.current !== request) return;
          cancelLookup();
          pending.current = null;
          remember(!overview && returnTo ? displayedKey : null);
          if (stillChosen(request, null, "")) fail({ reason: "This thread could not open on this computer.", route: next, mode });
          return;
        }
        if (lookup.current !== request) return;
        if (!stillChosen(request, null, "")) return stopOpening();
        // A Work root can still be showing a child from the last visit.
        // Only uncover the requested root once this open has succeeded.
        if (overview || returnTo) bringThreadForward(id);
        if (!placeState.pending || (route.kind === "thread" && route.thread.sessionId === id)) {
          cancelLookup();
          setActivityOpen(false);
          showOverview(false);
        }
      },
    };
    const prior = placeState.pending;
    const report = (issue: Failure) => {
      transition.current = null;
      pending.current = null;
      fail({ ...issue, route: next, mode, rail });
    };
    const issue = openNative(next, open, local, places.get, providers.catalog, report);
    transition.current = prior !== placeState.pending ? placeState.pending : null;
    if (issue) return report(issue);
    // A different theme takes its old picture before committing the new pane.
    // Keep the old pane covered until the native location effect sees that commit.
    if (!placeState.pending && lookup.current === null) {
      setActivityOpen(false);
      showOverview(false);
    }
    const result = (mode === "push" && overview) || (mode === "replace" && returnTo);
    remember(result && next.kind === "thread" ? threadKey(next.thread) : null);
  }

  const intercept = () => {
    if (lookup.current !== null) stopOpening();
    else if (placeState.pending && cancelled.current !== placeState.pending && (covered || transition.current === placeState.pending)) {
      // Back cancels the outstanding change. Keep the page over the old pane
      // until another Back actually asks to see it.
      choose();
      cancelled.current = placeState.pending;
      transition.current = null;
      pending.current = null;
    } else if (failure) dismissFailure();
    else if (activityOpen) setActivityOpen(false);
    else if (previewed) closePreview();
    else if (overview) {
      const origin = caller.current;
      if (origin && origin.location !== visitLocation && (!origin.place || placeAlive(origin.place))) {
        // Keep Overview over the last result until the original pane commits.
        if (origin.place) {
          pending.current = pendingVisit(origin.route, "restore");
          const prior = placeState.pending;
          void restorePlace(origin.place, actions.activateTab).then((restored) => {
            if (!restored && caller.current === origin && !transition.current) pending.current = null;
          });
          transition.current = prior !== placeState.pending ? placeState.pending : null;
        } else navigate(origin.route, "restore");
        return true;
      }
      showOverview(false);
      remember(null);
    } else if (returnTo && route.kind !== "utility") {
      showOverview(true);
      remember(null);
    } else return false;
    return true;
  };
  const back = () => {
    if (!intercept()) actions.back();
  };
  useLayoutEffect(() => {
    backRef.current = intercept;
  });

  useLayoutEffect(() => {
    if (!railRef) return;
    railRef.current = (workspace, after) => {
      const target = { host: host(workspace.environmentId), workspaceId: workspace.id };
      navigate({ version: 1, kind: "workspace", target }, "push", { workspace, after });
    };
    return () => { railRef.current = null; };
  });

  const ports: FramePorts = {
    ...providers,
    version: 1,
    back,
    navigate,
    preview,
    previewed,
    getRoute: () => (overview ? overviewRoute : route),
    openThread: (thread, anchor) => navigate({ version: 1, kind: "thread", thread, anchor }),
  };
  function slot(name: SlotName, fallback: ReactNode = null) {
    if (name === "returnControls" && (!returnTo || covered || fallbackOverview || failure)) return fallback;
    const Component = name === "overview" && fallbackOverview ? undefined : slots[name];
    return Component ? (
      <Boundary key={name} fallback={fallback}>
        <Component ports={name === "returnControls" ? { ...ports, getRoute: () => displayed } : ports} />
      </Boundary>
    ) : (
      fallback
    );
  }
  const visible = overview && fallbackOverview ? threads.slice(0, 50).map((t) => t.ref) : route.kind === "thread" ? [route.thread] : [];
  const interests = visible.filter((t) => !provisional(t.host));
  const interestKeys = interests.map(threadKey).join(",");
  useEffect(() => providers.interest(interests), [providers.interest, interestKeys]);

  const select = (row: Row) => navigate({ version: 1, kind: "workspace", target: row.target });
  const openPage = (view: string) => target && navigate({ version: 1, kind: "page", target, page: { view } });
  const pages = () => {
    const items: MenuRow[] = [];
    if (current && allowedPage(current, "tasks")) {
      items.push({ kind: "label", label: current.name });
      for (const view of workViewRows()) items.push({ kind: "item", id: "view:" + view.id, label: view.label, icon: view.icon });
      items.push({ kind: "item", id: "loose", label: "Workspace chats" });
    } else if (current) items.push({ kind: "item", id: "loose", label: "Workspace chats" });
    if (workHosts.size) {
      items.push({ kind: "label", label: "Across Work" });
      for (const page of workPlaceRows())
        items.push({ kind: "item", id: page.id, label: page.id === "projects" ? "All projects" : page.label, icon: page.icon });
      items.push({ kind: "item", id: "workChats", label: "Work Chats" }, { kind: "item", id: "outbox", label: "Outbox" });
    }
    items.push(
      { kind: "sep" },
      ...(["inbox", "notes", "masters", "computers", "settings"] as const)
        .filter((id) => id !== "masters" || !isWebMode())
        .map((id) => ({
          kind: "item" as const,
          id,
          label: id[0]!.toUpperCase() + id.slice(1),
        })),
    );
    return items;
  };
  const pick = (id: string) => {
    if (id.startsWith("view:")) openPage(id.slice(5));
    else if (id === "workChats") navigate({ version: 1, kind: "chats", target: null, scope: "work" });
    else if (id === "loose" && target) navigate({ version: 1, kind: "chats", scope: "workspace", target: { ...target, projectId: null } });
    else navigate(utility(id as Utility));
  };
  useEffect(() => {
    if (!failure?.environmentId || retrying === null) return;
    if (!stillChosen(retrying, null, "")) return clearFailure();
    const status = statuses.get(failure.environmentId);
    if (status?.transport === "open") navigate(failure.route, failure.mode, failure.rail);
  }, [statuses, failure, retrying]);

  function retry() {
    if (!failure) return;
    const env = failure.environmentId;
    if (env && registry.statusOf(env).transport !== "open") {
      setRetrying(choose());
      registry.retry(env);
    } else navigate(failure.route, failure.mode, failure.rail);
  }

  return (
    <>
      <div className="relative col-span-full row-start-1 bg-sidebar text-[13px]">
        <header
          data-tauri-drag-region="deep"
          className="one-top flex min-h-10 min-w-0 select-none items-center gap-3 border-b border-border px-2"
        >
          <TrafficLightSpacer />
          <WorkspaceRow
            rows={rows}
            active={active}
            home={cwd === "~"}
            chatCount={counts.byKey.get("") ?? 0}
            onChats={() => navigate(chats)}
            onSelect={select}
            empty={
              <Button variant="ghost" size="sm" className="min-w-0 shrink truncate" onClick={() => navigate(utility("computers"))}>
                Computers
              </Button>
            }
          />
          <div className="one-wide flex items-center gap-1">
            {slot("favorites")}
            {current && allowedPage(current, "tasks") && !slots.pages && (
              <Button variant="ghost" size="sm" className="one-extra" onClick={() => openPage("tasks")}>
                Tasks
              </Button>
            )}
            <IconButton label="Inbox" onClick={() => navigate(utility("inbox"))}>
              <Inbox />
            </IconButton>
          </div>
          <div className="one-tools flex items-center gap-1">
            <div className="one-back">
              {(overview || failure || opening || previewed) && (
                <IconButton label="Back" onClick={back}><ChevronLeft /></IconButton>
              )}
            </div>
            <Button
              size="sm"
              variant="ghost"
              className={target && route.kind !== "utility" ? "one-compact" : "hidden"}
              aria-label="Activity"
              aria-pressed={activityOpen}
              onClick={() => {
                choose();
                cancelLookup();
                clearFailure();
                pending.current = null;
                preview(null);
                showOverview(false);
                setActivityOpen(!activityOpen);
              }}
            >
              <PanelLeft />
              <span>Activity</span>
            </Button>
            {slot(
              "pages",
              <RowsMenu
                label="Pages"
                rows={pages}
                onPick={pick}
                align="start"
                trigger={
                  <Button size="sm" variant="ghost" aria-label="Pages" className="one-pages">
                    <Blocks />
                    <span>Pages</span>
                  </Button>
                }
              />,
            )}
            {slot("awayHistory")}
            <div className="flex-1" />
            <Button
              size="sm"
              variant="ghost"
              className="one-choice"
              aria-current={overview || undefined}
              onClick={() => (overview ? back() : navigate(overviewRoute))}
            >
              <Layers />
              <span className="one-name" data-label="Overview">Overview</span>
              {counts.running > 0 && (
                <span className="one-extra ms-2 font-normal text-muted-foreground">
                  <span className="font-medium tabular-nums text-foreground">{counts.running}</span> running
                </span>
              )}
              {counts.unread > 0 && (
                <span className="one-extra ms-2 font-normal text-muted-foreground">
                  <span className="font-medium tabular-nums text-foreground">{counts.unread}</span> unread
                </span>
              )}
            </Button>
            <div className="one-wide">
              {slot(
                "settings",
                <IconButton label="Settings" onClick={() => navigate(utility("settings"))}>
                  <Settings />
                </IconButton>,
              )}
            </div>
          </div>
          <div className="one-actions flex items-center gap-1">
            {slot(
              "search",
              <IconButton label="Search" onClick={() => navigate(utility("search"))}>
                <Search />
              </IconButton>,
            )}
            <IconButton
              label="New thread"
              onClick={() => {
                showOverview(false);
                remember(null);
                setActivityOpen(false);
                choose();
                cancelLookup();
                clearFailure();
                shell.closeOverlays();
                actions.newThread();
              }}
            >
              <Plus />
            </IconButton>
          </div>
          <WindowControls />
        </header>
        {returnTo && !covered && !failure && slot("returnControls",
          <div className="flex h-9 items-center border-b border-border px-3">
            <Button size="sm" variant="ghost" aria-label="Back to Overview" onClick={back}><ChevronLeft /> Back to Overview</Button>
          </div>
        )}
        {opening && showWait && (
          <div className="one-notice">
            <Spinner aria-label="Opening thread" />
            <span className="flex-1">Opening thread</span>
            <Button size="sm" variant="ghost" onClick={stopOpening}>
              Cancel
            </Button>
          </div>
        )}
        {failure && (
          <div ref={alert} role="alert" className="one-notice">
            <StatusMark state="failed" />
            <span className="min-w-0 flex-1 break-words">{failure.reason}</span>
            <Button size="sm" variant="ghost" onClick={retry}>
              Retry
            </Button>
            <Button size="sm" variant="ghost" onClick={dismissFailure}>
              Dismiss
            </Button>
          </div>
        )}
      </div>
      {!overview && route.kind !== "utility" && <div data-open={activityOpen || undefined} className="one-side col-start-1 row-start-2 row-end-4 min-h-0">{slot("sidebar")}</div>}
      {!overview && route.kind === "thread" && (
        <div className="col-start-2 row-start-3 flex min-w-0">
          {slot("footer")}
          {slot("chatPicker")}
        </div>
      )}
      {visited && (
        <div
          ref={directory}
          tabIndex={-1}
          hidden={!overview}
          className="z-10 col-span-full row-start-2 row-end-4 min-h-0 overflow-auto bg-background"
          aria-label="Overview"
          role="region"
        >
          {previewed && fallbackOverview && (
            <div data-thread-preview="" className="sticky top-0 z-10 flex items-center gap-2 border-b border-border bg-sidebar px-4 py-2 text-[13px]">
              <div className="min-w-0 flex-1 truncate">
                {threads.find((t) => threadKey(t.ref) === threadKey(previewed))?.activity ||
                  threads.find((t) => threadKey(t.ref) === threadKey(previewed))?.title}
              </div>
              <Button variant="ghost" size="sm" onClick={() => ports.openThread(previewed)}>
                Open thread
              </Button>
              <Button variant="ghost" size="sm" onClick={closePreview}>
                Close
              </Button>
            </div>
          )}
          {slot(
            "overview",
            <div className="mx-auto max-w-2xl p-4">
              <h2 className="mb-2 text-base font-semibold leading-6 tracking-[-0.01em]">Overview</h2>
              {!threads.length && <span className="text-[13px] text-muted-foreground">No open threads</span>}
              {threads.slice(0, 50).map((t) => (
                <Button
                  key={threadKey(t.ref)}
                  variant="ghost"
                  size="sm"
                  className="flex w-full justify-start"
                  onKeyDown={(e) => {
                    if (e.key === " ") {
                      e.preventDefault();
                      focus.current = e.currentTarget;
                      preview(t.ref);
                    }
                  }}
                  onClick={() => ports.openThread(t.ref)}
                >
                  <TypeGlyph type={t.threadType} className="size-4" />
                  <span className="min-w-0 flex-1 truncate text-left">{t.title}</span>
                  <span className="max-w-[32%] truncate text-muted-foreground sm:max-w-40">
                    {native.find((r) => refKey(r.target) === t.key)?.label ?? "Chats"}
                  </span>
                </Button>
              ))}
            </div>,
          )}
        </div>
      )}
    </>
  );
}
