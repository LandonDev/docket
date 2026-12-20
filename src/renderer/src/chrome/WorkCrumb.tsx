import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbSeparator } from "../components/ui/breadcrumb";
import { TypeGlyph } from "../surfaces/threads/TypeGlyph";
import type { ThreadType } from "../lib/tcserver/types";
import { SectorDot } from "./WorkspaceGlyph";
import { useWorkspaceCatalog } from "../lib/tcserver/workspaces";
import { openWorkView } from "../lib/workSwitch";

/**
 * Where a Work thread files, before its title in the title bar (docs/DESIGN.md
 * "A thread's head"): the job's dot, then its project (a press opens the
 * project's page) or, loose in the job, the job's name, then a chevron. A Work
 * Chat files in no job and has none. A sent thread's type glyph ends it, 6px
 * from the title, as a code thread's chip leads with its type. It is the
 * shared Breadcrumb (components/ui/breadcrumb.tsx), a trail of one place, set
 * at the title bar's 4px rhythm; it rides the work-head chunk with it. In a
 * workspace with one kind of thread, `project` names the project the thread
 * lives in (One Docket's policy), in place of the job's name.
 */
export function WorkCrumb({
  thread,
  last = false,
  type,
  project: lives,
}: {
  thread: { projectId?: string | null; workspaceId?: string | null; environmentId?: string };
  /** Nothing follows it (an unsent draft has no title yet): no chevron. */
  last?: boolean;
  /** The thread's type, drawn just before its title; a draft has none yet. */
  type?: ThreadType | null;
  /** The project the thread lives in, where its workspace has one kind of thread. */
  project?: string;
}) {
  const catalog = useWorkspaceCatalog();
  const project = thread.projectId ? catalog.projects.find((p) => p.id === thread.projectId && (!thread.environmentId || p.environmentId === thread.environmentId)) : undefined;
  const workspaceId = project?.workspaceId ?? thread.workspaceId;
  const workspace = workspaceId ? catalog.workspaces.find((w) => w.id === workspaceId && (!thread.environmentId || w.environmentId === thread.environmentId)) : undefined;
  const glyph = type === undefined ? null : <TypeGlyph type={type} className="me-0.5 size-3.5" />;
  if (!workspace) return glyph ? <span data-work-crumb className="flex shrink-0 items-center ps-3">{glyph}</span> : null;
  const lifeos = lives ? undefined : project?.lifeosProjectId;
  const name = lives ?? project?.name ?? workspace.name;
  return (
    <Breadcrumb data-work-crumb aria-label="Filed under" className="flex shrink ps-3">
      <BreadcrumbList className="min-h-0 flex-nowrap gap-1 leading-5">
        <BreadcrumbItem className="gap-1">
          <SectorDot sector={workspace.sector} className="size-3" />
          {lifeos ? (
            <BreadcrumbLink
              data-tauri-drag-region="false"
              onClick={() => openWorkView({ workspaceId: workspace.id, view: "projects", project: lifeos })}
              // The crumb's own look: the name sits at the dot's 4px, its fill 4px round it on hover.
              className="-mx-1 h-5 max-w-none rounded-sm px-1 hover:bg-chrome-hover-ghost"
            >
              {name}
            </BreadcrumbLink>
          ) : (
            <span className="min-w-0 truncate">{name}</span>
          )}
          {last ? null : <BreadcrumbSeparator />}
          {glyph}
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  );
}
