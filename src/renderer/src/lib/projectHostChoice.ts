import { layoutWords } from "./layoutWords";
import { workspacePolicy } from "./workspacePolicy";
import type { EnsureLinkedArgs } from "@server/shared/projectLinks";
import type { EnsureLinkedResult } from "@server/shared/wireSchemas";
import type { StartOn } from "@server/shared/defaults"
import { DEFAULT_START_ON } from "@server/shared/threadDefaults";
import { headlessOf, startOnHostOf } from "@server/shared/linkHomes";
import { LOCAL_ENVIRONMENT_ID, registry } from "./connection/registry";
import { platformOf } from "./hostPlatform";
import { leastFull, servesTheBox } from "./startBalance";
import { workspaceStore } from "./tcserver/workspaces";
import type { ProjectMeta, WorkspaceMeta } from "./tcserver/types";

/**
 * Which host a new thread starts on inside a linked project (CLAUDE.md "One
 * project across hosts": copies on several hosts share a `linkId`):
 *
 * 1. the host of the thread in the active pane, when that thread is in the
 *    project (but for a thread on the box or a worker while starts are balanced: then 2);
 * 2. else the host "New threads start on" names (the project's own setting,
 *    else Thread defaults', else the box: `startOnOf`), when it has a copy
 *    and its link is open; for a Mac, this window's own Mac when it holds a
 *    copy, else the default Mac (shared/hostOrder.ts), never a PC. Where that names the box and Linux workers hold
 *    copies too, the one of them with the most free room (startBalance.ts);
 * 3. else another connected host with a copy;
 * 4. else the named host's copy, offline as it is.
 *
 * A host without a copy is never the default; the composer's draft host
 * picker (chrome/DraftHostPicker.tsx) and the master board's add sheet make
 * one there with `project.ensureLinked`. A pick there retargets that one
 * draft and is not remembered. A thread's host never changes once sent,
 * except through the header chip's move.
 */

type Copy = Pick<ProjectMeta, "id" | "environmentId" | "linkId" | "archived">;

/** Every live copy of a linked project, one per host. */
export function copiesOf<P extends Copy>(projects: readonly P[], linkId: string | null | undefined): P[] {
  if (!linkId) return [];
  return projects.filter((p) => p.linkId === linkId && !p.archived);
}

/** Pure: the value in force for a project. The copies agree once the
 *  settings follower has run; the one stamped last speaks for them. A
 *  project without its own follows `global` (Thread defaults), absent the box. */
export function startOnOf(
  copies: readonly Pick<ProjectMeta, "startOn" | "settingsUpdatedAt">[],
  global: StartOn | undefined,
): StartOn {
  const newest = [...copies].sort((a, b) => (b.settingsUpdatedAt ?? -1) - (a.settingsUpdatedAt ?? -1))[0];
  return newest?.startOn ?? global ?? DEFAULT_START_ON;
}

/** The global "New threads start on" (Thread defaults on this machine's
 *  host, whose one copy lives on the box); the box until it has loaded. */
export function globalStartOn(): StartOn | undefined {
  return workspaceStore.defaultsAt(registry.primaryEnvironmentId, null)?.defaults.startOn;
}

/** Pure: the copy a new thread starts in (the rules above). */
export function chooseCopy<P extends Copy>(args: {
  copies: readonly P[];
  /** The active pane's thread, when there is one. */
  active?: { environmentId: string; projectId?: string | null } | null;
  startOn: StartOn;
  platformOf: (environmentId: string) => string | undefined;
  connected: (environmentId: string) => boolean;
  /** This window's own host, taken for `mac` when it is a Mac with a copy. */
  own?: string | null;
  /** Whether a host is the home box, where its hello says; a worker is not. */
  homeOf?: (environmentId: string) => boolean | undefined;
  /** Among the box and its workers, the copy with the most room; undefined leaves the rules as they are. */
  balance?: (copies: readonly P[], connected: (environmentId: string) => boolean) => P | undefined;
  /** Whether a computer is one `balance` picks among. */
  balances?: (environmentId: string) => boolean;
}): P | undefined {
  const { copies, active, startOn, platformOf, connected, own, homeOf, balance, balances } = args;
  const activeCopy = active?.projectId
    ? copies.find((c) => c.id === active.projectId && c.environmentId === active.environmentId)
    : undefined;
  const roomy = startOn === "box" && (!activeCopy || balances?.(activeCopy.environmentId)) ? balance?.(copies, connected) : undefined;
  if (roomy) return roomy;
  if (activeCopy) return activeCopy;
  const named = startOnHostOf(copies, platformOf, startOn, { own, ...(homeOf ? { homeOf } : {}) });
  const namedCopy = named ? copies.find((c) => c.environmentId === named) : undefined;
  if (namedCopy && connected(namedCopy.environmentId)) return namedCopy;
  return copies.find((c) => c !== namedCopy && connected(c.environmentId)) ?? namedCopy;
}

