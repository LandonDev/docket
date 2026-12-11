import type { ReactElement } from "react";
import { Eye, FolderPlus, Globe, LogIn, Settings } from "../../chrome/icons";
import { RowsContextMenu, tidy, type MenuRow } from "../../chrome/menuRows";
import { heldRows, hostsHeld } from "../../chrome/hostOffline";
import { LOCAL_ENVIRONMENT_ID, registry } from "../../lib/connection/registry";
import { requestEnvironmentSwitch } from "../../lib/environmentSwitch";
import { linkMay } from "../../lib/linkMayCore";
import { threadsToMarkReadOnHost } from "../../lib/markRead";
import { isWebMode } from "../../lib/nativeWeb";
import { loadLastSeen, markSessionsSeen, seenFloor } from "../../lib/sessionSeen";
import { sessionStore } from "../../lib/tcserver/store";
import { workspaceStore } from "../../lib/tcserver/workspaces";
import { hostScope, requestThreadBatch, type BatchScope } from "../../lib/threadBatch";
import { batchActionOfMenuId, batchCounts, batchMenuRows, type BatchCounts } from "../../lib/threadBatchMenu";
import { selectionFor } from "../../lib/threadBatchSelection";
import { environmentStore } from "../../stores/environment";
import { shell } from "../../stores/shell";
import { computerLoadPage } from "../../lib/computerPage";
import { previewContext } from "../../lib/computerSessions";
import { platformOf } from "../../lib/hostPlatform";
import { showScreen } from "../../lib/screens";

/**
 * A computer's menu (docs/DESIGN.md "Computers"): the context menu of its block on Overview, as the rail's retired
 * Hosts row's submenu was. Switch to it, Show screen (another Mac's or PC's whole screen in Screens), Add workspace here…, its fleet switches (Mark all read, Pause all, Resume
 * all, Stop all, Archive done) counted as the menu opens, with two or more computers the same switches over every
 * computer, and last Settings, its own page there. A key that may only read is offered Switch to and Settings; a
 * computer away past its link's grace holds its own rows, its state their reason.
 */

/** Every computer: the fleet switches with no host in their scope. */
const EVERYWHERE: BatchScope = { kind: "all" };
/** The prefix of a row that acts on every computer. */
const EVERY = "every:";

export type ComputerMenuFacts = {
  /** The computer the rows act on. */
  id: string;
  name: string;
  /** This window's current computer: no Switch to. */
  current: string;
  /** How many computers this window holds: one has no "Every computer". */
  computers: number;
  /** This window's key may run the fleet switches there. */
  may: boolean;
  /** Its threads' counts for each switch, and how many are unread. */
  counts: BatchCounts;
  unread: number;
  /** The same over every computer. */
  everyCounts: BatchCounts;
  everyUnread: number;
  /** Its link's words while it is away past the grace, else null. */
  held: string | null;
  /** Another Mac or PC of his whose whole screen this window may ask to watch (docs/agents/live-video.md "A whole screen"). */
  screen?: boolean;
};

/** The rows, as data (DESIGN.md "Panels, modals, menus"). */
export function computerMenuRows(facts: ComputerMenuFacts): MenuRow[] {
  const own = tidy([
    ...(facts.id !== facts.current ? [{ kind: "item", id: "switch", label: `Switch to ${facts.name}`, icon: LogIn } as const] : []),
    ...(facts.screen ? [{ kind: "item", id: "screen", label: "Show screen", icon: Eye } as const] : []),
    ...(facts.may
      ? [{ kind: "item", id: "add", label: "Add workspace here…", icon: FolderPlus } as const, { kind: "sep" } as const, ...batchMenuRows(facts.counts, facts.unread)]
      : []),
  ]);
  const every: MenuRow[] =
    facts.computers > 1
      ? [
          { kind: "sep" },
          {
            kind: "sub",
            id: "every",
            label: "Every computer",
            icon: Globe,
            contentLabel: "Every computer's threads",
            items: batchMenuRows(facts.everyCounts, facts.everyUnread).map((row) => (row.kind === "item" ? { ...row, id: EVERY + row.id } : row)),
          },
        ]
      : [];
  // Its own page, the one its name opens (`computerLoadPage`: here, or Threads on {mac} in Settings); a key that may
  // only read sees it as words.
  return tidy([...heldRows(own, facts.held), ...every, { kind: "sep" }, { kind: "item", id: "settings", label: "Settings", icon: Settings }]);
}

