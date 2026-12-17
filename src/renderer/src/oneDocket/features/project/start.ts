import { useLayoutEffect, useRef } from "react";
import { sessionStore } from "../../../lib/tcserver/store";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { registerWorkspacePolicy, type WorkspacePolicy } from "../../../lib/workspacePolicy";
import type { FramePorts } from "../../ports";
import { ownerTab, type JobKey, type WorkspaceKey } from "../../identity";

// Keep an unsent draft attached to the job that opened it, even if a
// second job shares this repo or the tabs move before the first send.
const drafts = new Map<string, JobKey>();
const prefix = "docket.project.origin.";
export function rememberOrigin(id: string, key: JobKey) {
  if (drafts.has(id)) return;
  drafts.set(id, key);
  try { sessionStorage.setItem(prefix + id, key); } catch { /* The in-memory pin still applies. */ }
}
function pinned(id: string) {
  try { return drafts.get(id) ?? sessionStorage.getItem(prefix + id); } catch { return drafts.get(id); }
}

type Context = Pick<FramePorts, "identity" | "workspaceLinks">;
const unreachable = "This project's code is out of reach. Retry in Pages.";
export function projectPolicy({ identity, workspaceLinks }: Context, active?: WorkspaceKey): WorkspacePolicy {
  function project(host: string, workspaceId: string, pin?: string | null) {
    const member = { host, workspaceId };
    const repo = identity.groupFor(member);
    const owners = identity.tabsFor(member);
    const tab = pin ? owners.find(t => t.key === pin) : owners.find(t => t.key === active) ?? owners[0];
    if (pin && (!tab?.job || repo?.kind !== "code")) throw new Error("This repo no longer belongs to the project. Check its link in Pages.");
    if (repo?.kind === "code" && tab?.job) return { job: tab.job, repo };
  }
  return {
    job(row) {
      const tab = ownerTab(identity, { host: row.environmentId, workspaceId: row.id });
      return tab?.job?.home ?? tab?.job?.copies[0];
    },
    heading(id) {
      const row = sessionStore.metaOf(id) ?? sessionStore.get(id);
      if (!row) return;
      const project = row.projectId && workspaceStore.getSnapshot().projects.find(p =>
        p.id === row.projectId && p.environmentId === row.environmentId);
      const workspaceId = project ? project.workspaceId : row.workspaceId;
      if (!workspaceId) return;
      const ref = { host: row.environmentId, workspaceId };
      const origin = "linkFrom" in row ? row.linkFrom : undefined;
      const pin = pinned(id);
      const tab = (pin && identity.tabsFor(ref).find(t => t.key === pin)) || ownerTab(identity, ref, origin);
      return tab?.job?.home ?? tab?.job?.copies[0];
    },
    needsPress(row) {
      const mark = row.linkFrom;
      return !!mark && ((mark.by === "thread" && "projectSector" in mark && typeof mark.projectSector === "string") ||
        ("projectPress" in mark && mark.projectPress === true));
    },
    place(ctx, projects) {
      const filed = ctx.projectId && projects.find(p => p.id === ctx.projectId);
      const row = filed || workspaceStore.getSnapshot().workspaces.find(w => w.id === ctx.workspaceId && w.path === ctx.cwd);
      if (!row) return;
      const owner = project(row.environmentId, filed ? filed.workspaceId : ctx.workspaceId!);
      if (!owner) return;
      // The project stamp is issued on the job's home. Pick that copy
      // before files, draft settings and the first send get a destination.
      const env = owner.job.home?.environmentId;
      const home = owner.repo.copies.find(w => w.environmentId === env);
      if (!home) return ctx;
      if (!filed) return { ...ctx, workspaceId: home.id, cwd: home.path };
      const copy = projects.find(p => !p.archived && p.environmentId === env && p.workspaceId === home.id &&
        (p.id === filed.id || (filed.linkId && p.linkId === filed.linkId)));
      return copy ? { ...ctx, projectId: copy.id, workspaceId: home.id, cwd: copy.cwd } : ctx;
    },
    origin(draft, host) {
      const pin = pinned(draft.id);
      if (!draft.projectId && !draft.workspaceId && !pin) return;
      const filed = draft.projectId && workspaceStore.getSnapshot().projects.find(p =>
        p.environmentId === host && p.id === draft.projectId && !p.archived);
      const id = filed ? filed.workspaceId : draft.workspaceId;
      if (!id || !identity.groupFor({ host, workspaceId: id })) throw new Error(unreachable);
      const owner = project(host, id, pin);
      if (!owner) {
        // A cold catalog can name the repo before its job's links arrive.
        if (identity.groupFor({ host, workspaceId: id })?.kind === "code" && identity.tabs.some(t =>
          t.job && ["loading", "failed"].includes(workspaceLinks.state(t.job)))) {
          throw new Error("Project links are still loading. Try again in a moment.");
        }
        return;
      }
      const { job } = owner;
      rememberOrigin(draft.id, job.key);
      const home = job.home;
      if (!home || home.environmentId !== host || !["ready", "readonly"].includes(workspaceLinks.state(job))) {
        throw new Error(unreachable);
      }
      const wire = identity.wireHost(host);
      if (wire === "local" || wire === "web") throw new Error(unreachable);
      return { host: wire, workspaceId: home.id };
    },
  };
}

// Pages stays mounted while the directory is closed, including on a
// keyboard New thread. No registration is installed in the classic root.
export function useProjectPolicy(ports: FramePorts) {
  const route = ports.getRoute();
  const key = "workspaceKey" in route ? route.workspaceKey : undefined;
  const id = route.kind === "thread" ? route.thread.sessionId : undefined;
  const { identity, workspaceLinks } = ports;
  const previous = useRef(key);
  const target = route.kind === "thread" ? route.target : undefined;
  useLayoutEffect(() => {
    if (!workspaceLinks) return;
    const prior = previous.current;
    previous.current = key;
    if (id && sessionStore.metaOf(id)) {
      drafts.delete(id);
      try { sessionStorage.removeItem(prefix + id); } catch { /* Storage may be unavailable. */ }
    } else if (id && target && !pinned(id) && identity.groupFor(target)?.kind === "code") {
      const owners = identity.tabsFor(target);
      const job = (owners.find(t => t.key === prior) ?? owners[0])?.job;
      if (job) rememberOrigin(id, job.key);
    }
    return registerWorkspacePolicy(projectPolicy({ identity, workspaceLinks }, key));
  }, [identity, workspaceLinks, key, id, target]);
}
