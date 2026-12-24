import { projectPressRequired } from "@shared/work/sessionScope";
import { prepareCheckout } from "./checkout";
import { atRepoRoot } from "./folders";
import { homeProject } from "./home";
import type { ProjectMeta, WorkspaceMeta } from "../../../lib/tcserver/types";
import { useLayoutEffect, useRef } from "react";
import { LOCAL_ENVIRONMENT_ID, registry } from "../../../lib/connection";
import { platformOf } from "../../../lib/hostPlatform";
import { chooseCopy, globalStartOn, startOnOf } from "../../../lib/projectHostChoice";
import { sessionStore } from "../../../lib/tcserver/store";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { registerWorkspacePolicy, type WorkspacePolicy } from "../../../lib/workspacePolicy";
import type { FramePorts } from "../../ports";
import { ownerTab, type WorkspaceIdentity, type WorkspaceKey, type WorkspaceTab } from "../../identity";
import { subscribe as subscribeProjects } from "../projects/store";
import { forgetOrigin, pinned, rememberOrigin } from "./draftOrigin";
import { projectOf } from "./door";
import { readOneKind, subscribeOneKind } from "./oneKind";
import { makeWorktree, worktreePicks } from "./worktree";
import type { Session } from "../../../lib/session";

type Context = Pick<FramePorts, "identity" | "workspaceLinks"> & Partial<Pick<FramePorts, "activity">>;
/** Where a draft's thread will run: the repo copy whose branches and worktrees its control reads (worktree.ts). */
export type RunsOn = { environmentId: string; workspaceId: string };
type DraftAt = Pick<Session, "id" | "environmentId" | "projectId" | "workspaceId">;
export type ProjectPolicy = WorkspacePolicy & {
  runsOn(draft: DraftAt): RunsOn | undefined;
  identity: WorkspaceIdentity;
  /** The workspace a thread or draft is of, the one that opened it where a repo is in two. */
  tabOf(id: string): WorkspaceTab | undefined;
};
let current: ProjectPolicy | undefined;
/** The same, of the policy in force; undefined while no One Docket page is mounted. */
export const runsOn = (draft: DraftAt): RunsOn | undefined => current?.runsOn(draft);
/** The policy in force, for the place control (PlaceControl.tsx), which a new one draws again. */
export const placesPolicy = (): ProjectPolicy | undefined => current;
const unreachable = "This project's code is out of reach. Retry in Pages.";
/** `standing` is the thread on screen: a new thread in its repo is filed in its project (home.ts). */
export function projectPolicy({ identity, workspaceLinks, activity }: Context, active?: WorkspaceKey, standing?: string): ProjectPolicy {
  function project(host: string, workspaceId: string, pin?: string | null) {
    let member = { host, workspaceId };
    // A refresh can finish before React publishes the newly cloned copy.
    if (!identity.groupFor(member)) {
      const copied = workspaceStore.getSnapshot().workspaces.find(w => w.environmentId === host && w.id === workspaceId);
      const group = copied?.linkId && identity.groups.get(`code:${copied.linkId}`);
      if (group && group.kind === "code") member = { host: group.leader.environmentId, workspaceId: group.leader.id };
    }
    const repo = identity.groupFor(member);
    const owners = identity.tabsFor(member);
    const tab = pin ? owners.find(t => t.key === pin) : owners.find(t => t.key === active) ?? owners[0];
    if (pin && (!tab?.job || repo?.kind !== "code")) throw new Error("This repo no longer belongs to the project. Check its link in Pages.");
    if (repo?.kind === "code" && tab?.job) return { job: tab.job, repo };
  }
  function tabOf(id: string) {
    const row = sessionStore.metaOf(id) ?? sessionStore.get(id);
    if (!row) return;
    const project = row.projectId && workspaceStore.getSnapshot().projects.find(p =>
      p.id === row.projectId && p.environmentId === row.environmentId);
    const workspaceId = project ? project.workspaceId : row.workspaceId;
    if (!workspaceId) return;
    const ref = { host: row.environmentId, workspaceId };
    const origin = "linkFrom" in row ? row.linkFrom : undefined;
    const pin = !origin && pinned(id);
    return (pin && identity.tabsFor(ref).find(t => t.key === pin)) || ownerTab(identity, ref, origin);
  }
  function checkout(draft: Session) {
    const host = draft.environmentId;
    const filed = draft.projectId && workspaceStore.getSnapshot().projects.find(p =>
      p.id === draft.projectId && p.environmentId === host && !p.archived);
    const id = filed ? filed.workspaceId : draft.workspaceId;
    if (!id || sessionStore.isProvisional(draft.id)) return;
    const owner = project(host, id, pinned(draft.id));
    if (!owner || owner.job.home?.environmentId === host) return;
    const home = owner.job.home;
    if (!home || !["ready", "readonly"].includes(workspaceLinks.state(owner.job))) throw new Error(unreachable);
    rememberOrigin(draft.id, owner.job.key);
    return prepareCheckout({ ...draft, workspaceId: id }, owner.repo, home.environmentId);
  }
  /** The repo of a row that is not at its root: a worktree or a folder the host keeps a row for. */
  function rowUnderRepo(row: ProjectMeta): WorkspaceMeta | undefined {
    if (identity.groupFor({ host: row.environmentId, workspaceId: row.workspaceId })?.kind !== "code") return;
    const repo = workspaceStore.getSnapshot().workspaces.find(w => w.id === row.workspaceId && w.environmentId === row.environmentId);
    return repo && !atRepoRoot(row, repo) ? repo : undefined;
  }
  return {
    identity,
    tabOf,
    job(row) {
      const tab = ownerTab(identity, { host: row.environmentId, workspaceId: row.id });
      return tab?.job?.home ?? tab?.job?.copies[0];
    },
    subscribeSteps: activity?.subscribe,
    step(id) {
      const meta = sessionStore.metaOf(id);
      if (!meta) return;
      const host = identity.wireHost(meta.environmentId);
      const row = activity?.getSnapshot().rows.find(r => r.ref.host === host && r.ref.sessionId === id);
      return [row?.latestStep, row?.currentTask, meta.busyWith?.line, meta.tasks?.current, meta.statusDetail, meta.activity]
        .find((line): line is string => !!line && line !== meta.title);
    },
    heading(id) {
      const tab = tabOf(id);
      return tab?.job?.home ?? tab?.job?.copies[0];
    },
    // A flipped workspace's thread names its project, none outside every project (docs/agents/one-docket.md, "A8 hand-off").
    projectName(id) {
      const job = tabOf(id)?.job;
      const row = sessionStore.metaOf(id) ?? sessionStore.get(id);
      return job && row && readOneKind(job.key) ? projectOf(identity, job, row)?.name : undefined;
    },
    subscribePlace(listener) {
      const off = [subscribeProjects(listener), subscribeOneKind(listener)];
      return () => off.forEach(stop => stop());
    },
    needsPress: projectPressRequired,
    // One set of thread types in every workspace: a job's own thread starts as any of them, repo or none,
    // and so does a Work Chat, which stands outside every workspace and stays there.
    everyType(row) {
      const filed = row.projectId && workspaceStore.getSnapshot().projects.find(p => p.id === row.projectId && p.environmentId === row.environmentId);
      const id = filed ? filed.workspaceId : row.workspaceId;
      if (!id) return row.scope === "work" && !row.projectId;
      return identity.groupFor({ host: row.environmentId, workspaceId: id })?.kind === "job";
    },
    place(ctx, projects) {
      const held = ctx.projectId && projects.find(p => p.id === ctx.projectId);
      // A new thread is the repo's: one asked for from a worktree's or a folder's row starts at the repo's root.
      const under = held ? rowUnderRepo(held) : undefined;
      if (under) ctx = { ...ctx, projectId: null, workspaceId: under.id, cwd: under.path };
      const filed = under ? undefined : held;
      const row = filed || workspaceStore.getSnapshot().workspaces.find(w => w.id === ctx.workspaceId && w.path === ctx.cwd);
      if (!row) return;
      const member = { host: row.environmentId, workspaceId: filed ? filed.workspaceId : ctx.workspaceId! };
      const owner = project(member.host, member.workspaceId);
      // A repo's draft never asks which project: it is filed in the repo's home project, one answer on
      // every computer. A job's own draft and a Work Chat name no repo and get none.
      const repo = filed ? undefined : owner?.repo ?? identity.groupFor(member);
      const stood = standing ? sessionStore.metaOf(standing) ?? sessionStore.get(standing) : undefined;
      const homes = repo?.kind === "code"
        ? homeProject({ repo: repo.copies, projects, threads: sessionStore.metas(), standing: stood }) : [];
      if (!owner) {
        // No job holds the repo: the computer is the one a linked project's new thread always takes.
        // With no copy in reach the draft stays filed, and the send names the computer that is away.
        const copy = chooseCopy({
          copies: homes, active: stood, startOn: startOnOf(homes, globalStartOn()), platformOf,
          connected: id => registry.statusOf(id).transport === "open", own: LOCAL_ENVIRONMENT_ID,
        }) ?? homes[0];
        return copy ? { ...ctx, projectId: copy.id, workspaceId: copy.workspaceId, cwd: copy.cwd } : under && ctx;
      }
      // The project stamp is issued on the job's home. Pick that copy
      // before files, draft settings and the first send get a destination.
      const env = owner.job.home?.environmentId;
      const home = owner.repo.copies.find(w => w.environmentId === env);
      if (!home) return ctx;
      const link = filed ? [filed] : homes;
      const copy = projects.find(p => !p.archived && p.environmentId === env && p.workspaceId === home.id &&
        link.some(f => (f.id === p.id && f.environmentId === env) || (f.linkId && p.linkId === f.linkId)));
      if (copy) return { ...ctx, projectId: copy.id, workspaceId: home.id, cwd: copy.cwd };
      if (filed) return ctx;
      // The home project has no copy on the job's home: the home computer's own root project, by the same rule.
      const own = homeProject({ repo: [home], projects, threads: sessionStore.metas(), standing: stood })[0];
      return own ? { ...ctx, projectId: own.id, workspaceId: home.id, cwd: own.cwd } : { ...ctx, workspaceId: home.id, cwd: home.path };
    },
    prepare(draft) {
      const moved = checkout(draft);
      // His pick of a new worktree is made once the checkout is chosen, on that computer (worktree.ts). A master
      // stays in the repo's folder: its batch lands on the folder's branch (the control refiles a master's draft
      // that stood in a worktree, WorktreeControl.tsx).
      const pick = sessionStore.isProvisional(draft.id) || draft.draftMaster ? undefined : worktreePicks.get(draft.id);
      if (!pick) return moved;
      return (async () => makeWorktree(moved ? await moved : draft, pick))();
    },
    runsOn(draft) {
      const host = draft.environmentId;
      const filed = draft.projectId && workspaceStore.getSnapshot().projects.find(p =>
        p.id === draft.projectId && p.environmentId === host && !p.archived);
      const id = filed ? filed.workspaceId : draft.workspaceId;
      if (!id) return;
      let owner: ReturnType<typeof project>;
      try { owner = project(host, id, pinned(draft.id)); } catch { owner = undefined; }
      const env = owner?.job.home?.environmentId;
      // A job's repo thread runs on the job's home computer. With no copy there yet the repo is fetched at the
      // send, so the lists he reads come from the copy the draft is on.
      const home = env && env !== host ? owner?.repo.copies.find(w => w.environmentId === env) : undefined;
      return home ? { environmentId: home.environmentId, workspaceId: home.id } : { environmentId: host, workspaceId: id };
    },
    origin(draft, host) {
      const pin = pinned(draft.id);
      if (!draft.projectId && !draft.workspaceId && !pin) return;
      const filed = draft.projectId && workspaceStore.getSnapshot().projects.find(p =>
        p.environmentId === host && p.id === draft.projectId && !p.archived);
      const id = filed ? filed.workspaceId : draft.workspaceId;
      if (!id) throw new Error(unreachable);
      const owner = project(host, id, pin);
      if (!owner) {
        // A cold catalog can name the repo before its job's links arrive.
        const repo = identity.groupFor({ host, workspaceId: id });
        if (!repo) throw new Error(unreachable);
        if (repo.kind === "code" && identity.tabs.some(({ job }) => job?.home &&
          (repo.leader.linkId || repo.copies.some(w => w.environmentId === job.home?.environmentId)) &&
          workspaceLinks.state(job) === "loading")) {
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
  const { identity, workspaceLinks, activity } = ports;
  const previous = useRef(key);
  const target = route.kind === "thread" ? route.target : undefined;
  useLayoutEffect(() => {
    if (!workspaceLinks) return;
    const prior = previous.current;
    previous.current = key;
    if (id && sessionStore.metaOf(id)) {
      forgetOrigin(id);
    } else if (id && target && !pinned(id) && identity.groupFor(target)?.kind === "code") {
      const owners = identity.tabsFor(target);
      const job = (owners.find(t => t.key === prior) ?? owners[0])?.job;
      if (job) rememberOrigin(id, job.key);
    }
    const policy = projectPolicy({ identity, workspaceLinks, activity }, key, id);
    current = policy;
    const off = registerWorkspacePolicy(policy);
    return () => {
      if (current === policy) current = undefined;
      off();
    };
  }, [identity, workspaceLinks, activity, key, id, target]);
}
