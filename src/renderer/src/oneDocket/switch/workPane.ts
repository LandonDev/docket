import { choose, stillChosen, workViewNow, type WorkEntry } from "../../lib/workSwitch";
import { sameFolder } from "../../lib/projectContext";
import { landingOf, seenNow } from "../../lib/projectLanding";
import { registry } from "../../lib/connection";
import { sameProjectPath } from "../../lib/recents";
import type { WorkspaceOwner } from "../../lib/inFlight";
import { focusedFileTab, type WorkspaceTab } from "../../lib/layout";
import type { WorkspaceMeta } from "../../lib/tcserver/types";
import { WORK_CHATS, workspaceByPath, workspaceIdOf, workspaceStore, type WorkspaceCatalog } from "../../lib/tcserver/workspaces";
import { draftKeyOf, projectDrafts, type DraftPlace } from "../../lib/projectDrafts";
import { sessionStore, type SessionShell } from "../../lib/tcserver/store";

type Owner = { environmentId: string; cwd: string; projectId?: string | null; workspaceId?: string | null; scope?: string };

/** An ID on another computer, even under a linked folder, is a different destination. */
export function ownsPane(w: WorkspaceMeta, pane: Owner, catalog: WorkspaceCatalog, namedThread = false) {
  if (pane.environmentId !== w.environmentId) return false;
  if (pane.projectId) {
    const project = catalog.projects.find(p => p.id === pane.projectId && p.environmentId === w.environmentId);
    // An archived project drops out of automatic landing. A live thread
    // named by the user still belongs to it.
    return !!project && (namedThread || !project.archived) && project.workspaceId === w.id;
  }
  return workspaceIdOf(pane, catalog.projects, catalog.workspaces) === w.id;
}

/** Resolve the same workspace that the native tab will follow. Undefined
 * is a global chat, null means the native reader cannot select this copy. */
export function threadWorkspace(session: Owner, catalog: WorkspaceCatalog) {
  const id = workspaceIdOf(session, catalog.projects, catalog.workspaces);
  if (!id || id === WORK_CHATS) return session.projectId || session.workspaceId ? null : undefined;
  const w = catalog.workspaces.find(row => row.id === id && row.environmentId === session.environmentId);
  if (!w || !ownsPane(w, session, catalog, true) || !currentCopy(w, catalog)) return null;
  return w;
}

/** The native column shows projects from all linked copies. A card can
 * open an existing thread there even when no local draft is possible. */
export function cardLanding(projectId: string, selected: WorkspaceMeta, shown?: string) {
  const catalog = workspaceStore.getSnapshot();
  const inGroup = catalog.workspaces.filter(w => w === selected || (selected.linkId && w.linkId === selected.linkId));
  const rows = sessionStore.metas().filter(s => inGroup.some(w => ownsPane(w, s, catalog, true)));
  const thread = landingOf({ projectId }, rows, catalog, seenNow(), shown);
  const owner = thread && threadWorkspace(thread, catalog);
  return thread && owner ? { id: thread.id, owner } : null;
}

/** Recover the pane's owner before consulting any other computer's copy
 * of its path. This is the same on relaunch and on re-enabling the frame. */
export function paneOwner(cwd: string, active: Owner | undefined, tab: WorkspaceTab | undefined,
  catalog: WorkspaceCatalog, saved?: WorkspaceOwner): WorkspaceOwner | undefined {
  const file = tab && focusedFileTab(tab);
  if (!active && file?.visit?.id && file.visit.environmentId) return { id: file.visit.id, environmentId: file.visit.environmentId };
  const environmentId = active?.environmentId ?? file?.environmentId;
  if (!environmentId) return saved;
  const project = active?.projectId && catalog.projects.find(p => p.id === active.projectId && p.environmentId === environmentId);
  const local = catalog.workspaces.filter(w => w.environmentId === environmentId && sameProjectPath(w.path, cwd));
  const id = (project && project.workspaceId) || active?.workspaceId ||
    (saved?.environmentId === environmentId && saved.id) || (local.length === 1 && local[0]?.id);
  return { environmentId, ...(id && { id }) };
}

/** A legacy Work page may still have a different workspace's tab
 * underneath. Recover the visit and visibility together, before read marks. */
