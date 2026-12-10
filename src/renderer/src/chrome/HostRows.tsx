import { useEffect, useState } from "react";
import {
  useEnvironments,
  useEnvironmentStatuses,
  useSlowEnvironments,
  type Environment,
  type EnvironmentStatus,
  useGraceEnd,
} from "../lib/connection";
import { bootResumeLine, dismissBootResume, useBootResumeNotices } from "../lib/bootResume";
import { requestEnvironmentSwitch } from "../lib/environmentSwitch";
import { statusText } from "../lib/hostConnection";
import { threadsToMarkReadOnHost } from "../lib/markRead";
import { loadLastSeen, markSessionsSeen, seenFloor } from "../lib/sessionSeen";
import { sessionStore } from "../lib/tcserver/store";
import { workspaceStore } from "../lib/tcserver/workspaces";
import { hostScope, requestThreadBatch } from "../lib/threadBatch";
import { batchActionOfMenuId, batchCounts, batchMenuRows } from "../lib/threadBatchMenu";
import { selectionFor } from "../lib/threadBatchSelection";
import { useCurrentEnvironmentId } from "../stores/environment";
import { shell } from "../stores/shell";
import { DropdownMenu, DropdownMenuContent } from "../components/ui/lazy-menus";
import { Spinner } from "../components/ui/spinner";
import { DeployDriftMark } from "./DeployDrift";
import { HostGlyph } from "./HostGlyph";
import { loadToast } from "./toastSync";
import { FolderPlus, LogIn, Server, Settings } from "./icons";
import { tidy, useMenuBody, type MenuRow } from "./menuRows";
import { RailRow } from "./RailRow";
import { hostsHeld } from "./hostOffline";
import { awayWordOf } from "../lib/hostState";
import { linkMay } from "../lib/linkMayCore";
import { computerPageOf } from "../lib/computerPage";

/** A host's connection dot: quiet while open, amber while it tries or is slow, red refused. */
export function toneOf(status: EnvironmentStatus, slow = false): string {
  // A host that is well needs no colour: the dot is quiet, and only trouble tints it.
  if (status.transport === "open") return slow ? "bg-warning" : status.fresh ? "bg-muted-foreground" : "bg-muted-foreground/50";
  switch (status.transport) {
    case "connecting":
    case "reconnecting":
      return "bg-warning";
    case "unauthorized":
      return "bg-destructive";
    default:
      return "bg-muted-foreground/30";
  }
}

/** One host's state, the trailing fact of its row in the menu: "Connected", "Signed out", "Asleep". An open link says its
 *  own words unless the box sees the machine away (asleep, gone); else the one state's word (src/shared/hostState.ts). */
const hostState = (id: string, status: EnvironmentStatus | undefined, slow: boolean): string => {
  const away = awayWordOf(id);
  return away ?? (status ? statusText(status, slow) : "Offline");
};

/** "This Mac, connected", one host's words for the row's aria-label. */
function hostWord(environment: Environment, status: EnvironmentStatus | undefined, slow: boolean): string {
  const state = hostState(environment.id, status, slow);
  return `${environment.name}, ${state.charAt(0).toLowerCase()}${state.slice(1)}`;
}

/**
 * The hosts at the rail's foot: one row, drawn only with two or more
 * hosts, ending in one dot per host. Its menu has a submenu per host (the
 * glyph, the name, the state and the `+N` deploy drift), each with Switch
 * to, Add workspace here, the fleet switches and Settings (its own page).
 */
