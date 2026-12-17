import { normalizeProjectPath } from "../../../lib/recents";
import type { WorkspaceIdentity, WorkspaceTab, CodeKey, JobKey } from "../../identity";
import type { Route, WorkspaceRef } from "../../ports";

export function projectChoices(identity: WorkspaceIdentity, route: Route, member: WorkspaceRef | undefined,
  work: ReadonlySet<string>, archived: ReadonlySet<string>, denied: (env: string) => boolean) {
  const choices = identity.tabs.flatMap(tab => {
    const w = tab.job ? tab.job.home ?? tab.job.copies[0] : tab.code[0].leader;
    if (!w || archived.has(normalizeProjectPath(w.path))) return [];
    if (tab.job && (!w.sector || !tab.job.copies.some(copy => work.has(copy.environmentId) && !denied(copy.environmentId)))) return [];
    if (!tab.job && !tab.code[0].copies.some(copy => !denied(copy.environmentId))) return [];
    return [{ tab, w, key: tab.key, name: tab.label }];
  });
  const target = route.kind === "thread" ? route.target ?? member : member;
  const key = ("workspaceKey" in route && route.workspaceKey) || (target && identity.tabsFor(target)[0]?.key);
  // A code route can outlive the solo tab when a link arrives.
  const current = choices.find(choice => choice.key === key) ??
    choices.find(choice => choice.tab.code.some(repo => repo.key === key));
  return { current, jobs: choices.filter(choice => choice.tab.job), job: current?.tab.job ? current : undefined };
}

// The native rail takes the repo key. After the link push, the frame
// derives its containing project from that repo's new membership.
export function addedRoute(tabs: readonly WorkspaceTab[], project: JobKey, repo: CodeKey): Route | undefined {
  const owner = tabs.find(tab => tab.key === project);
  if (!owner?.code.some(group => group.key === repo)) return;
  return { version: 2, kind: "workspace", workspaceKey: repo };
}
