// A preview page for `bun run ui:preview src/renderer/src/chrome/WorkCrumb.preview.tsx#WorkHeadPreview`: a Work
// thread's title bar (docs/DESIGN.md "A thread's head") three ways: a chat in a project, a research thread loose in
// its job, a Work Chat, and a thread in a project of a workspace with one kind of thread. Rendered by nothing in the app.
import { workspaceStore } from "../lib/tcserver/workspaces";
import type { ProjectMeta, ThreadType, WorkspaceMeta } from "../lib/tcserver/types";
import { answerAs, JOB, Unsettled } from "../work/kit.preview";
import { TooltipProvider } from "../components/ui/tooltip";
import { ThreadHeaderStrip, type StripChip } from "./ThreadHeaderStrip";
import { OpenBesideButton } from "./OpenBesideButton";
import { ThreadMenu } from "./ThreadMenu";
import { WorkCrumb } from "./WorkCrumb";

const MIRROR = { id: "m-lan", workspaceId: JOB.id, name: "Spring LAN", mode: "local", branch: null, cwd: JOB.path, archived: false, createdAt: 2, lifeosProjectId: "lan", environmentId: "local" } as ProjectMeta;

let ready = false;

const chip = (id: string, title: string, threadType: ThreadType): StripChip => ({
  id,
  tabId: `tab-${id}`,
  live: true,
  status: "idle",
  unread: false,
  updatedAt: 0,
  thread: { id, title, status: "idle", updatedAt: 0, projectId: null, parentId: null, archived: false, threadType },
});

const fn = (): void => undefined;

function Bar({ heading, thread, project }: { heading: StripChip; thread: { projectId?: string | null; workspaceId?: string | null }; project?: string }) {
  return (
    <div className="bg-sidebar">
      <ThreadHeaderStrip
        model={{ activeId: heading.id, live: [], dormant: [], list: [], heading }}
        crumb={<WorkCrumb thread={{ ...thread, environmentId: "local" }} type={heading.thread.threadType} project={project} />}
        stripRef={fn}
        activeRef={fn}
        onSelect={fn}
        planReady={{}}
        renamingId={null}
        onStartRename={fn}
        onRename={fn}
        end={
          // The title bar's end group as ThreadHeader draws it, 12px from the window's edge (TitleBar's pe-3).
          <TooltipProvider>
            <div className="flex shrink-0 items-center gap-0.5 pe-3">
              <OpenBesideButton threadId={heading.id} />
              <ThreadMenu host={null} cost={null} rows={[]} onPick={fn} running={0} onPauseAll={() => Promise.resolve()} terminal={{ active: false }} recent={[]} onOpenRecent={fn} archived={[]} onRestore={fn} panel={{ open: false, onToggle: fn }} />
            </div>
          </TooltipProvider>
        }
      />
    </div>
  );
}

export function WorkHeadPreview() {
  if (!ready) {
    ready = true;
    const link = answerAs((method) => {
      if (method === "workspace.list") return [{ ...JOB, git: false } as WorkspaceMeta];
      if (method === "project.list") return [MIRROR];
      if (method === "session.list") return [];
      throw new Error(`no ${method}`);
    });
    workspaceStore.reset();
    workspaceStore.attach(link);
  }
  return (
    <div className="flex w-full max-w-xl flex-col gap-2">
      <Bar heading={chip("a", "Ask ITaP for two more switches", "chat")} thread={{ projectId: MIRROR.id }} />
      <Bar heading={chip("b", "Venues that seat 200 near campus", "research")} thread={{ workspaceId: JOB.id }} />
      <Bar heading={chip("c", "A gift for Sam", "chat")} thread={{}} />
      {/* A workspace with one kind of thread: the head names the project the thread lives in. */}
      <Bar heading={chip("d", "Sort the seed list by season", "chat")} thread={{ workspaceId: JOB.id }} project="Raised beds" />
      <Unsettled />
    </div>
  );
}
