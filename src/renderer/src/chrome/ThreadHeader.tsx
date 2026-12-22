import { onWorkspacePolicy, workspacePolicy } from "../lib/workspacePolicy";
import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import type { ThreadRules } from "@server/shared/rules";
import type { ThreadType } from "../lib/tcserver/types";
import type { HeaderModel } from "../lib/threadHeaderModel";
import type { ReadyMap } from "../lib/threadStripModel";
import { TooltipProvider } from "../components/ui/tooltip";
import { AgentsCue } from "./AgentsCue";
import { ComputerCue } from "./ComputerCue";
import { NewThreadButton } from "./NewThreadButton";
import { OpenBesideButton } from "./OpenBesideButton";
import { ProjectPlanChip } from "./ProjectPlanChip";
import {
  ThreadHeaderStrip,
  type ArchivedThread,
  type ChipThread,
  type StripOverflow,
} from "./ThreadHeaderStrip";
import { ThreadMenu } from "./ThreadMenu";
import { useThreadHost } from "./ThreadHostChip";
import { useThreadMenu } from "./useThreadMenu";
import { workHeadChunk } from "../surfaces/chunks";
import { useMasterIds } from "../lib/masterThread";
import { useOwnNeed } from "../lib/threads/agents";
import { useTerminalRepo } from "../lib/openedRepos";
import { useWorkSessionId } from "../lib/workRow";
import { useWorkView } from "../lib/workSwitch";
import { shell, useShell } from "../stores/shell";
import { workspaceStore } from "../lib/tcserver/workspaces";
import { sessionStore } from "../lib/tcserver/store";

// The crumb is Work's: it rides the head's chunk, so a code thread loads none of it and the first paint holds none.
const WorkCrumb = workHeadChunk.surface("WorkCrumb");

/**
 * The deck title bar's thread surface: temp-code's strip and heading
 * controls inside the app's shell. The chips' right-click and the ⋯ menu
 * are the thread's one menu (chrome/useThreadMenu.tsx); this keeps the
 * inline rename, Pause all and the panel toggle, and hands rename, archive,
 * delete, the type and the options back to App by thread id. The end group
 * is the project plan's chip when there is one, the live-agents cue while a
 * subagent of the thread on screen is live (chrome/AgentsCue.tsx, its own
 * subscriber), the computer cue while a computer session this desktop can
 * draw is live in its tree (chrome/ComputerCue.tsx), then ⋯, then Panel. The home
 * draws no strip: the thread on screen's title, then the same end group.
 */

// A create can supply linkFrom before either the route or the tab changes.
// Listen to the same inputs the policy uses to pick the project crumb.
function useProjectHeading(id?: string | null) {
  const policy = useSyncExternalStore(onWorkspacePolicy, workspacePolicy);
  const subscribe = useMemo(() => (changed: () => void) => {
    if (!id || !policy) return () => {};
    const off = [sessionStore.subscribeSession(id, changed), sessionStore.onMetaChange(changed),
      workspaceStore.subscribe(changed)];
    if (policy.subscribeSteps) off.push(policy.subscribeSteps(changed));
    if (policy.subscribePlace) off.push(policy.subscribePlace(changed));
    return () => off.forEach(stop => stop());
  }, [id, policy]);
  const job = useSyncExternalStore(subscribe, () => id ? policy?.heading(id) : undefined);
  const step = useSyncExternalStore(subscribe, () => id && job ? policy?.step?.(id) : undefined);
  const project = useSyncExternalStore(subscribe, () => id && job ? policy?.projectName?.(id) : undefined);
  return { job, step, project };
}

export type ThreadHeaderProps = {
  model: HeaderModel<ChipThread>;
  planReady: ReadyMap;
  archived: ArchivedThread[];
  /** The selected project's workspace, for the tune's base rules. */
  workspaceId: string | null;
  /** The active thread's cumulative cost in dollars, when known. */
  cost: number | null;
  /** Roots with live work anywhere in their tree. */
  running: number;
  railOpen: boolean;
  /** False while the thread's row is too narrow to draw the panel. */
  panelRoom?: boolean;
  /** The thread in the focused pane, drawn as a chip or not (an unsent draft has none): a Work draft's crumb reads it. */
  onScreenId?: string | null;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onArchive: (id: string) => void;
  onDelete: (id: string) => void;
  onSetRules: (id: string, rules: ThreadRules | null) => void;
  onRestore: (id: string) => void;
  onNew: () => void;
  onPauseAll: () => Promise<unknown>;
  onToggleRail: () => void;
  /** The thread menu's Type rows (App's onThreadTypeChange). */
  onSetType: (id: string, threadType: ThreadType) => void;
};