const linkOpen = (id: string) => registry.statusOf(id).transport === "open";
export const homeOfHost = (id: string) => headlessOf(registry.statusOf(id).lastHello?.build);

/** The host a new thread of these copies starts on with nothing on screen to decide it. */
export function preferredHost(copies: readonly ProjectMeta[]): string | null {
  if (copies.length === 0) return null;
  const copy = chooseCopy({ copies, startOn: startOnOf(copies, globalStartOn()), platformOf, connected: linkOpen, own: LOCAL_ENVIRONMENT_ID, homeOf: homeOfHost, balance: leastFull, balances: servesTheBox });
  return copy?.environmentId ?? null;
}

/** The context a new thread in `projectId` starts in: the chosen copy's, or
 *  the given one when the project is not linked or no copy fits. */
export function newThreadContext<C extends { projectId: string | null; workspaceId: string | null; cwd: string }>(
  ctx: C,
  projects: readonly ProjectMeta[],
  active: { environmentId: string; projectId?: string | null } | null | undefined,
): C {
  const placed = workspacePolicy()?.place(ctx, projects);
  if (placed) return { ...ctx, ...placed };
  const project = ctx.projectId ? projects.find((p) => p.id === ctx.projectId) : undefined;
  const copies = copiesOf(projects, project?.linkId);
  if (!project?.linkId || copies.length < 2) return ctx;
  const copy = chooseCopy({
    copies,
    active,
    startOn: startOnOf(copies, globalStartOn()),
    platformOf,
    connected: linkOpen,
    own: LOCAL_ENVIRONMENT_ID,
    homeOf: homeOfHost,
    balance: leastFull,
    balances: servesTheBox,
  });
  return copy ? { ...ctx, projectId: copy.id, workspaceId: copy.workspaceId, cwd: copy.cwd } : ctx;
}

/** What `project.ensureLinked` needs from the caller's copy; null when the
 *  copy or its workspace carries no link id yet (the linker has not run). */
export function ensureLinkedArgs(
  project: Pick<ProjectMeta, "linkId" | "name" | "branch" | "mode" | "cwd">,
  workspace: Pick<WorkspaceMeta, "linkId" | "path"> | undefined,
): Omit<EnsureLinkedArgs, "dryRun"> | null {
  if (!project.linkId || !workspace?.linkId) return null;
  return {
    projectLinkId: project.linkId,
    workspaceLinkId: workspace.linkId,
    name: project.name,
    branch: project.branch,
    mode: project.mode,
    callerWorkspacePath: workspace.path,
    callerProjectCwd: project.cwd,
    ...(layoutWords().repoIsProject ? { asRepo: true } : {}),
  };
}

/** The same with leave to clone, for a pick or a send that puts the repo on a computer without it. */
export function fetchArgs(
  project: Parameters<typeof ensureLinkedArgs>[0] | undefined,
  workspace: Pick<WorkspaceMeta, "linkId" | "path" | "githubRepo"> | undefined,
): Omit<EnsureLinkedArgs, "dryRun"> | null {
  const args = project && ensureLinkedArgs(project, workspace);
  return args ? { ...args, clone: true, ...(workspace?.githubRepo ? { workspaceGithubRepo: workspace.githubRepo } : {}) } : null;
}

/** A host's answer for a project it has no copy of: whether one can be made. */
export type CopyProbe = { state: "checking" } | { state: "ready" } | { state: "none"; note: string };

/** Pure: a dry run's answer as the pickers show it. A host with no checkout
 *  (no cwd) cannot take a copy; its note says why. */
export function probeOf(result: EnsureLinkedResult): CopyProbe {
  if (result.project || result.cwd) return { state: "ready" };
  return { state: "none", note: result.note ?? "No checkout of this project" };
}

/** `project.ensureLinked` on one host: a dry run, or find-or-create. The
 *  answer's project carries the host's id. */
export async function ensureLinkedOn(
  environmentId: string,
  args: Omit<EnsureLinkedArgs, "dryRun">,
  dryRun = false,
): Promise<EnsureLinkedResult & { project: ProjectMeta | null }> {
  const result = await registry.linkOf(environmentId).request<EnsureLinkedResult>("project.ensureLinked", {
    ...args,
    ...(dryRun ? { dryRun: true } : {}),
  });
  return { ...result, project: result.project ? { ...result.project, environmentId } : null };
}
