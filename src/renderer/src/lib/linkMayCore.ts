import type { Capability } from "@shared/capabilities";
import { OWN_ALLOWED, OWN_DENIED } from "@shared/ownCaps";
import { registry } from "./connection/registry";
import { useEnvironmentStatus, useEnvironmentStatuses } from "./connection/status";
import { nameInLine } from "./hostWords";

/**
 * `linkMay` for Docket's first paint: the host's rule (`capabilityRefusal`, shared/capabilities.ts) for the few
 * methods its own controls ask about, with none of the contract the full table imports (every Work schema, 333 kB).
 * The table is the host's, row for row (lib/linkMayCore.test.ts holds it to `METHOD_CAPABILITY` and to every set of
 * caps); a method not in it is a type error, so ask the full `linkMay` (lib/linkMay.ts) from a lazy surface instead.
 */
const NEEDS = {
  "antigravity.signIn.start": "admin",
  "batch.adopt": "operate",
  "batch.clearNeed": "operate",
  "batch.seen": "operate",
  "batch.summarize": "operate",
  "batch.setRules": "operate",
  "batch.stopStep": "operate",
  "build.run": "operate",
  "build.set": "admin",
  "computer.drive": "operate",
  "computer.stop": "operate",
  "devServer.start": "operate",
  "devServer.stop": "operate",
  "fs.createPath": "operate",
  "git.commitStaged": "operate",
  "git.stageFile": "operate",
  "git.stash": "operate",
  "host.drainNow": "admin",
  "hosts.set": "admin",
  "looks.build": "operate",
  "looks.note": "operate",
  "macBridge.thread.set": "approve",
  "plans.set": "admin",
  "playbook.set": "admin",
  "project.archive": "operate",
  "project.create": "operate",
  "project.delete": "operate",
  "project.setAccounts": "admin",
  "project.setPreamble": "admin",
  "project.setStartOn": "admin",
  "projectPlan.tick": "operate",
  "resources.remove": "operate",
  "runPlan.start": "approve",
  "running.stop": "operate",
  "review.override": "approve",
  "review.set": "admin",
  "session.answer": "operate",
  "session.approve": "approve",
  "session.archive": "operate",
  "session.batch": "operate",
  "session.clearNeed": "approve",
  "session.compact": "operate",
  "session.continue": "operate",
  "session.create": "operate",
  "session.delete": "operate",
  "session.interrupt": "operate",
  "session.killBackground": "operate",
  "session.notes.set": "operate",
  "session.pause": "operate",
  "session.pauseAllRunning": "operate",
  "session.permission": "approve",
  "session.rename": "operate",
  "session.resume": "operate",
  "session.retype": "operate",
  "session.send": "operate",
  "session.setGoal": "operate",
  "session.setMaster": "operate",
  "session.setThreadRules": "operate",
  "session.start": "operate",
  "session.stopTask": "operate",
  "session.tune": "operate",
  "turnpass.set": "admin",
  "video.open": "approve",
  "work.addons.list": "admin",
  "work.home.release": "admin",
  "work.lifeos.jwt": "approve",
  "work.lifeos.sectors": "approve",
  "work.lifeos.sectors.apply": "admin",
  "work.links.set": "admin",
  "work.projects.apply": "admin",
  "work.projects.propose": "approve",
  "work.projects.setSteps": "admin",
  "work.winvm.settings": "admin",
  "work.winvm.wake": "operate",
  "work.workspace.set": "admin",
  "workspace.create": "operate",
  "workspace.rename": "operate",
} as const satisfies Record<string, Capability>;

export type CoreMethod = keyof typeof NEEDS;
export const CORE_METHODS = Object.keys(NEEDS) as CoreMethod[];

/**
 * `capabilityRefusal(caps, req) === null` for a table method: a pending key may make none of them; a device key's
 * admin counts for nothing; `admin` covers operate and approve; a new thread at full access (`auto`) needs approve.
 */
export function capsAllow(caps: readonly Capability[], method: CoreMethod, params?: unknown): boolean {
  const auto = method === "session.create" && (params as { permission?: string } | undefined)?.permission === "auto";
  // One of his own computers (shared/ownCaps.ts): its device key's admin rows are the named ones.
  const need = auto ? "approve" : NEEDS[method];
  if (caps.includes("own") && !caps.includes("pending")) {
    if (OWN_DENIED.has(method)) return false;
    return need === "admin" ? OWN_ALLOWED.has(method) : caps.includes(need);
  }
  // DEVICE_REFUSED blocks these reads even with approve. The sector write already needs admin.
  if ((method === "work.lifeos.jwt" || method === "work.lifeos.sectors") && caps.includes("device")) return false;
  return allowsNeed(caps, need);
}

/** `accessCeiling`'s question: may this key start a thread at full access (a new thread's `auto` needs approve)? */
export const capsAllowFullAccess = (caps: readonly Capability[]): boolean =>
  caps.includes("own") && !caps.includes("pending") ? caps.includes("approve") : allowsNeed(caps, "approve");

function allowsNeed(caps: readonly Capability[], need: "operate" | "approve" | "admin"): boolean {
  if (caps.includes("pending")) return false;
  if (need === "admin") return !caps.includes("device") && caps.includes("admin");
  const own = caps.includes("device") ? caps.filter((c) => c !== "admin") : caps;
  return own.includes(need) || own.includes("admin");
}

/** Whether a hello in hand may: the window's own socket holds no key and may do everything, as may a link with no hello yet. */
export function capsMay(hello: { caps: readonly Capability[]; key?: unknown } | null | undefined, method: CoreMethod, params?: unknown): boolean {
  return !hello || !hello.key || capsAllow(hello.caps, method, params);
}

export function linkMay(environmentId: string, method: CoreMethod, params?: unknown): boolean {
  return capsMay(registry.statusOf(environmentId).lastHello, method, params);
}

/** `linkMay` for a control on screen: asked again when the link's hello lands or changes. */
export function useLinkMay(environmentId: string, method: CoreMethod, params?: unknown): boolean {
  return capsMay(useEnvironmentStatus(environmentId).lastHello, method, params);
}

/** `useLinkMay` for a list whose rows sit on several hosts: one subscription, asked per row. */
export function useLinksMay(): (environmentId: string, method: CoreMethod, params?: unknown) => boolean {
  const statuses = useEnvironmentStatuses();
  return (environmentId, method, params) => capsMay(statuses.get(environmentId)?.lastHello, method, params);
}

/** Who can, by the act, where a key may not (docs/DESIGN.md "Loading and empty states"). */
export const managedElsewhere = (host: string): string => `Changed from a computer that manages ${nameInLine(host)}`;
export const signInElsewhere = (host: string): string => `Sign in from a computer that manages ${nameInLine(host)}`;
export const sendElsewhere = (host: string): string => `Send from a computer that manages ${nameInLine(host)}`;
export const approveElsewhere = (host: string): string => `Answer from a computer that manages ${nameInLine(host)}`;
export const answerElsewhere = approveElsewhere;
