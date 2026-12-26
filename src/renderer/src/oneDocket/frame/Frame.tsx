import { coverFrame, frameCovered, onCoverChange } from "../../lib/paneCover";
import { useRailRecents } from "../../stores/project";
import { unreadByTab, workingByTab, type WorkspaceKey } from "../identity";
import { tabFor } from "../navigation/workspaces";
import { registerDrawer } from "../features/doors/activityCommand";
import { openAwayHistory } from "../features/awayHistory/door";
import { allChatsMounted, openAllChats } from "../features/footer/door";
import { openAsks } from "../features/asks/door";
import { openReviews } from "../features/reviews/door";
import { closeResources, placeNow } from "../features/resources/place";
import { openYourWays } from "../../lib/yourWaysPort";
import { openModelTests } from "../features/modelTests/door";
import { shell, useShell } from "../../stores/shell";
import { useVisitNav } from "../../hooks/useVisitNav";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from "react";
import { Blocks, ChevronLeft, ChevronRight, Inbox, Layers, Activity, Plus, Search, Settings } from "../../chrome/icons";
import { RowsMenu, type MenuRow } from "../../chrome/menuRows";
import { IconButton, TrafficLightSpacer } from "../../chrome/TitleBar";
import { WindowControls } from "../../chrome/WindowControls";
import { StatusMark } from "../../components/ui/status";
import { Spinner } from "../../components/ui/spinner";
import { Button } from "../../components/ui/button";
import { useTabGroupLabels } from "../../hooks/useTabGroupLabels";
import { showAwayPlaces } from "../../lib/awayPlace";
import { registry } from "../../lib/connection";
import { bareKey } from "../../lib/keys";
import { isWebMode } from "../../lib/native";
import { changePlace, placeState, schemeOf, showWorkspace } from "../../lib/placeScheme";
import { leaveParked } from "../../lib/parked";
import { registerToastAnchor } from "../../lib/toastAnchor";
import { useLastSeen, useSeenFloor } from "../../lib/sessionSeen";
import { metasWhere } from "../../lib/tcserver/metaSelect";
import type { SessionMeta } from "../../lib/tcserver/types";
import { workspaceIdOf, workspaceStore, WORK_CHATS } from "../../lib/tcserver/workspaces";
import { batchHome, housedIds, railMasters, threadRow } from "../../lib/workspaceSessions";
import { choose, stillChosen, workViewNow } from "../../lib/workSwitch";
import { workPlaceRows } from "../../lib/workPlaces";
import { TypeGlyph } from "../../surfaces/threads/TypeGlyph";
import { workViewRowMeta } from "../../work/views/meta";
import type { ActivitySnapshot } from "../features/activity/activity";
import { ownWork } from "@shared/mastersRules";
import { needCleared } from "@shared/needEnds";
import { activityRoots } from "../features/sidebar/scope";
import { oneDoor, useDoorLabel } from "../features/project/door";
import { placeAlive, restorePlace } from "../../stores/placeVisits";
import { bringThreadForward } from "../../lib/openWorkChild";
import { useShownSubagent } from "../../lib/shownSubagent";
import { displayedRoute, overviewCaller } from "../navigation/overviewCaller";
import { pendingVisit } from "../navigation/history";
import { lastPlace, tabStands } from "../navigation/lastPlace";
import { allowedPage, loadThreadOwner, openRoute, type Failure } from "../navigation/resolve";
import { provisional } from "../navigation/host";
import { threadKey, validRoute, type Mode, type Route, type ThreadRef, type Utility } from "../navigation/routes";
import { usePlaces } from "../navigation/usePlaces";
import type { FramePorts, SlotName, Store } from "../ports";
import { useFeatures } from "../ports/useFeatures";
import { Boundary, type FrameProps } from "./Mount";
import { PageGuard } from "./PageGuard";
import { inWorkspaceOrder, tabOrder, workspaceOrder, workspaceRows, type Row } from "./rows";
import { RunningMark } from "../RunningMark";
import { WorkspaceRow } from "./WorkspaceRow";
import { shownRail } from "./shownRail";
import "./frame.css";
import { ONE_WORDS } from "../words";

