import type { ReactElement } from "react";
import type { ThreadType } from "../lib/tcserver/types";
import { THREAD_MENU_ICONS } from "../surfaces/threads/threadTypes";
import { Archive, FileText, FolderPlus, MessageSquarePlus, Settings, SlidersHorizontal, Workflow, X } from "./icons";
import { RowsMenu, tidy, type MenuRow } from "./menuRows";
import { awayRows, pickAwayRow } from "./awayRows";
import { pickScheme, schemeRows } from "./schemeRows";

type Props = {
  /** The workspace header's ⋯ button. */
  trigger: ReactElement;
  /** Absent in a Work workspace, which has no projects of its own to make: the row is not drawn. */
  onNewProject?: () => void;
  onNewChat: () => void;
  /** Settled, seen, unpinned roots across the workspace (0 greys the item)
   *  and the per-type rows under the all-types one, read when the menu opens. */
  dormant: () => { count: number; groups: readonly { type: string; label: string }[] };
  onArchiveDormant: () => void;
  onArchiveDormantType?: (type: string) => void;
  /** Absent when the rail that owns the appearance menu is not on screen. */
  onWorkspaceSettings?: () => void;
  onThreadDefaults?: () => void;
  onOrchestration?: () => void;
  /** The workspace's default preamble for projects without their own. */
  onPreamble?: () => void;
  onRemoveWorkspace?: () => void;
  canNewProject: boolean;
  /** The workspace's key (lib/workspaceScheme.ts `workspaceKeyOf`): its Appearance row. */
  schemeKey?: string | null;
  /** The key Away knows the workspace by (lib/awayPlace.ts, the one in front): its Away row. */
  awayKey?: string | null;
  /** The name of the workspace that key names, when it is not this one (a repo linked to a job): the row says it. */
  awayName?: string | null;
};

/** The menu's rows, read when it opens. */
export function workspaceMenuRows({
  onNewProject,
  dormant,
  onWorkspaceSettings,
  onThreadDefaults,
  onOrchestration,
  onPreamble,
  onRemoveWorkspace,
  canNewProject,
  schemeKey,
  awayKey,
  awayName,
}: Omit<Props, "trigger" | "onNewChat" | "onArchiveDormant" | "onArchiveDormantType">): MenuRow[] {
  const { count: dormantCount, groups: dormantGroups } = dormant();
  return tidy([
    ...(onNewProject ? [{ kind: "item", id: "new-project", label: "New project", icon: FolderPlus, disabled: !canNewProject } satisfies MenuRow] : []),
    { kind: "item", id: "new-chat", label: "New chat", icon: MessageSquarePlus },
    { kind: "sep" },
    {
      kind: "item",
      id: "archive-dormant",
      label: dormantCount > 0 ? `Archive ${dormantCount} dormant thread${dormantCount === 1 ? "" : "s"}` : "Archive dormant threads",
      icon: Archive,
      disabled: dormantCount === 0,
    },
    ...dormantGroups.map((g): MenuRow => ({
      kind: "item",
      id: `archive-dormant:${g.type}`,
      label: g.label,
      icon: THREAD_MENU_ICONS[g.type as ThreadType] ?? Archive,
    })),
    { kind: "sep" },
    ...(onThreadDefaults ? [{ kind: "item", id: "thread-defaults", label: "Thread defaults", icon: SlidersHorizontal } as const] : []),
    ...(onOrchestration ? [{ kind: "item", id: "orchestration", label: "Orchestration", icon: Workflow } as const] : []),
    ...(onPreamble ? [{ kind: "item", id: "preamble", label: "Preamble…", icon: FileText } as const] : []),
    ...(onWorkspaceSettings ? [{ kind: "item", id: "settings", label: "Workspace settings", icon: Settings } as const] : []),
    ...schemeRows(schemeKey),
    ...awayRows(awayKey, awayName),
    { kind: "sep" },
    ...(onRemoveWorkspace ? [{ kind: "item", id: "remove", label: "Remove workspace", icon: X, danger: true } as const] : []),
  ]);
}

/** The ⋯ menu on a workspace header. */
export function WorkspaceMenu({
  trigger,
  onNewProject,
  onNewChat,
  dormant,
  onArchiveDormant,
  onArchiveDormantType,
  onWorkspaceSettings,
  onThreadDefaults,
  onOrchestration,
  onPreamble,
  onRemoveWorkspace,
  canNewProject,
  schemeKey,
  awayKey,
  awayName,
}: Props) {
  const rows = (): MenuRow[] =>
    workspaceMenuRows({ onNewProject, dormant, onWorkspaceSettings, onThreadDefaults, onOrchestration, onPreamble, onRemoveWorkspace, canNewProject, schemeKey, awayKey, awayName });
  const pick = (id: string) => {
    if (pickScheme(id, schemeKey)) return;
    if (pickAwayRow(id, awayKey)) return;
    if (id === "new-project") onNewProject?.();
    else if (id === "new-chat") onNewChat();
    else if (id === "archive-dormant") onArchiveDormant();
    else if (id.startsWith("archive-dormant:")) onArchiveDormantType?.(id.slice("archive-dormant:".length));
    else if (id === "thread-defaults") onThreadDefaults?.();
    else if (id === "orchestration") onOrchestration?.();
    else if (id === "preamble") onPreamble?.();
    else if (id === "settings") onWorkspaceSettings?.();
    else if (id === "remove") onRemoveWorkspace?.();
  };
  return (
    <RowsMenu
      label="Workspace actions"
      tip={{ label: "Workspace options", side: "bottom" }}
      trigger={trigger}
      rows={rows}
      onPick={pick}
      className="w-52"
    />
  );
}