export function restoredVisit(cwd: string, active: Owner | undefined, tab: WorkspaceTab | undefined,
  catalog: WorkspaceCatalog, saved?: WorkspaceOwner, viewId?: string) {
  const pane = paneOwner(cwd, active, tab, catalog, saved);
  const row = workspaceByPath(catalog.workspaces, cwd);
  const known = pane?.id && catalog.workspaces.find(w => w.id === pane.id && w.environmentId === pane.environmentId);
  const path = (known && known.path) || active?.cwd || (tab && focusedFileTab(tab)?.cwd);
  const view = viewId && catalog.workspaces.find(w => w.id === viewId && sameProjectPath(w.path, cwd));
  const foreign = path && !sameFolder(path, cwd, catalog) && (known || !active?.projectId);
  const chosen = view || (foreign && row?.kind === "work" ? row : null);
  if (!chosen) return { owner: pane, park: false };
  const owner = { id: chosen.id, environmentId: chosen.environmentId };
  const park = !!tab && (active ? !ownsPane(chosen, active, catalog, true) : !localEditor(tab, chosen, catalog));
  return { owner, park };
}

/** A Work page can enter a job with no tabs. The previous tab stays mounted,
 * but its composer and its read marks belong to a different workspace. */
export function foreignWorkPane(cwd: string, active: SessionShell | undefined, catalog: WorkspaceCatalog, pin?: WorkspaceOwner) {
  if (!active) return false;
  const workspace = workspaceByPath(catalog.workspaces, cwd);
  if (workspace?.kind !== "work") return false;
  if (pin && (pin.environmentId !== workspace.environmentId || (pin.id && pin.id !== workspace.id))) {
    // A replacement row cannot cover a tab that belongs to the saved visit.
    return active.environmentId !== pin.environmentId || !!(pin.id && active.workspaceId && active.workspaceId !== pin.id);
  }
  return workspace.environmentId !== active.environmentId || workspaceIdOf(active, catalog.projects, catalog.workspaces) !== workspace.id;
}

/** Files follow their opening visit. Older tabs can still name a
 * project checkout rather than the workspace root. */
export function editorVisit(tab: WorkspaceTab, catalog: WorkspaceCatalog) {
  const file = focusedFileTab(tab);
  if (!file) return;
  if (file.visit) return file.visit;
  if (file.cwd === "~" || file.cwd === WORK_CHATS) return { path: file.cwd };
  const matches = catalog.workspaces.filter(w => localEditor(tab, w, catalog));
  const w = matches.length === 1 ? matches[0] : undefined;
  if (w) return { path: w.path, id: w.id, environmentId: w.environmentId };
  return file.environmentId ? null : undefined;
}

/** A file-only editor has no session ID to establish its workspace. */
export function localEditor(tab: WorkspaceTab, workspace: WorkspaceMeta, catalog: WorkspaceCatalog) {
  const file = focusedFileTab(tab);
  if (!file) return false;
  if (file.visit) return file.visit.id === workspace.id && file.visit.environmentId === workspace.environmentId &&
    sameProjectPath(file.visit.path, workspace.path);
  if (!sameProjectPath(file.cwd, workspace.path) && !catalog.projects.some(p =>
    p.workspaceId === workspace.id && p.environmentId === file.environmentId && file.environmentId === workspace.environmentId &&
    !p.archived && sameProjectPath(p.cwd, file.cwd))) return false;
  if (file.environmentId) return file.environmentId === workspace.environmentId;
  return !catalog.workspaces.some(w => w.environmentId !== workspace.environmentId && sameProjectPath(w.path, workspace.path));
}

/** A page link names its job before the rail resolves a folder. Keep
 * that identity all the way to the frame, even when two paths coincide. */
export function entryWorkspace(catalog: WorkspaceCatalog, path: string, owner?: WorkEntry) {
  if (!owner) return workspaceByPath(catalog.workspaces, path);
  const matches = catalog.workspaces.filter(w => w.id === owner.workspaceId && w.kind === "work" &&
    (owner.environmentId === undefined || owner.environmentId === w.environmentId) &&
    (owner.sector === undefined || owner.sector === (w.sector ?? null)) && sameProjectPath(w.path, path));
  return matches.length === 1 ? matches[0] : undefined;
}

/** Path-based native controls can address only the copy that owns that path. */
export function currentCopy(selected: WorkspaceMeta, catalog: WorkspaceCatalog) {
  // Work pages and filed threads also look up the workspace by ID alone.
  if (catalog.workspaces.some(w => w.id === selected.id && w.environmentId !== selected.environmentId)) return;
  const w = workspaceByPath(catalog.workspaces, selected.path);
  return catalog.loaded && w && w.id === selected.id && w.environmentId === selected.environmentId &&
    w.kind === selected.kind && w.linkId === selected.linkId && w.sector === selected.sector ? w : undefined;
}