export function HostsRow({ onAddWorkspace }: { onAddWorkspace: (environmentId: string) => void }) {
  const environments = useEnvironments();
  const statuses = useEnvironmentStatuses();
  const slow = useSlowEnvironments();
  const [open, setOpen] = useState(false);
  // A host's submenu is held only past its link's grace (`hostsHeld`): an open menu reads again when it ends.
  useGraceEnd(environments.map((e) => e.id));
  if (environments.length < 2) return null;
  const label = `Hosts: ${environments.map((e) => hostWord(e, statuses.get(e.id), slow.has(e.id))).join("; ")}`;
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <RailRow
        icon={Server}
        label="Hosts"
        ariaLabel={label}
        menuTrigger
        trailing={
          <span className="flex items-center">
            {/* Each host keeps one 10px box (the 6px dots 4px apart), so a dot
                turning into the spinner moves no other dot. */}
            {environments.map((environment) => {
              const status = statuses.get(environment.id);
              const trying = !!status && (status.transport === "connecting" || status.transport === "reconnecting");
              return (
                <span key={environment.id} data-host-dot className="grid size-2.5 place-items-center">
                  {trying ? (
                    <Spinner aria-hidden data-host-status={status.transport} className="size-2.5 text-warning" />
                  ) : (
                    <span
                      data-host-status={status?.transport ?? "none"}
                      className={`size-1.5 rounded-full ${status ? toneOf(status, slow.has(environment.id)) : "bg-muted-foreground/30"}`}
                    />
                  )}
                </span>
              );
            })}
          </span>
        }
      />
      <DropdownMenuContent side="right" align="end" aria-label="Hosts">
        <HostsMenuRows
          environments={environments}
          words={new Map(environments.map((e) => [e.id, hostState(e.id, statuses.get(e.id), slow.has(e.id))]))}
          held={new Map(environments.map((e) => [e.id, hostsHeld([e.id])]))}
          onAddWorkspace={onAddWorkspace}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The Hosts menu as `MenuRow` data (DESIGN.md "Panels, modals, menus"):
 *  a submenu per host, its glyph, name, state and deploy drift, with Switch
 *  to, Add workspace here and the fleet switches (counted when the menu
 *  opens), and last that computer's own page in Settings. Drawn by the menu body, which an open menu
 *  has always loaded. */
function HostsMenuRows({
  environments,
  words,
  held,
  onAddWorkspace,
}: {
  environments: readonly Environment[];
  words: ReadonlyMap<string, string>;
  /** A host away holds its submenu, its link words the reason: every verb in it would be refused. */
  held: ReadonlyMap<string, string | null>;
  onAddWorkspace: (environmentId: string) => void;
}) {
  const Body = useMenuBody();
  const currentId = useCurrentEnvironmentId();
  if (!Body) return null;
  const metas = sessionStore.metas();
  const sel = { catalog: workspaceStore.getSnapshot(), lastSeen: loadLastSeen(), floor: seenFloor() };
  const rows: MenuRow[] = [
    ...environments.map((environment): MenuRow => {
      const { id, name } = environment;
      const unread = threadsToMarkReadOnHost(metas, id);
      return {
        kind: "sub",
        id: `host:${id}`,
        label: name,
        // The row names the host: the glyph is bare (no tooltip, no name of
        // its own), centred in the menu's 14px glyph column.
        icon: () => (
          <span aria-hidden className="grid size-3.5 shrink-0 place-items-center">
            <HostGlyph environmentId={id} bare />
          </span>
        ),
        contentLabel: `${name} actions`,
        ...(held.get(id) ? { disabled: true, reason: held.get(id)! } : {}),
        trailing: (
          <>
            {words.get(id)}
            <DeployDriftMark environmentId={id} />
          </>
        ),
        items: tidy([
          ...(id !== currentId ? [{ kind: "item", id: `switch:${id}`, label: `Switch to ${name}`, icon: LogIn } as const] : []),
          // A key that may only read (D5) is offered no verb its host would refuse: Switch to alone.
          ...(linkMay(id, "session.batch")
            ? [
                { kind: "item", id: `add:${id}`, label: "Add workspace here…", icon: FolderPlus } as const,
                { kind: "sep" } as const,
                ...batchMenuRows(batchCounts(metas, { ...sel, scope: hostScope(id) }), unread.ids.length).map((row) =>
                  row.kind === "item" ? { ...row, id: `${row.id}:${id}` } : row,
                ),
              ]
            : []),
          // Its own page in Settings (Sharing for this computer); a key that may only read still sees it as words there.
          { kind: "sep" },
          { kind: "item", id: `settings:${id}`, label: "Settings", icon: Settings },
        ]),
      };
    }),
  ];
  const onPick = (pick: string) => {
    const at = pick.lastIndexOf(":");
    const verb = pick.slice(0, at);
    const id = pick.slice(at + 1);
    if (verb === "settings") shell.openSettings(computerPageOf(id));
    else if (verb === "switch") requestEnvironmentSwitch(id);
    else if (verb === "add") onAddWorkspace(id);
    else if (verb === "read") {
      const unread = threadsToMarkReadOnHost(sessionStore.metas(), id);
      markSessionsSeen(unread.ids, unread.at);
    } else if (batchActionOfMenuId(verb)) {
      const scope = hostScope(id);
      void requestThreadBatch(batchActionOfMenuId(verb)!, scope, () => selectionFor(scope));
    }
  };
  return <Body.MenuRows items={rows} onPick={onPick} kind="dropdown" />;
}

/**
 * "7 threads resumed after restart", once per boot of a host, as a toast
 * (with the host's name under it when there are two or more). Mounted once,
 * by the rail.
 */
export function useBootResumeToasts(): void {
  const notices = useBootResumeNotices();
  const environments = useEnvironments();
  useEffect(() => {
    if (notices.length === 0) return;
    const lines = notices.map((notice) => ({
      line: bootResumeLine(notice.count),
      host: environments.length > 1 ? environments.find((e) => e.id === notice.environmentId)?.name : undefined,
    }));
    for (const notice of notices) dismissBootResume(notice.environmentId);
    void loadToast().then((toast) => {
      for (const { line, host } of lines) toast(line, host ? { description: host } : undefined);
    });
  }, [environments, notices]);
}
