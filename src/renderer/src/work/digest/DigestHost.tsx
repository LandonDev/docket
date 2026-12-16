import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMinute } from "../tasks/minute";
import type { TellRow } from "@shared/work/tell";
import { useToastSync } from "../../chrome/toastSync";
import { requestSettings } from "../../lib/monaco/debugTab";
import { systemNotice } from "../../lib/native";
import { useWorkspaces } from "../../lib/tcserver/workspaces";
import { normalizeProjectPath } from "../../lib/recents";
import { workPlaceRow } from "../../lib/workPlaces";
import { openWorkPlaceAt } from "../../lib/workPlaceAt";
import { choose, openWorkView, stillChosen, workEnterPort, workOpenPort, workViewNow } from "../../lib/workSwitch";
import { loadToast } from "../../components/ui/toaster";
import { screenOpened } from "../../lib/workScreenUse";
import { workErrorWords } from "../../lib/workErrorWords";
import { project } from "../../stores/project";
import { shell, useShell } from "../../stores/shell";
import { wantOutboxItem } from "../outbox/store";
import { DigestSheet } from "./DigestSheet";
import { Outbox } from "../../chrome/icons";

/** A held interrupt's glyph: the Outbox's, muted, in the 20px line the toast's icons sit on. */
const HELD_ICON = <Outbox data-held-toast className="size-3.5 text-muted-foreground" />;
import { carryLegacy, DIGEST_TOAST, digestNotice, digestToast, forgetGone, heldOnly, keepClock, marked, nowToasts, onlyToday, openInterrupts, systemNotices, tellingOf, type NowToast } from "./notice";
import { go, routeOf, type Routes } from "./open";
import { todayShowsAll } from "./today";
import { markSeen, openDigestSheet, setTellOpener, useDigest, useDigestSheetOpen, type MergedDay } from "./store";

/**
 * The digest on the desktop, mounted once while Work is on (WorkRailHost;
 * docs/agents/work-digest.md "Telling him (desktop)"). It draws the list's
 * sheet and nothing else: the two toasts and their system notifications are
 * mirrored from the ledger each host keeps.
 *
 *   The digest     one toast for the days he has not opened, with Open; it
 *                  stays until he opens or closes it here or anywhere.
 *   An interrupt   one toast a thing that cannot wait, with Open; it goes
 *                  when the thing is done, opened or closed.
 */

/** His closed and opened interrupts, as marks (notice.ts `tellingOf`, read by `marked`). */
const DISMISSED_KEY = "work.digest.closed";
/** Where the releases before this one kept them, in their own forms: carried forward once rows are read (`carryLegacy`). */
const LEGACY_KEY = "work.digest.dismissed";
/** The digest days whose toast he closed: hidden here, still unseen on the host until he opens the digest. */
const CLOSED_DAYS_KEY = "work.digest.closedDays";
/** A thing told longer than this before the window opened was heard already: its notice is shown without a sound. */
const HEARD_BEFORE_MS = 60_000;

function readDismissed(key = DISMISSED_KEY): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? "[]") as unknown;
    return new Set(Array.isArray(raw) ? raw.filter((k): k is string => typeof k === "string") : []);
  } catch {
    return new Set();
  }
}
function writeDismissed(names: ReadonlySet<string>, key = DISMISSED_KEY): void {
  try {
    // The newest 200: an interrupt a day old no longer shows whatever this holds.
    localStorage.setItem(key, JSON.stringify([...names].slice(-200)));
  } catch {
    // A full store only means a closed toast may come back after a reload.
  }
}


/** How the guest's-edit door loads Files, on its first press; a test holds it to stand for a slow chunk load. */
export const filesDoor = { load: () => import("../files/openFrom") };

/** Today's id among the pages above the workspaces (work/today/open.ts). */
const TODAY = "today";

/** A page that stands in for Today (a test's); unset, the notice opens Today by its row. */
let todayPage: (() => void) | null = null;
export const digestOpensPort = {
  get: () => todayPage,
  set(next: (() => void) | null): void {
    todayPage = next;
  },
};

/** What the digest's notice opens: the page registered in `digestOpensPort`, else Today itself once its row is on the rail, else null: the digest's own list. */
export const digestOpens = (): (() => void) | null => digestOpensPort.get() ?? (workPlaceRow(TODAY) ? () => shell.openWorkPlace(TODAY) : null);