/** An explicit null means loose chat. Only a plain folder visit can infer a project. */
export function draftDestination(w: WorkspaceMeta, catalog: WorkspaceCatalog, projectId?: string | null) {
  const matches = catalog.projects.filter(p => !p.archived && p.environmentId === w.environmentId && p.workspaceId === w.id &&
    (projectId === undefined ? sameProjectPath(p.cwd, w.path) : p.id === projectId));
  if (matches.length > 1 || (projectId && !matches.length)) return null;
  const project = matches[0];
  return { environmentId: w.environmentId, workspaceId: w.id, projectId: project?.id ?? null, cwd: project?.cwd ?? w.path };
}

/** The workspace may have changed while its page or thread was visible.
 * Do not ask the legacy ID-only reader where a new draft belongs. */
export function workspaceDraft(selected: WorkspaceMeta, projectId?: string | null, catalog = workspaceStore.getSnapshot()) {
  const w = currentCopy(selected, catalog);
  if (!w) return null;
  const place = projectId === undefined ? draftDestination(w, catalog) : linkedDestination(w, catalog, projectId);
  return place && canOpenDraft(place, catalog) ? place : null;
}

export function linkedDestination(w: WorkspaceMeta, catalog: WorkspaceCatalog, projectId: string | null) {
  let place = draftDestination(w, catalog, projectId);
  if (!place && projectId && w.linkId) {
    // The native folder remembers one project across linked computers.
    // Resolve that selection only through an unambiguous linked project.
    const sources = catalog.projects.filter(p => p.id === projectId && !p.archived &&
      catalog.workspaces.some(other => other.id === p.workspaceId && other.environmentId === p.environmentId && other.linkId === w.linkId));
    const source = sources.length === 1 ? sources[0] : undefined;
    if (!source) return null;
    const twins = catalog.projects.filter(p => !p.archived && p.workspaceId === w.id && p.environmentId === w.environmentId &&
      source.linkId && p.linkId === source.linkId);
    if (twins.length !== 1) return null;
    place = draftDestination(w, catalog, twins[0]!.id);
  }
  return place;
}

/** A shared project key can point at a different computer's unsent draft. */
export function canOpenDraft(place: DraftPlace, catalog: WorkspaceCatalog, key = draftKeyOf(place, catalog)) {
  const draft = projectDrafts.get(key);
  if (!draft || sessionStore.metaOf(draft.id)) return true;
  const live = sessionStore.get(draft.id);
  return [draft, live].every(s => !s || (s.environmentId === place.environmentId &&
    s.workspaceId === place.workspaceId && (s.projectId ?? null) === place.projectId));
}

/** Bind an async open to its original session owner. A refreshed catalog
 * may replace objects without changing the destination. */
export function threadOwner(id: string, workspace?: WorkspaceMeta) {
  const read = () => sessionStore.metaOf(id) ?? sessionStore.get(id);
  const first = read();
  const selected = workspace ?? (first && threadWorkspace(first, workspaceStore.getSnapshot()));
  const env = first?.environmentId;
  const projectId = first?.projectId ?? null;
  const computer = env && registry.statusOf(env).lastHello?.environmentId;
  return () => {
    const session = read();
    if (!env || !session || session.environmentId !== env || (session.projectId ?? null) !== projectId || session.archived) return false;
    const status = registry.statusOf(env);
    if (status.transport !== "open" || (computer && status.lastHello?.environmentId !== computer)) return false;
    const catalog = workspaceStore.getSnapshot();
    const actual = threadWorkspace(session, catalog);
    const live = sessionStore.get(id);
    if (live && (live.environmentId !== env || (live.projectId ?? null) !== projectId || threadWorkspace(live, catalog) !== actual)) return false;
    if (!selected) return selected === undefined && actual === undefined;
    return !!actual && currentCopy(selected, catalog) === actual;
  };
}

/** Work links have a thread ID, but no route. Resolve the owner before the
 * history opener takes the pane, then use its usual commit-time check. */
export async function openWorkLink(
  id: string,
  open: (id: string, seq: undefined, options: { frameChoice: number; owner?: WorkspaceMeta }) => Promise<void>,
  failed: () => void,
) {
  const frameChoice = choose();
  const before = workViewNow();
  const current = () => stillChosen(frameChoice, before, before?.workspaceId ?? "");
  const session = sessionStore.metaOf(id) ?? sessionStore.get(id) ?? await sessionStore.ensureMeta(id).catch(() => null);
  if (!current()) return;
  const owner = session && threadWorkspace(session, workspaceStore.getSnapshot());
  if (!session || owner === null || !threadOwner(id, owner)()) return failed();
  await open(id, undefined, { frameChoice, ...(owner && { owner }) }).catch(() => {
    if (current()) failed();
  });
}
