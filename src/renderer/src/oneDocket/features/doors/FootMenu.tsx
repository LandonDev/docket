import { useMemo } from "react";
import { useStore } from "zustand";
import { ThreadMenu } from "../../../chrome/ThreadMenu";
import { useThreadMenu } from "../../../chrome/useThreadMenu";
import { registry, useEnvironmentStatuses } from "../../../lib/connection";
import { linkMay } from "../../../lib/linkMayCore";
import { copiesOf } from "../../../lib/projectHostChoice";
import { findProjectTerminal } from "../../../lib/projectTerminal";
import { useSessionMetasWhere } from "../../../lib/tcserver/metaSelect";
import { useWorkspaceCatalog } from "../../../lib/tcserver/workspaces";
import { pausableRoots } from "../../../lib/threadStripModel";
import { useWorkSessionId } from "../../../lib/workRow";
import { useTerminalRepo } from "../../../lib/openedRepos";
import { headerStore } from "../../../stores/header";
import { dockCwdOf, useProject } from "../../../stores/project";
import { shell } from "../../../stores/shell";
import { useTerminals } from "../../../stores/terminals";
import type { TitleActions } from "../../ports";
import { windowMark } from "../../frame/windowMark";

// The status line holds the menu: the pane's own strip shows none (doors.css).
const markMenu = windowMark("data-foot-menu", ".one-status");

// The title bar publishes the ordered strip, including the held departure
// and its shelf. Use that same scope for the menu at the foot of the list.
export function FootMenu({ actions }: { actions: TitleActions }) {
  const events = actions.headerEvents;
  const model = useStore(headerStore, state => state.model);
  const id = model.activeId;
  const work = useWorkSessionId(id);
  const repo = useTerminalRepo(id);
  const menu = useThreadMenu({
    onArchive: events.onArchive, onDelete: events.onDelete,
    onSetType: events.onSetType, onSetRules: events.onSetRules,
  });
  const { projects } = useWorkspaceCatalog();
  const selectedProjectId = useProject(s => s.selectedProjectId);
  const projectCwd = useProject(s => s.projectCwd);
  const folder = dockCwdOf({ projectCwd, selectedProjectId }, projects);
  const terminal = useTerminals(s => !!findProjectTerminal(s.docks, folder)?.pane.files.length);
  const ids = useMemo(() => {
    const project = projects.find(p => p.id === selectedProjectId);
    return new Set([selectedProjectId, ...copiesOf(projects, project?.linkId).map(p => p.id)]);
  }, [projects, selectedProjectId]);
  const archived = useSessionMetasWhere(m => !!m.projectId && m.archived && !m.parentId && ids.has(m.projectId));
  useEnvironmentStatuses();
  const chips = [...model.live, ...model.dormant];
  const chip = chips.find(c => c.id === id) ?? model.heading;
  const env = chip?.thread.environmentId;
  const projectId = chip?.thread.projectId;
  const connected = () => !!id && !!env && registry.holds(env);
  const roots = (model.list ?? chips).filter(c => c.id !== model.outsideId).map(c => c.thread);
  const refused = new Set(roots.flatMap(t => t.environmentId &&
    (!registry.holds(t.environmentId) || !linkMay(t.environmentId, "session.pauseAllRunning")) ? [t.environmentId] : []));
  return (
    <div ref={markMenu} className="one-thread-menu">
      <ThreadMenu
        host={null}
        cost={null}
        rows={id && connected() ? menu.rowsFor(id) : []}
        onOpen={() => { if (connected()) menu.onOpenChange(id, true); }}
        onPick={pick => { if (id && connected()) menu.onPick(id, pick); }}
        running={pausableRoots(roots, refused).length}
        onPauseAll={events.onPauseAll}
        terminal={work && !repo ? { active: false } : { active: terminal, onShow: actions.onShowTerminal, onNew: actions.onNewTerminal }}
        recent={model.dormant}
        onOpenRecent={events.onSelect}
        archived={archived.filter(m => registry.holds(m.environmentId)).sort((a, b) => b.updatedAt - a.updatedAt)
          .map(m => ({ id: m.id, title: m.title, type: m.threadType, updatedAt: m.updatedAt }))}
        onRestore={events.onRestore}
        panel={{ open: false, onToggle: events.onToggleRail }}
        onPrototypes={!work && env && projectId && connected()
          ? () => { if (connected()) shell.openPrototypes({ projectId, environmentId: env }); }
          : undefined}
      />
      {menu.dialogs}
    </div>
  );
}
