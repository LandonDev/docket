import { projectPressRequired } from "@shared/work/sessionScope";
import { awayWords, canRunOn, computer, prepareCheckout } from "./checkout";
import { atRepoRoot } from "./folders";
import { homeProject } from "./home";
import type { ProjectMeta, WorkspaceMeta } from "../../../lib/tcserver/types";
import { useLayoutEffect, useRef } from "react";
import { LOCAL_ENVIRONMENT_ID, registry } from "../../../lib/connection";
import { platformOf } from "../../../lib/hostPlatform";
import { chooseCopy, globalStartOn, startOnOf, homeOfHost } from "../../../lib/projectHostChoice";
import { leastFull, servesTheBox } from "../../../lib/startBalance";
import { sessionStore } from "../../../lib/tcserver/store";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { registerWorkspacePolicy, type DraftSeat, type WorkspacePolicy } from "../../../lib/workspacePolicy";
import type { FramePorts } from "../../ports";
import { codeForLink, ownerTab, type CodeGroup, type JobGroup, type WorkspaceIdentity, type WorkspaceKey, type WorkspaceTab } from "../../identity";
import { subscribe as subscribeProjects } from "../projects/store";
import { forgetOrigin, openOrigin, pickedHost, pickHost, pinned, rememberOrigin, tabOfDraft } from "./draftOrigin";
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
const unreachable = "This repo is out of reach. Open it from its workspace and try again.";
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
    if (pin && (!tab?.job || repo?.kind !== "code")) throw new Error("This repo no longer belongs to the workspace it was opened from. Add it back there, or file this thread somewhere else.");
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
    return tabOfDraft(identity, ref, pin, origin);
  }
  /** The workspace a draft names on its own computer: its project's, else its own. */
  function placeOf(draft: DraftAt): string | null | undefined {
    const filed = draft.projectId && workspaceStore.getSnapshot().projects.find(p =>
      p.id === draft.projectId && p.environmentId === draft.environmentId && !p.archived);
    return filed ? filed.workspaceId : draft.workspaceId;
  }
  /** Why a job's repo cannot be started from now, in words that name what is away. */
  function away(job: JobGroup): Error {
    const state = workspaceLinks.state(job);
    if (state === "loading") return new Error("Project links are still loading. Try again in a moment.");
    if (job.home && state === "offline") return new Error(awayWords(job.home.environmentId));
    return new Error(job.home ? `Docket couldn’t read the repos of ${job.label}. Try again in a moment.`
      : `The computer that keeps ${job.label} is out of reach. Bring it online, then send again.`);
  }
  /** Whether the job's home can tell that its copy is the repo it links. A link made on another computer's copy before
   *  the repo had one at home names that copy alone, and the home refuses its own. */
  function homeKnows({ job, repo }: { job: JobGroup; repo: CodeGroup }): boolean {
    const host = job.home && identity.wireHost(job.home.environmentId);
    const rows = workspaceLinks.links.filter(l => l.workHost === host && l.workWorkspaceId === job.home?.id && codeForLink(identity, l)?.key === repo.key);
    return !rows.length || rows.some(l => l.codeHost === host || !!l.codeLinkId);
  }
  /**
   * Where a job's repo draft runs (docs/agents/one-docket.md "Which computer a repo's thread runs on"): the computer he
   * picked, else the job's home where the repo is there or can be fetched, else the computer that has it. A job with
   * no LifeOS sector is known to its home alone, so its threads run nowhere else.
   */
  function seatOf(draft: DraftAt, owner: { job: JobGroup; repo: CodeGroup }): DraftSeat {
    const { job, repo } = owner;
    const here = draft.environmentId;
    const home = job.home;
    if (!home) return { on: here };
    if (!home.sector) return { on: home.environmentId, only: `Only ${computer(home.environmentId)} runs ${job.label}` };
    if (home.environmentId === here || pickedHost(draft.id) === here) return { on: here };
    const { projects } = workspaceStore.getSnapshot();
    return { on: homeKnows(owner) && canRunOn(home.environmentId, { ...draft, workspaceId: placeOf(draft) }, repo, projects) ? home.environmentId : here };
  }
  /** The job and repo an unsent draft belongs to, or neither once its link is gone: the send says so. */
  function ownerOf(draft: DraftAt) {
    const id = placeOf(draft);
    try { return id ? project(draft.environmentId, id, pinned(draft.id)) : undefined; } catch { return undefined; }
  }
  function checkout(draft: Session) {
    const host = draft.environmentId;
    const id = placeOf(draft);
    if (!id || sessionStore.isProvisional(draft.id)) return;
    const owner = project(host, id, pinned(draft.id));
    if (!owner) return;
    const { job, repo } = owner;
    if (job.home?.environmentId === host) {
      if (homeKnows(owner)) return;
      const other = repo.copies.find(w => w.environmentId !== host);
      throw new Error(`${computer(host)} can’t tell that its copy is the repo ${job.label} uses. ${other ? `Pick ${computer(other.environmentId)} for this thread, or remove` : "Remove"} the repo from ${job.label} and add it again.`);
    }
    if (!job.home || !["ready", "readonly"].includes(workspaceLinks.state(job))) throw away(job);
    rememberOrigin(draft.id, job.key);
    const { on, only } = seatOf(draft, owner);
    if (on === host) return;
    if (only && !canRunOn(on, { ...draft, workspaceId: id }, repo, workspaceStore.getSnapshot().projects))
      throw new Error(`${only}, and this repo isn’t there. Copy it to ${computer(on)} and add it to ${job.label} with Add repo…, then start the thread again.`);
    return prepareCheckout({ ...draft, workspaceId: id }, repo, on, only ? undefined : computer(host));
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
      const env = owner?.job.home?.environmentId;
      const home = owner?.repo.copies.find(w => w.environmentId === env);
      if (!owner || (!home && !filed)) {
        // No job holds the repo, or its job's home has no copy: the computer is the one a linked project's new
        // thread always takes. With no copy in reach the draft stays filed, and the send names the computer that is away.
        const copy = chooseCopy({
          copies: homes, active: stood, startOn: startOnOf(homes, globalStartOn()), platformOf,
          connected: id => registry.statusOf(id).transport === "open", own: LOCAL_ENVIRONMENT_ID, homeOf: homeOfHost, balance: leastFull, balances: servesTheBox,
        }) ?? homes[0];
        return copy ? { ...ctx, projectId: copy.id, workspaceId: copy.workspaceId, cwd: copy.cwd } : owner ? ctx : under && ctx;
      }
      // The project stamp is issued on the job's home. Pick that copy
      // before files, draft settings and the first send get a destination.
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
    opened(id, at) {
      const owner = at.workspaceId ? project(at.environmentId, at.workspaceId) : undefined;
      if (owner) openOrigin(id, owner.job.key);
    },
    picked: pickHost,
    seat(draft) {
      const owner = ownerOf(draft);
      return owner && seatOf(draft, owner);
    },
    runsOn(draft) {
      const host = draft.environmentId;
      const id = placeOf(draft);
      if (!id) return;
      const owner = ownerOf(draft);
      const on = owner ? seatOf(draft, owner).on : host;
      // With no copy there yet the repo is fetched at the send, so the lists he reads come from the copy the draft is on.
      const there = on !== host ? owner?.repo.copies.find(w => w.environmentId === on) : undefined;
      return there ? { environmentId: there.environmentId, workspaceId: there.id } : { environmentId: host, workspaceId: id };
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
      if (!home || !["ready", "readonly"].includes(workspaceLinks.state(job))) throw away(job);
      // Away from the job's home only where the draft's own rule seats it: the computer asks that home for the link itself.
      if (home.environmentId !== host && seatOf({ ...draft, environmentId: host }, owner).on !== host) throw new Error(unreachable);
      const wire = identity.wireHost(home.environmentId);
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