export function ThreadHeader({
  model,
  planReady,
  archived,
  workspaceId,
  cost,
  running,
  railOpen,
  panelRoom,
  onScreenId = null,
  onSelect,
  onRename,
  onArchive,
  onDelete,
  onSetRules,
  onRestore,
  onNew,
  onPauseAll,
  onToggleRail,
  onSetType,
  onShowTerminal,
  onNewTerminal,
  projectTerminalActive = false,
  standIns,
  stripRef,
  overflow,
  onScrollBy,
  activeRef,
}: ThreadHeaderProps & {
  stripRef: (el: HTMLDivElement | null) => void;
  /** The live row's overflow and its scroll, from the title bar. */
  overflow?: StripOverflow;
  onScrollBy?: (direction: -1 | 1) => void;
  activeRef: (el: HTMLDivElement | null) => void;
  /** The project terminal, from the title bar: the menu's Terminal row. */
  onShowTerminal?: () => void;
  onNewTerminal?: () => void;
  projectTerminalActive?: boolean;
  /** The rail's stand-ins while it is closed (chrome/TitleBar.tsx): they
   *  lead the end group, so Panel stays last. */
  standIns?: ReactNode;
}) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const menu = useThreadMenu({
    onRename: setRenamingId,
    onArchive,
    onDelete,
    onSetType,
    onSetRules,
  });
  const host = useThreadHost(model.activeId);
  // A Work thread in front: no terminal and no project plan, both a code project's.
  const shownId = model.activeId ?? onScreenId;
  const work = useWorkSessionId(shownId);
  const repo = useTerminalRepo(shownId);
  const { job, step: currentStep, project } = useProjectHeading(shownId);
  const place = job && { workspaceId: job.id, environmentId: job.environmentId };
  const masterIds = useMasterIds();
  // The active chip sits on either row: a settled thread on screen is on the
  // shelf; on the home, with no strip, it is the bar's title.
  const chipOf = (id: string | null) =>
    model.live.find((c) => c.id === id) ??
    model.dormant.find((c) => c.id === id) ??
    (model.heading?.id === id ? model.heading : null) ??
    null;
  const activeChip = chipOf(model.activeId);

  const commitRename = (id: string, title: string) => {
    setRenamingId(null);
    const chip = chipOf(id);
    if (title && chip && title !== chip.thread.title) onRename(id, title);
  };

  const empty = model.live.length === 0 && model.dormant.length === 0;
  // A Work thread in front has no strip of chips: the bar is its crumb, the job's dot, its project and its title.
  // An unsent Work draft: the bar is its crumb alone, the job's dot and its project, until it is sent.
  const draftWhere = useDraftWhere(work || job ? (activeChip?.id ?? onScreenId) : null);
  const workHeading = (work || job) && !draftWhere && activeChip;
  // The line above the composer names a failed or stopped thread's reason while it reads Needs you: no step here,
  // since the layout's own step (`policy.step`) and the record's fall-back would both say that reason again.
  const ownNeed = useOwnNeed(job && activeChip ? activeChip.id : null);
  const named = ownNeed === "failed" || ownNeed === "stopped";
  const step = job && activeChip && !named && (currentStep || activeChip.thread.busyWith?.line || activeChip.thread.statusDetail || activeChip.thread.activity);
  // A Work view (Mail) or place (Today) over the thread: the bar names the job alone, not the thread it covers.
  const viewOver = useWorkView() !== null;
  const placeOver = useShell((s) => s.workPlace !== null);
  const covered = !!workHeading && (viewOver || placeOver);
  return (
    <>
      <ThreadHeaderStrip
        model={
          workHeading || draftWhere
            ? { ...model, live: [], dormant: [], list: [...model.live, ...model.dormant], heading: workHeading && !covered ? activeChip : null }
            : model
        }
        crumb={covered ? <WorkCrumb thread={place ?? activeChip.thread} last /> : workHeading ? <WorkCrumb thread={place ?? activeChip.thread} project={project} type={activeChip.thread.threadType ?? null} /> : draftWhere ? <WorkCrumb thread={place ?? draftWhere} project={project} last /> : undefined}
        planReady={planReady}
        renamingId={renamingId}
        onSelect={onSelect}
        onStartRename={setRenamingId}
        onRename={commitRename}
        menu={{
          rowsFor: (id) => (id ? menu.rowsFor(id) : null),
          onPick: (pick, id) => id && menu.onPick(id, pick),
          onOpenChange: (open, id) => menu.onOpenChange(id, open),
        }}
        activeRef={activeRef}
        masterIds={masterIds}
        stripRef={stripRef}
        overflow={overflow}
        onScrollBy={onScrollBy}
        trailing={<NewThreadButton workspaceId={workspaceId} empty={empty} onStart={onNew} />}
        end={
          // Its own TooltipProvider: the strip's rows each have theirs, so no
          // provider sits around a scroller (the lazy one remounts what it wraps).
          <TooltipProvider>
            <HeaderEnd
              standIns={standIns}
              step={!covered && step && step !== activeChip?.thread.title ? step : undefined}
              heading={job && workHeading && !covered ? activeChip.id : undefined}
            >
              {work || job ? null : <ProjectPlanChip />}
              <AgentsCue threadId={model.activeId} room={panelRoom} />
              <ComputerCue threadId={model.activeId} room={panelRoom} />
              {/* A Work thread on screen in its own seat: a view or place over it, or a draft, has nothing to open beside. */}
              {workHeading && !covered ? <OpenBesideButton threadId={activeChip.id} /> : null}
              <ThreadMenu
                host={activeChip && !job ? host.host : null}
                cost={cost}
                rows={activeChip ? menu.rowsFor(activeChip.id) : []}
                onPick={(id) => activeChip && menu.onPick(activeChip.id, id)}
                onOpen={() => menu.onOpenChange(model.activeId, true)}
                running={running}
                onPauseAll={onPauseAll}
                terminal={work && !repo ? { active: false } : { onShow: onShowTerminal, onNew: onNewTerminal, active: projectTerminalActive }}
                recent={model.dormant}
                onOpenRecent={onSelect}
                archived={archived}
                onRestore={onRestore}
                panel={{ open: railOpen, room: panelRoom, onToggle: onToggleRail }}
                onPrototypes={
                  !work && activeChip?.thread.projectId && activeChip.thread.environmentId
                    ? () => shell.openPrototypes({ projectId: activeChip.thread.projectId!, environmentId: activeChip.thread.environmentId! })
                    : undefined
                }
              />
            </HeaderEnd>
          </TooltipProvider>
        }
      />
      {menu.dialogs}
    </>
  );
}