const overviewRoute = { version: 2, kind: "overview" } as const;
const utility = (utility: Utility): Route => ({ version: 2, kind: "utility", utility });
const chats: Route = { version: 2, kind: "chats", workspaceKey: "chats" };
const isLiveMeta = (m: SessionMeta): boolean => !m.archived;
const EMPTY_METAS: SessionMeta[] = [];
const EMPTY_COUNTS = { working: new Map<WorkspaceKey, number>(), byKey: new Map<WorkspaceKey, number>() };
const NOOP_SUB = () => () => {};
const READ_EMPTY_METAS = () => EMPTY_METAS;
const READ_NULL_COUNTS = () => null;
const READ_NULL_ACTIVITY = () => undefined;

function sameCountMap(a: ReadonlyMap<WorkspaceKey, number>, b: ReadonlyMap<WorkspaceKey, number>): boolean {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}

/** Subscribe to live session metas ONLY while the native fallback is needed (before Activity + Overview connect). */
function useLiveMetasWhen(needed: boolean): SessionMeta[] {
  const selector = useMemo(() => (needed ? metasWhere(isLiveMeta) : null), [needed]);
  return useSyncExternalStore(selector ? selector.subscribe : NOOP_SUB, selector ? selector.read : READ_EMPTY_METAS);
}

/** Subscribe to the full activity snapshot ONLY while fallback native Overview rows are rendered. */
function useActivitySnapshotWhen(activityStore: Store<unknown> | null, needed: boolean): ActivitySnapshot | undefined {
  const read = useMemo(() => {
    if (!needed || !activityStore) return READ_NULL_ACTIVITY;
    return () => {
      try {
        return activityStore.getSnapshot() as ActivitySnapshot | undefined;
      } catch {
        return undefined;
      }
    };
  }, [activityStore, needed]);
  return useSyncExternalStore(needed && activityStore ? activityStore.subscribe : NOOP_SUB, read);
}

/** Narrow tab-count subscription over `ports.activity`: re-renders `Frame` only when a tab's working/unread count actually changes. */
function useActivityTabCounts(
  activityStore: Store<unknown> | null,
  identity: ReturnType<typeof usePlaces>["identity"],
  seen: Record<string, number>,
  floor: number,
  computeUnread: boolean,
): { working: Map<WorkspaceKey, number>; byKey: Map<WorkspaceKey, number> } | null {
  const reader = useMemo(() => {
    if (!activityStore) return null;
    let lastSnap: unknown = undefined;
    let lastResult: { working: Map<WorkspaceKey, number>; byKey: Map<WorkspaceKey, number> } | null = null;
    const read = () => {
      let snap: ActivitySnapshot | undefined;
      try {
        snap = activityStore.getSnapshot() as ActivitySnapshot | undefined;
      } catch {
        return lastResult;
      }
      if (!snap || snap === lastSnap) return lastResult;
      lastSnap = snap;
      const roots = activityRoots(undefined, snap, undefined, seen, floor);
      const working = workingByTab(identity, roots.values());
      const byKey = computeUnread ? unreadByTab(identity, roots.values()) : EMPTY_COUNTS.byKey;
      if (lastResult && sameCountMap(lastResult.working, working) && sameCountMap(lastResult.byKey, byKey)) return lastResult;
      lastResult = { working, byKey };
      return lastResult;
    };
    return { subscribe: activityStore.subscribe, read };
  }, [activityStore, identity, seen, floor, computeUnread]);
  return useSyncExternalStore(reader ? reader.subscribe : NOOP_SUB, reader ? reader.read : READ_NULL_COUNTS);
}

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

