import { useLinkMay } from "../../../lib/linkMayCore";
import type { JobGroup, WorkspaceIdentity } from "../../identity";
import { ReviewProjects } from "./ReviewProjects";
import { useProjects } from "./store";

const NONE: readonly string[] = [];

/**
 * Review projects for one workspace, as its doors open it: the tab's menu and Pages. It reads what the window
 * holds of the saved list, so the sheet knows what Apply would change, and whether this window may apply at all.
 */
export function Review({ job, identity, onClose }: { job: JobGroup; identity: WorkspaceIdentity; onClose(): void }) {
  const saved = useProjects(job)?.list;
  const mayApply = useLinkMay(job.home?.environmentId ?? "", "work.projects.apply");
  // A project left as "earlier" is kept for search alone: it is no part of the list he reviews.
  const savedIds = saved ? saved.projects.filter(project => project.state !== "earlier").map(project => project.id) : NONE;
  return <ReviewProjects job={job} label={job.label} identity={identity} savedIds={savedIds} mayApply={!!job.home && mayApply} onClose={onClose} />;
}