/** The facts for one computer as the menu opens: counts read from the store then, never kept. */
function factsOf(id: string): ComputerMenuFacts {
  const metas = sessionStore.metas();
  const sel = { catalog: workspaceStore.getSnapshot(), lastSeen: loadLastSeen(), floor: seenFloor() };
  const environments = registry.environmentsSnapshot();
  return {
    id,
    name: registry.environment(id)?.name ?? id,
    current: environmentStore.getState().currentId,
    computers: environments.length,
    may: linkMay(id, "session.batch"),
    counts: batchCounts(metas, { ...sel, scope: hostScope(id) }),
    unread: threadsToMarkReadOnHost(metas, id).ids.length,
    everyCounts: batchCounts(metas, { ...sel, scope: EVERYWHERE }),
    everyUnread: environments.reduce((n, e) => n + threadsToMarkReadOnHost(metas, e.id).ids.length, 0),
    held: hostsHeld([id]),
    // a picture is drawn on a desktop alone, of a Mac or a PC that is not this one and is his own, for a key that may watch
    screen: previewContext().desktop && id !== LOCAL_ENVIRONMENT_ID && screenMachine(id) && linkMay(id, "video.open"),
  };
}

/** The computers whose whole screen a picture shows (docs/agents/live-video.md "A whole screen"). */
const SCREEN_PLATFORMS: ReadonlySet<string> = new Set(["darwin", "win32"]);

/**
 * A Mac or a PC of his own, whose whole screen a picture may show. A given or a managed computer (the box's binding,
 * as a hello says it) never shows its screen from afar, so it is not offered.
 */
export function screenMachine(id: string): boolean {
  if (!SCREEN_PLATFORMS.has(platformOf(id) ?? "")) return false;
  for (const e of registry.environmentsSnapshot()) {
    const kind = registry.statusOf(e.id).lastHello?.kinds?.[id]?.kind;
    if (kind) return kind !== "given" && kind !== "managed";
  }
  return true;
}

function markRead(ids: readonly string[]): void {
  for (const id of ids) {
    const unread = threadsToMarkReadOnHost(sessionStore.metas(), id);
    markSessionsSeen(unread.ids, unread.at);
  }
}

/** A pick on one computer's menu. */
export function pickComputerRow(pick: string, id: string, onAddWorkspace: (environmentId: string) => void): void {
  const every = pick.startsWith(EVERY);
  const verb = every ? pick.slice(EVERY.length) : pick;
  if (verb === "settings") shell.openSettings(computerLoadPage(id));
  else if (verb === "switch") requestEnvironmentSwitch(id);
  else if (verb === "screen") {
    showScreen(id);
    shell.openComputers("screens");
  }
  else if (verb === "add") onAddWorkspace(id);
  else if (verb === "read") markRead(every ? registry.environmentsSnapshot().map((e) => e.id) : [id]);
  else {
    const action = batchActionOfMenuId(verb);
    if (!action) return;
    const scope = every ? EVERYWHERE : hostScope(id);
    void requestThreadBatch(action, scope, () => selectionFor(scope));
  }
}

/**
 * The menu over a list of computers: a right-click (or the keyboard's menu key) on an element carrying
 * `data-menu-id={its environment id}` opens that computer's rows. The browser's /ui offers none: it holds one computer
 * and no workspace is added from it.
 */
export function ComputerMenu({ children, onAddWorkspace }: { children: ReactElement; onAddWorkspace: (environmentId: string) => void }) {
  return (
    <RowsContextMenu
      lazyMount
      label="Computer"
      disabled={isWebMode()}
      rowsFor={(id) => (id && registry.environment(id) ? computerMenuRows(factsOf(id)) : null)}
      onPick={(pick, id) => {
        if (id) pickComputerRow(pick, id, onAddWorkspace);
      }}
    >
      {children}
    </RowsContextMenu>
  );
}
