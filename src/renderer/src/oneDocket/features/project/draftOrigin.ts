import { ownerTab, type JobKey, type MemberRef, type WorkspaceIdentity, type WorkspaceTab } from "../../identity";

// Keep an unsent draft attached to the job that opened it, even if a
// second job shares this repo or the tabs move before the first send.
const drafts = new Map<string, JobKey>();
const prefix = "docket.project.origin.";
/** The computer he picked for each unsent draft. A draft's words come back after a relaunch (lib/projectDrafts.ts), so his pick does too. */
const hostsKey = "docket.project.hosts";
/** As many as the drafts that come back: the oldest picks go first. */
const HOSTS_KEPT = 64;
let hosts: Readonly<Record<string, string>> = {};
/** Read again each time: another window may have written since. */
function readHosts(): Readonly<Record<string, string>> {
  try { return JSON.parse(localStorage.getItem(hostsKey) ?? "{}") as Record<string, string>; } catch { return hosts; }
}
function writeHosts(id: string, environmentId?: string) {
  const { [id]: _was, ...rest } = readHosts();
  hosts = Object.fromEntries([...Object.entries(rest), ...(environmentId ? [[id, environmentId]] : [])].slice(-HOSTS_KEPT));
  try { localStorage.setItem(hostsKey, JSON.stringify(hosts)); } catch { /* The in-memory pick still applies. */ }
}

const listeners = new Set<() => void>();
/** A draft's job changed: the tab it stands in is read again. */
export function onOrigin(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
const tell = () => { for (const listener of listeners) listener(); };

export function rememberOrigin(id: string, key: JobKey) {
  if (drafts.has(id)) return;
  drafts.set(id, key);
  try { sessionStorage.setItem(prefix + id, key); } catch { /* The in-memory pin still applies. */ }
  tell();
}
/** He filed the draft elsewhere: in a repo of `key`'s job, or in no repo. */
export function moveOrigin(id: string, key: JobKey | undefined) {
  forgetOrigin(id);
  if (key) rememberOrigin(id, key);
}
/** He pressed New thread in `key`'s repo. The repo's one unsent draft may still be another job's: it is this one's now. */
export function openOrigin(id: string, key: JobKey) {
  const was = pinned(id);
  // After a relaunch no job is known: the draft is `key`'s, and the computer he picked for it stands.
  if (!was) rememberOrigin(id, key);
  else if (was !== key) moveOrigin(id, key);
}
export function pinned(id: string) {
  try { return drafts.get(id) ?? sessionStorage.getItem(prefix + id); } catch { return drafts.get(id); }
}
/** The tab a thread or draft stands in: the one of the job a draft is pinned to, for a repo of two jobs has two. */
export function tabOfDraft(identity: WorkspaceIdentity, at: MemberRef, pin: string | null | undefined | false, origin: Parameters<typeof ownerTab>[2]): WorkspaceTab | undefined {
  return (pin && identity.tabsFor(at).find(t => t.key === pin)) || ownerTab(identity, at, origin);
}
export function forgetOrigin(id: string) {
  drafts.delete(id);
  if (pickedHost(id)) writeHosts(id);
  try { sessionStorage.removeItem(prefix + id); } catch { /* Storage may be unavailable. */ }
  tell();
}

export function pickHost(id: string, environmentId: string) {
  writeHosts(id, environmentId);
}
export function pickedHost(id: string): string | undefined {
  return readHosts()[id];
}