export function DigestHost() {
  const view = useDigest();
  const sheetOpen = useDigestSheetOpen();
  const workspaces = useWorkspaces();
  const [dismissed, setDismissed] = useState(() => readDismissed());
  const [legacy, setLegacy] = useState(() => readDismissed(LEGACY_KEY));
  const [closedDays, setClosedDays] = useState(() => readDismissed(CLOSED_DAYS_KEY));
  // What he has heard here, as marks: a telling sounds once (`marked`).
  const heard = useRef(new Set<string>());
  // The minute hand: an interrupt a day old leaves on its own.
  const now = useMinute();
  // Another window closed one: this window's goes too.
  useEffect(() => {
    const onStorage = (e: StorageEvent): void => {
      if (e.key === DISMISSED_KEY) setDismissed(readDismissed());
      if (e.key === LEGACY_KEY) setLegacy(readDismissed(LEGACY_KEY));
      if (e.key === CLOSED_DAYS_KEY) setClosedDays(readDismissed(CLOSED_DAYS_KEY));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const dismiss = useCallback((rows: readonly TellRow[]) => {
    setDismissed((prev) => {
      const next = new Set(prev);
      for (const row of rows) next.add(tellingOf(row));
      writeDismissed(next);
      return next;
    });
  }, []);

  const routes = useMemo<Routes>(() => {
    /** The job's workspace, entered as a press on its rail row does, with every overlay closed; null: not in this window. */
    const enter = (workspaceId: string, after?: () => void) => {
      const workspace = workspaces.find((w) => w.id === workspaceId);
      if (!workspace) return null;
      // The overlays close inside the entry's commit, so the dissolve starts from what he was looking at.
      const then = (): void => {
        shell.closeOverlays();
        after?.();
      };
      const toRail = workEnterPort.get();
      if (toRail) toRail(workspace.path, then, { workspaceId, environmentId: workspace.environmentId, sector: workspace.sector });
      else {
        project.enterWorkspace(normalizeProjectPath(workspace.path));
        then();
      }
      return workspace;
    };
    return {
      thread: (sessionId) => workOpenPort.get()?.(sessionId),
      // The window moves to the job's workspace and opens the view on the thing, as a row of Today does (work/today/open.ts
      // `goTo`). Settings closes first: a press from its Digest section, or a toast over it, must not open behind it.
      view: (wanted) => {
        // The view lands in the entry's own commit, so the job's saved view never covers it.
        return !!enter(wanted.workspaceId, () => openWorkView(wanted));
      },
      // A guest's edit: the document itself, in a Files tab of the job (the host names the tab by the document's title).
      // A refusal is said, and Files shown, only while this press is still his latest choice (`stillChosen`): a thread he
      // opened while the host made the tab keeps the window.
      file: (workspaceId, ref) => {
        const workspace = workspaces.find((w) => w.id === workspaceId);
        if (!workspace) return false;
        // The file's wait starts in the entry's own commit, so the job's saved view never lands over Files.
        enter(workspaceId, () => {
          const mine = choose();
          const before = workViewNow();
          void filesDoor.load().then(({ openInFiles }) => {
            // A door that waits checks the choice just before it opens: he opened something while Files loaded, so
            // nothing opens over it (openInFiles would take a fresh number and show Files).
            if (!stillChosen(mine, before, workspaceId)) return;
            // openInFiles takes the next number as it starts: still the latest at its end means nothing was chosen since.
            return openInFiles(workspace, { ref, name: "Untitled" }).catch((err: unknown) => {
              if (!stillChosen(mine + 1, before, workspaceId)) return;
              openWorkView({ workspaceId, view: "files" });
              void loadToast().then((toast) => toast.error("It did not open", { description: workErrorWords(err) || undefined }));
            });
          });
        });
        return true;
      },
      // A page above the workspaces, once its row is on the rail: until then there is no such page. A moment it names
      // (the review's week) is where the page opens.
      place: (id, at) => {
        if (!workPlaceRow(id)) return false;
        const moment = at === undefined ? NaN : Number(at);
        openWorkPlaceAt(id, Number.isFinite(moment) ? moment : undefined);
        return true;
      },
      // Meet's Scheduling, on the poll the tell names: loaded on the press, so the digest's chunk carries none of meet.
      scheduling: (workspaceId, at) => !!enter(workspaceId, () => void import("../meet/place").then((m) => m.openScheduling(workspaceId, at))),
      outbox: (item) => {
        if (item) wantOutboxItem(item);
        shell.openOutbox();
      },
      settings: (section) => requestSettings(section),
    };
  }, [workspaces]);
  const routesRef = useRef(routes);
  routesRef.current = routes;

  /** A row's press, from a toast or the list: its target, and the row is no longer a toast. */
  const openRow = useCallback(
    (row: TellRow) => {
      dismiss([row]);
      openDigestSheet(false);
      if (!go(routeOf(row), routesRef.current)) openDigestSheet(true);
    },
    [dismiss],
  );
  /**
   * The digest's press. Every unseen day is seen, so he must land where all of them show: Today when the one
   * unseen day is today and Today has a row for each thing it counts (Today shows that day alone, and not
   * tomorrow's prep or next week's clash), else the list, which holds every day.
   */
  const digest = useMemo(() => digestNotice(view), [view]);
  const shownDigest = useMemo(() => digestToast(digest, closedDays), [digest, closedDays]);
  const closeDays = useCallback((days: readonly MergedDay[]) => {
    setClosedDays((prev) => {
      const next = new Set([...prev, ...days.map((d) => d.day)]);
      writeDismissed(next, CLOSED_DAYS_KEY);
      return next;
    });
  }, []);
  // A day is seen once a list he looks at has drawn it: never while some host's part is still its bones (the sheet
  // marks its own, below). Until every host has answered, the days are not all known, so the press opens the list.
  const openDigest = useCallback(() => {
    const now = Date.now();
    const onToday = view.loaded && !!digest && onlyToday(digest.days, now) && todayShowsAll(digest.rows, digest.days[0]!.day);
    const today = onToday ? digestOpens() : null;
    if (today) {
      markSeen(digest!.days);
      // The digest opened on Today: counted as the Digest, and Today as the place it opened on.
      screenOpened("digest", "digest");
      today();
    } else openDigestSheet(true);
  }, [digest, view.loaded]);
  // Today's own rows of the digest open through the same routes (today.ts).
  useEffect(() => {
    setTellOpener(openRow);
    return () => setTellOpener(null);
  }, [openRow]);

  // Marks the release before this one saved count for the live rows they name, from the first paint (`carryLegacy`).
  const closed = useMemo(() => (legacy.size ? new Set([...dismissed, ...carryLegacy(legacy, view.rows)]) : dismissed), [dismissed, legacy, view]);
  // Once every Work host has answered whole: the old marks are kept in this release's form, and a key no host holds
  // any more (withdrawn everywhere, not a link that dropped: a dropped link keeps its rows) forgets its marks, so the
  // next telling under it is new.
  useEffect(() => {
    if (!view.loaded || view.errors.length > 0) return;
    if (legacy.size) {
      writeDismissed(closed);
      try {
        localStorage.removeItem(LEGACY_KEY);
      } catch {
        // nothing kept, nothing to drop
      }
      setLegacy(new Set());
      setDismissed(new Set(closed));
      return;
    }
    const kept = forgetGone(dismissed, view.rows);
    if (kept) {
      writeDismissed(kept);
      setDismissed(kept);
    }
    const heardKept = forgetGone(heard.current, view.rows);
    if (heardKept) heard.current = heardKept;
  }, [view, legacy, closed, dismissed]);
  // While the Outbox is the page, held work's toasts step aside: what they say is on the page itself, and a count in a
  // toast would outlive the press made there. They come back when the page closes, if still open.
  const outboxOpen = useShell((state) => state.outboxViewOpen);
  const toasts = useMemo(() => nowToasts(openInterrupts(view, closed, now)).filter((t) => !(outboxOpen && heldOnly(t))), [view, closed, now, outboxOpen]);
  const openToast = useCallback(
    (toast: NowToast) => {
      if (toast.rows.length === 1) return openRow(toast.rows[0]!);
      dismiss(toast.rows);
      openDigestSheet(true);
    },
    [dismiss, openRow],
  );

  // A toast is drawn again only when its words change, so its presses read what it stands for now: the same words may
  // come to mean another telling of the thing, or more rows than when it was drawn.
  const live = useRef({ toasts, digest, openToast, openDigest });
  live.current = { toasts, digest, openToast, openDigest };
  // A toast this code takes away is not one he closed.
  const taken = useRef(new Set<string>());
  // The digest's toast is asked first, so a thing that cannot wait, asked after it, stands in front of it in the stack.
  const digestItems = useMemo(() => (shownDigest ? [shownDigest] : []), [shownDigest]);
  useToastSync(
    digestItems,
    () => DIGEST_TOAST,
    (api, notice, id) => {
      taken.current.delete(id);
      api(notice.line, {
        id,
        duration: Infinity,
        closeButton: true,
        action: { label: "Open", onClick: () => live.current.openDigest() },
        // Closed is not seen: the toast stays away from every window, and the day waits unseen until he opens the digest.
        onDismiss: () => {
          if (!taken.current.delete(id)) closeDays((live.current.digest ?? notice).days);
        },
      });
      return () => void taken.current.add(id);
    },
    (notice) => notice.line,
  );

  useToastSync(
    toasts,
    (toast) => toast.id,
    (api, toast, id) => {
      // Shown again in place (its words changed): nothing was taken away, so his next close is his own.
      taken.current.delete(id);
      // Held work is held, not Needs you: the Outbox's muted glyph on a plain toast, never the warning's amber.
      const show = heldOnly(toast) ? (title: string, opts: Parameters<typeof api>[1]) => api(title, { ...opts, icon: HELD_ICON }) : api.warning;
      show(keepClock(toast.title), {
        id,
        description: toast.detail === undefined ? undefined : keepClock(toast.detail),
        duration: Infinity,
        closeButton: true,
        action: { label: "Open", onClick: () => live.current.openToast(live.current.toasts.find((t) => t.id === id) ?? toast) },
        onDismiss: () => {
          if (!taken.current.delete(id)) dismiss((live.current.toasts.find((t) => t.id === id) ?? toast).rows);
        },
      });
      return () => void taken.current.add(id);
    },
    (toast) => `${toast.title}\0${toast.detail ?? ""}\0${toast.rows.length}`,
  );
  // The same two things as system notifications, for a person looking at another app (src/main/notice.ts).
  // A telling sounds once, when its notice is first asked; what was told before this window opened is not news to
  // the ear. So a fold that loses a thing, or breaks up into its things, is shown again without a sound.
  const openedAt = useRef(Date.now() - HEARD_BEFORE_MS);
  const system = useMemo(() => systemNotices(shownDigest, toasts, (row) => marked(heard.current, row) || (row.toldAt ?? 0) < openedAt.current), [shownDigest, toasts]);
  const asked = useRef(new Map<string, string>());
  useEffect(() => {
    // Its words: asked again when either line changes, so the notice says what the toast says; and when what it tells
    // changes in the same words (a deadline brought forward), so that telling sounds.
    const next = new Map(system.map((n) => [n.key, `${n.title}\n${n.body}\n${n.telling ?? ""}`]));
    for (const key of asked.current.keys()) if (!next.has(key)) void systemNotice.close(key);
    for (const notice of system) if (asked.current.get(notice.key) !== next.get(notice.key)) void systemNotice.show(notice);
    asked.current = next;
    for (const toast of toasts) for (const row of toast.rows) heard.current.add(tellingOf(row));
  }, [system, toasts]);
  useEffect(() => {
    const off = systemNotice.onOpen((key) => {
      if (key.startsWith("digest:")) return live.current.openDigest();
      const toast = live.current.toasts.find((t) => t.id === key);
      if (toast) live.current.openToast(toast);
    });
    return () => {
      off();
      for (const key of asked.current.keys()) void systemNotice.close(key);
      asked.current = new Map();
    };
  }, []);

  // The list is on screen and drawn, every host answered: the days in it are seen. While it is bones, none is.
  useEffect(() => {
    if (sheetOpen && view.loaded && digest) markSeen(digest.days);
  }, [sheetOpen, view.loaded, digest]);

  // Mounted only once opened, so the sheet's parts stay out of a window that never opens it.
  const [everOpen, setEverOpen] = useState(false);
  useEffect(() => {
    if (sheetOpen) setEverOpen(true);
  }, [sheetOpen]);
  if (!everOpen) return null;
  return <DigestSheet open={sheetOpen} onOpenChange={openDigestSheet} view={view} now={now} onOpenRow={openRow} />;
}

/** Test seam. */
export function resetDismissed(): void {
  try {
    localStorage.removeItem(DISMISSED_KEY);
    localStorage.removeItem(LEGACY_KEY);
    localStorage.removeItem(CLOSED_DAYS_KEY);
  } catch {
    // no store, nothing kept
  }
}