export default function Frame({ actions, rail, titleActions, park, backRef, nativeOverlay, activityOpen, setActivityOpen }: FrameProps) {
  const { slots, ...providers } = useFeatures();
  const { workspaces, projects, current, target, host, local, statuses, workHosts, cwd, location, route, identity, workspaceLinks, snapshot, active, layout } = usePlaces();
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
  const [failure, fail] = useState<(Failure & { route: Route; mode: Mode }) | null>(null);
  // Away names workspaces by the tabs' keys: every tab with Chats (and Chats across jobs where Work is on), and the one
  // shown as the workspace in front. A utility page (Settings) is over the one it was opened from.
  const awayKey = route.kind === "utility" ? undefined : route.workspaceKey;
  const awaySpaces = JSON.stringify([
    { key: "chats", label: "Chats" },
    ...(workHosts.size ? [{ key: "workChats", label: ONE_WORDS.chats }] : []),
    ...identity.tabs.map(tab => ({ key: tab.key, label: tab.label })),
  ]);
  const awayFront = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (awayKey) awayFront.current = awayKey;
    const spaces = JSON.parse(awaySpaces) as { key: string; label: string }[];
    showAwayPlaces({ front: spaces.find(space => space.key === awayFront.current) ?? null, spaces });
  }, [awayKey, awaySpaces]);
  useEffect(() => () => showAwayPlaces(null), []);
  const caller = useRef<(ReturnType<typeof overviewCaller> & { location: string }) | null>(null);
  const [overview, showOverview] = useState(false);
  const [visited, visit] = useState(false);
  // The window wears the shown workspace's light or dark; Overview, a utility and Chats are in none. Until the
  // catalog loads, the theme boot.js painted stays.
  const catalogLoaded = useSyncExternalStore(workspaceStore.subscribe, () => workspaceStore.getSnapshot().loaded);
  const tabKey = active ?? (catalogLoaded ? null : undefined);
  const shownKey = overview || route.kind === "utility" ? null : tabKey;
  useLayoutEffect(() => {
    if (shownKey !== undefined) showWorkspace(shownKey);
  }, [shownKey]);
  // Overview's doors change the place in one picture, as a tab's do (resolve.ts).
  const overviewDoor = (shown: boolean, run: () => void) => changePlace(shown ? "dark" : schemeOf(tabKey), run);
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

  const needsNativeThreads = !providers.activity || !slots.overview || fallbackVisit;
  const metas = useLiveMetasWhen(needsNativeThreads);
  const seen = useLastSeen();
  const floor = useSeenFloor();
  const labels = useTabGroupLabels();
  const activityCounts = useActivityTabCounts(providers.activity, identity, seen, floor, !!slots.overview && !(overview && fallbackVisit));
  const nativeActivitySnap = useActivitySnapshotWhen(providers.activity, needsNativeThreads);
  const threads = useMemo(() => {
    if (!needsNativeThreads) return [];
    const activitySnap = nativeActivitySnap;
    const masters = railMasters(metas);
    const housed = housedIds(metas, masters);
    // Before Activity connects, fold the native batch rows under the same roots.
    type Child = { row: { ref: ThreadRef; atWork: number }; children?: Child[] };
    const batches = new Map<string, Child[]>();
    if (!activitySnap) {
      for (const id of masters) batches.set(id, []);
      for (const m of metas) {
        const owner = batchHome(m, masters);
        if (owner) batches.get(owner)!.push({
          row: { ref: { host: host(m.environmentId), sessionId: m.id }, atWork: ownWork(m) },
          children: batches.get(m.id),
        });
      }
    }
    const byThread = new Map(activitySnap?.rows.map(row => [threadKey(row.ref), row]));
    return metas
      .filter((m) => !m.archived && !m.parentId && !housed.has(m.id))
      .map((m) => {
        const ref = { host: host(m.environmentId), sessionId: m.id };
        const match = byThread.get(threadKey(ref));
        const workspaceId = workspaceIdOf(m, projects, workspaces);
        const workspace = match?.workspace ?? (workspaceId && workspaceId !== WORK_CHATS ? { host: ref.host, workspaceId } : null);
        const tab = workspace && tabFor(identity, workspace, m.linkFrom);
        const native = threadRow(m, seen, floor);
        const step = match?.latestStep ?? match?.currentTask;
        return {
          ...native,
          ref,
          label: tab?.label ?? "Chats",
          children: batches.get(m.id),
          row: {
            ref, workspace, status: m.status, atWork: ownWork(m), linkFrom: m.linkFrom, projectId: m.projectId,
            scope: m.scope === "work" ? "work" as const : "code" as const, housed: false,
          },
          // A need he cleared by hand asks nothing here until the status moves (needEnds.ts).
          needsYou: (native.needsYou && !needCleared.own(m)) || match?.needsYou === true,
          activity: typeof step === "string" && step ? step : native.activity,
        };
      });
  }, [needsNativeThreads, metas, nativeActivitySnap, identity, projects, workspaces, seen, floor, host]);
  const counts = useMemo(() => {
    // A tab counts every thread at work under the same roots as Overview once
    // its provider and slot register, retaining the native fallback.
    if (activityCounts && !needsNativeThreads) return activityCounts;
    const working = activityCounts ? activityCounts.working : workingByTab(identity, threads);
    const byKey = activityCounts && slots.overview && !(overview && fallbackVisit) ? activityCounts.byKey : unreadByTab(identity, threads);
    return { working, byKey };
  }, [activityCounts, needsNativeThreads, threads, slots.overview, overview, fallbackVisit, identity]);
  const recents = useRailRecents();
  const candidates = useMemo(() => {
    const visible = new Set(recents.map(row => row.path));
    const online = new Set([...statuses].filter(([env, s]) => s.transport === "open" && registry.holds(env)).map(([env]) => env));
    return workspaceRows(identity, visible, online, counts.byKey, labels, counts.working);
  }, [identity, recents, statuses, counts.byKey, counts.working, labels]);
  const [order, setOrder] = useState<readonly WorkspaceKey[]>([]);
  const orderSource = useMemo(() => {
    if (needsNativeThreads) return threads;
    const known = new Set(order);
    if (!candidates.some((c) => !known.has(c.key))) return [];
    let rows: readonly ActivitySnapshot["rows"][number][] = [];
    try {
      rows = (providers.activity?.getSnapshot() as ActivitySnapshot | undefined)?.rows ?? [];
    } catch {
      rows = [];
    }
    return rows.filter((row) => !row.parentId && !row.housed).map((row) => ({ updatedAt: row.updatedAt, row }));
  }, [needsNativeThreads, threads, order, candidates, providers.activity]);
  const nextOrder = workspaceOrder(order, candidates, identity, orderSource);
  if (nextOrder !== order) setOrder(nextOrder);
  const ordered = tabOrder(layout.order, nextOrder);
  const rows = inWorkspaceOrder(ordered, candidates, row => row.key);
  const railKeys = rows.filter(row => !layout.hidden.has(row.key)).map(row => row.key).join("\n");
  useLayoutEffect(() => shownRail.set(railKeys), [railKeys]);

  // Keep the same cover through an Overview to Activity switch. Even a synchronous
  // reveal between those screens could mark the hidden pane read on the host.
  const covered = overview || activityOpen;
  const paneCovered = useSyncExternalStore(onCoverChange, frameCovered);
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

  // `fallback` is where a remembered place leads once it has gone: there, and no failure shown.
  function navigate(next: Route, mode: Mode = "push", fallback?: Route): void {
    if (!validRoute(next)) return fallback && navigate(fallback);
    const lost = (issue: Failure) => (fallback ? navigate(fallback) : fail({ ...issue, route: next, mode }));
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
          if (found) navigate(next, mode, fallback);
          else lost({ reason: "This thread is no longer available on this computer." });
        });
        return;
      }
    }
    preview(null);
    if (next.kind === "overview") {
      setActivityOpen(false);
      if (!overview && !returnTo) {
        caller.current = { ...overviewCaller(displayed), location: visitLocation };
        keepFallback(!slots.overview || !providers.activity);
        focus.current = null;
      }
      overviewDoor(true, () => {
        visit(true);
        showOverview(true);
        remember(null);
      });
      return;
    }
    pending.current = pendingVisit(next, mode);
    // A Work child or a cold session can await its owner before starting the
    // theme change. Observe the native open as well as the location commit.
    const open = {
      ...actions,
      thread: async (id: string, anchor?: number) => {
        const request = choose();
        lookup.current = request;
        openingId.current = id;
        setOpening(true);
        try {
          await actions.thread(id, anchor, request);
        } catch {
          if (lookup.current !== request) return;
          cancelLookup();
          pending.current = null;
          remember(!overview && returnTo ? displayedKey : null);
          if (stillChosen(request, null, "")) lost({ reason: "This thread could not open on this computer." });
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
      lost(issue);
    };
    const issue = openRoute(next, open, local, snapshot, report);
    transition.current = prior !== placeState.pending ? placeState.pending : null;
    if (issue) return report(issue);
    // A different theme takes its old picture before committing the new pane.
    // Keep the old pane covered until the native location effect sees that commit.
    if (!placeState.pending && lookup.current === null) {
      setActivityOpen(false);
      showOverview(false);
    }
    // A tab's own thread is no result of Overview: it offers no way back there.
    const result = !fallback && ((mode === "push" && overview) || (mode === "replace" && returnTo));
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
      overviewDoor(false, () => {
        showOverview(false);
        remember(null);
      });
    } else if (returnTo && route.kind !== "utility") {
      overviewDoor(true, () => {
        showOverview(true);
        remember(null);
      });
    } else return false;
    return true;
  };
  const back = () => {
    if (!intercept()) actions.back();
  };
  useLayoutEffect(() => {
    backRef.current = intercept;
  });

  const columnOpen = useShell(s => s.projectRailOpen);
  const { canGoBack, canGoForward } = useVisitNav();
  const hasList = "workspaceKey" in route && !!route.workspaceKey;
  useLayoutEffect(() => registerDrawer(() => {
    if (hasList) setActivityOpen(!activityOpen);
  }), [hasList, activityOpen, setActivityOpen]);
  const doorLabel = useDoorLabel(identity, route);
  const newThread = () =>
    overviewDoor(false, () => {
      showOverview(false);
      remember(null);
      setActivityOpen(false);
      choose();
      cancelLookup();
      clearFailure();
      shell.closeOverlays();
      // A flipped workspace starts in the project of the thread on screen, no kind asked (features/project/door.ts).
      if (!oneDoor(identity, route)) actions.newThread();
    });
  const ports: FramePorts = {
    ...providers,
    newThread,
    rail,
    titleActions,
    identity,
    workspaceOrder: ordered,
    running: counts.working,
    workspaceLinks: rail?.onPickFolder ? { ...workspaceLinks, pickFolder: rail.onPickFolder } : workspaceLinks,
    member: target,
    hasList,
    version: 1,
    back,
    navigate,
    preview,
    previewed,
    openRef: route.kind === "thread" ? route.thread : undefined,
    getRoute: () => (overview ? overviewRoute : route),
    openThread: (thread, anchor) => navigate({ version: 2, kind: "thread", thread, anchor }),
  };
  // The slots that are pages over the pane: one that throws shows its own failed state, and he can leave or retry it.
  const guarded: Partial<Record<SlotName, Omit<ComponentProps<typeof PageGuard>, "children">>> = {
    awayHistory: { label: "Away history", reopen: openAwayHistory },
    asks: { label: "Asks", reopen: openAsks },
    reviewsPage: { label: "Reviews", reopen: () => active && openReviews(active) },
    yourWays: { label: "Your ways", reopen: () => openYourWays(active ?? null) },
    modelTests: { label: "Models", reopen: openModelTests },
    resources: { label: "Resources", leave: closeResources, isOpen: () => !!placeNow() },
  };
  function slot(name: SlotName, fallback: ReactNode = null) {
    if (name === "returnControls" && (!returnTo || covered || fallbackOverview || failure)) return fallback;
    const Component = name === "overview" && fallbackOverview ? undefined : slots[name];
    const page = guarded[name];
    if (Component && page)
      return (
        <PageGuard key={name} {...page}>
          <Component ports={ports} />
        </PageGuard>
      );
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

  // A tab press returns to the pane last shown in that workspace. A pane that
  // has gone since opens the workspace's start, with no word of it.
  const select = (row: Row) => {
    const start: Route = { version: 2, kind: "workspace", workspaceKey: row.key };
    const tab = identity.tabs.find((entry) => entry.key === row.key);
    const last = tab && lastPlace(identity, tab);
    if (last?.thread) return navigate({ version: 2, kind: "thread", thread: last.thread, workspaceKey: row.key, target: last.target }, "push", start);
    const place = tab && last?.tabId && tabStands(identity, tab, last.tabId) ? ({ kind: "tab", tabId: last.tabId } as const) : null;
    if (!place || !placeAlive(place)) return navigate(start);
    pending.current = null;
    cancelLookup();
    clearFailure();
    preview(null);
    const prior = placeState.pending;
    void restorePlace(place, actions.activateTab);
    transition.current = prior !== placeState.pending ? placeState.pending : null;
    if (!transition.current) {
      setActivityOpen(false);
      showOverview(false);
    }
  };
  const openPage = (view: string) => active && navigate({ version: 2, kind: "page", workspaceKey: active, page: { view } });
  const pages = () => {
    const items: MenuRow[] = [];
    if (current && allowedPage(current, "tasks")) {
      items.push({ kind: "label", label: current.name });
      for (const view of workViewRowMeta()) items.push({ kind: "item", id: "view:" + view.id, label: view.label, icon: view.icon });
      items.push({ kind: "item", id: "loose", label: "Workspace chats" });
    } else if (current) items.push({ kind: "item", id: "loose", label: "Workspace chats" });
    if (workHosts.size) {
      items.push({ kind: "label", label: "All jobs" });
      for (const page of workPlaceRows())
        items.push({ kind: "item", id: page.id, label: page.id === "projects" ? "All projects" : page.label, icon: page.icon });
      items.push(
        { kind: "item", id: "workChats", label: ONE_WORDS.chats, end: counts.working.has("workChats") ? <RunningMark /> : undefined },
        { kind: "item", id: "outbox", label: "Outbox" },
      );
    }
    items.push({ kind: "sep" });
    if (slots.asks) items.push({ kind: "item", id: "asks", label: "Asks" });
    if (slots.awayHistory) items.push({ kind: "item", id: "awayHistory", label: "Away history" });
    // Read as the menu opens, never in render: Pages (features/pages) subscribes through `useAllChatsMounted`.
    if (allChatsMounted()) items.push({ kind: "item", id: "allChats", label: "All chats" });
    if (slots.yourWays) items.push({ kind: "item", id: "yourWays", label: "Your ways" });
    if (slots.modelTests) items.push({ kind: "item", id: "modelTests", label: "Models" });
    items.push(
      ...(["inbox", "notes", "masters", "computers", "servers", "settings"] as const)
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
    else if (id === "awayHistory") openAwayHistory();
    else if (id === "allChats") openAllChats();
    else if (id === "asks") openAsks();
    else if (id === "yourWays") openYourWays(active ?? null);
    else if (id === "modelTests") openModelTests();
    else if (id === "workChats") navigate({ version: 2, kind: "chats", workspaceKey: "workChats" });
    else if (id === "loose" && active) navigate({ version: 2, kind: "chats", workspaceKey: active });
    else navigate(utility(id as Utility));
  };
  useEffect(() => {
    if (!failure?.environmentId || retrying === null) return;
    if (!stillChosen(retrying, null, "")) return clearFailure();
    const status = statuses.get(failure.environmentId);
    if (status?.transport === "open") navigate(failure.route, failure.mode);
  }, [statuses, failure, retrying]);

  function retry() {
    if (!failure) return;
    const env = failure.environmentId;
    if (env && registry.holds(env) && registry.statusOf(env).transport !== "open") {
      setRetrying(choose());
      registry.retry(env);
    } else navigate(failure.route, failure.mode);
  }

  return (
    <>
      <div className="relative col-span-full row-start-1 bg-sidebar text-[13px]">
        <header
          data-tauri-drag-region="deep"
          data-column={columnOpen || undefined}
          data-drawer={activityOpen || undefined}
          className="one-top flex min-h-10 min-w-0 select-none items-center gap-3 border-b border-border px-2"
        >
          <TrafficLightSpacer />
          <div className="one-leading flex shrink-0 items-center gap-1 empty:hidden">
            <div className="one-back">
              {(overview || failure || opening || previewed || (rail && canGoBack && !returnTo && route.kind !== "utility")) && (
                <IconButton label="Back" onClick={back}><ChevronLeft /></IconButton>
              )}
            </div>
            {rail?.onGoForward && canGoForward && !covered && (
              <IconButton label="Forward" onClick={rail.onGoForward}><ChevronRight /></IconButton>
            )}
            <div className="one-wide one-toggle">
              {rail && hasList && !overview && (
                <IconButton label={columnOpen ? "Hide activity" : "Show activity"} onClick={shell.toggleProjectRail}>
                  <Activity />
                </IconButton>
              )}
            </div>
          </div>
          <WorkspaceRow
            ports={ports}
            layout={layout}
            rows={rows}
            active={active ?? ""}
            covered={covered || paneCovered || route.kind === "utility"}
            home={cwd === "~" || cwd === WORK_CHATS}
            chatCount={(counts.byKey.get("chats") ?? 0) + (counts.byKey.get("workChats") ?? 0)}
            chatRunning={(counts.working.get("chats") ?? 0) + (counts.working.get("workChats") ?? 0)}
            onChats={() => navigate(chats)}
            onSelect={select}
            empty={
              <Button variant="ghost" size="sm" className="min-w-0 shrink truncate" onClick={() => navigate(utility("computers"))}>
                Computers
              </Button>
            }
          />
          {/* One group with one 4px step from Inbox to New. A narrow window lays its parts out itself. */}
          <div className="flex items-center gap-1 max-[760px]:contents">
          <div className="one-wide flex items-center gap-1">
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
            <Button
              size="sm"
              variant="ghost"
              className={hasList ? "one-compact" : "hidden"}
              aria-label="Activity"
              aria-pressed={activityOpen}
              onClick={() => {
                choose();
                cancelLookup();
                clearFailure();
                pending.current = null;
                preview(null);
                overviewDoor(false, () => {
                  showOverview(false);
                  setActivityOpen(!activityOpen);
                });
              }}
            >
              <Activity />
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
            {slot("asks")}
            {slot("reviewsPage")}
            {slot("yourWays")}
            {slot("modelTests")}
            <Button
              size="sm"
              variant="ghost"
              className="one-choice ms-auto"
              aria-current={overview || undefined}
              onClick={() => (overview ? back() : navigate(overviewRoute))}
            >
              <Layers />
              <span className="one-name" data-label="Overview">Overview</span>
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
            {/* The side column's head holds New thread. This one shows only while that column is off screen. */}
            <span className="one-new contents">
              <IconButton label={doorLabel} onClick={newThread}>
                <Plus />
              </IconButton>
            </span>
          </div>
          </div>
          <WindowControls />
        </header>
        {slot("notices")}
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
            <StatusMark state="failed" word={false} aria-hidden />
            <span className="min-w-0 flex-1 break-words">{failure.reason}</span>
            {failure.retryable !== false && (
              <Button size="sm" variant="ghost" onClick={retry}>
                Retry
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={dismissFailure}>
              Dismiss
            </Button>
          </div>
        )}
      </div>
      {!overview && route.kind !== "utility" && (
        <div data-open={activityOpen || undefined} data-folded={!columnOpen || undefined} className="one-side relative col-start-1 row-start-2 row-end-3 flex min-h-0 flex-col">
          {slot("favorites")}
          {slot("sidebar")}
          {/* The open drawer seats the toasts at its foot, over the status line. */}
          <div ref={activityOpen ? registerToastAnchor : undefined} className="one-side-foot shrink-0" />
        </div>
      )}
      {/* A tab's Resources covers the pane, never the side column (features/resources/ResourcesPage.tsx). */}
      {!overview && route.kind !== "utility" && slot("resources")}
      {slot("footer")}
      {visited && (
        <div
          ref={directory}
          tabIndex={-1}
          hidden={!overview}
          className="z-10 col-span-full row-start-2 row-end-3 min-h-0 overflow-auto bg-background"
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
                    {t.label}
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