/**
 * The bar's end: the stand-ins, the thread's step, then the controls. The step is a child of the bar's own row, not of
 * the controls' group, and asks the row for no width of its own (a basis of nothing): it fills the room the title and
 * the controls leave, set against the controls. So the title never gives way to it; it is whole while the bar has
 * the room, it alone is cut when the bar runs short, and it goes when too little is left to say anything. The controls keep their width.
 */
export function HeaderEnd({ standIns, step, heading, children }: {
  standIns?: ReactNode; step?: string; heading?: string; children: ReactNode;
}) {
  return (
    <>
      {standIns ? <div className="me-0.5 flex shrink-0 items-center gap-0.5">{standIns}</div> : null}
      {step ? (
        // The room is a container, and the step is drawn only when 72px of it is left: in less, a letter and an
        // ellipsis say nothing, and a step that is not drawn is not read aloud either.
        <span className="@container/step me-2.5 hidden h-4 min-w-0 grow-[999] basis-0 min-[960px]:block">
          <span data-project-step className="hidden truncate text-end text-xs text-muted-foreground @min-[4.5rem]/step:block">{step}</span>
        </span>
      ) : null}
      <div data-project-heading={heading} className="flex shrink-0 items-center gap-0.5">{children}</div>
    </>
  );
}

/** Where an unsent draft files, as one string so a push that moves anything else renders nothing; null for none or a sent thread. */
function useDraftWhere(id: string | null): { workspaceId: string | null; projectId: string | null; environmentId: string } | null {
  const key = useSyncExternalStore(sessionStore.subscribe, () => {
    const s = id && sessionStore.isDraft(id) ? sessionStore.get(id) : undefined;
    return s ? `${s.environmentId}\n${s.workspaceId ?? ""}\n${s.projectId ?? ""}` : "";
  });
  return useMemo(() => {
    if (!key) return null;
    const [environmentId, workspaceId, projectId] = key.split("\n");
    return { environmentId: environmentId!, workspaceId: workspaceId || null, projectId: projectId || null };
  }, [key]);
}
