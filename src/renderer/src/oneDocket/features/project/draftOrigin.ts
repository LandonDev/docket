import type { JobKey } from "../../identity";

// Keep an unsent draft attached to the job that opened it, even if a
// second job shares this repo or the tabs move before the first send.
const drafts = new Map<string, JobKey>();
const prefix = "docket.project.origin.";
export function rememberOrigin(id: string, key: JobKey) {
  if (drafts.has(id)) return;
  drafts.set(id, key);
  try { sessionStorage.setItem(prefix + id, key); } catch { /* The in-memory pin still applies. */ }
}
/** He filed the draft elsewhere: in a repo of `key`'s job, or in no repo. */
export function moveOrigin(id: string, key: JobKey | undefined) {
  forgetOrigin(id);
  if (key) rememberOrigin(id, key);
}
export function pinned(id: string) {
  try { return drafts.get(id) ?? sessionStorage.getItem(prefix + id); } catch { return drafts.get(id); }
}
export function forgetOrigin(id: string) {
  drafts.delete(id);
  try { sessionStorage.removeItem(prefix + id); } catch { /* Storage may be unavailable. */ }
}
