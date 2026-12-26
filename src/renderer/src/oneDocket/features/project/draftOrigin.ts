import { ownerTab, type JobKey, type MemberRef, type WorkspaceIdentity, type WorkspaceTab } from "../../identity";

// Keep an unsent draft attached to the job that opened it, even if a
// second job shares this repo or the tabs move before the first send.
const drafts = new Map<string, JobKey>();
const prefix = "docket.project.origin.";
/** The computer he picked for an unsent draft, kept beside its job. */
const hosts = new Map<string, string>();
const hostPrefix = "docket.project.host.";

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
  if (pinned(id) !== key) moveOrigin(id, key);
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
  hosts.delete(id);
  try {
    sessionStorage.removeItem(prefix + id);
    sessionStorage.removeItem(hostPrefix + id);
  } catch { /* Storage may be unavailable. */ }
  tell();
}

export function pickHost(id: string, environmentId: string) {
  hosts.set(id, environmentId);
  try { sessionStorage.setItem(hostPrefix + id, environmentId); } catch { /* The in-memory pick still applies. */ }
}
export function pickedHost(id: string) {
  try { return hosts.get(id) ?? sessionStorage.getItem(hostPrefix + id); } catch { return hosts.get(id); }
}
