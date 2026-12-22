import { loadToast } from "../../components/ui/toaster";
import { attachmentsFromFiles, attachmentsFromPaths } from "../../lib/attachments";
import { giveComposerFiles } from "../../lib/composerDrafts";
import { pickFiles } from "../../lib/fs";
import type { FilePlace } from "../../lib/openFilePlace";
import { registry } from "../../lib/connection";
import { hostName } from "../../lib/threadResources";
import { workErrorWords } from "../../lib/workErrorWords";
import { ensureCreated } from "../../lib/tcserver/commands";
import { sessionStore } from "../../lib/tcserver/store";
import { workspaceStore } from "../../lib/tcserver/workspaces";
import { filesPaneOf } from "@shared/work";
import { workViewNow } from "../../lib/workSwitch";
import { openInFiles } from "../files/openFrom";
import { jobOf } from "../mail/threadJob";
import { setOpening } from "./fileDrop";
import { landFile, openFiles, sortFiles, type OutsideFile } from "./fileOpen";

/** One line for files no kind shows. */
export const noViewerLine = (files: readonly OutsideFile[]): string =>
  files.length === 1 ? `No viewer for ${files[0]!.name}` : `No viewer for ${files.length} of these files`;

/** A dropped File as an outside file: its path on this machine when it has one. */
export function outsideOf(file: File, path: string | undefined): OutsideFile {
  return { name: file.name, ...(file.type ? { type: file.type } : {}), file, ...(path ? { path, origin: registry.primary().environmentId } : {}) };
}

/**
 * From a Work view, files end where a double-click on their rows in Files ends (docs/agents/work-files.md: every
 * file opens in a tab): each is kept in the view's workspace's folder, under the Files pane's upload, and opens in a
 * Files tab of its own with Files shown, in the kind the host picks. A file no kind of ours shows opens there too.
 */
async function openInFilesTabs(files: readonly OutsideFile[]): Promise<void> {
  const toast = await loadToast();
  const view = workViewNow();
  const workspace = view ? workspaceStore.getSnapshot().workspaces.find((w) => w.id === view.workspaceId) : undefined;
  if (!workspace) return void toast.error("That workspace is not in this window");
  for (const file of files) {
    const id = toast.loading(`Opening ${file.name}…`);
    try {
      const path = await landFile({ env: workspace.environmentId, sessionId: filesPaneOf(workspace.id), folder: workspace.path }, file);
      await openInFiles(workspace, { ref: { at: "file", host: workspace.environmentId, path }, name: file.name });
      toast.dismiss(id);
    } catch (error) {
      toast.error(`Couldn't open ${file.name}`, { id, description: failWords(error, workspace.environmentId) });
    }
  }
}

/** The thread whose canvas takes the files: made now for a draft. */
async function threadOf(id: string): Promise<{ env: string; folder: string | null }> {
  const session = sessionStore.get(id);
  const meta = sessionStore.metaOf(id) ?? (session ? await ensureCreated(session) : null);
  if (!meta) throw new Error("That thread is gone");
  const { projects, workspaces } = workspaceStore.getSnapshot();
  // The job's folder for its thread in a repo, as the host lands it (attachmentDir.ts `workspaceFolderOf`).
  const folder = jobOf(meta, projects, workspaces)?.path ?? null;
  return { env: meta.environmentId, folder };
}

/** Files no kind shows go in the thread's composer, as any attachment does. */
async function addAsFiles(sessionId: string, files: readonly OutsideFile[]): Promise<void> {
  const dropped = files.flatMap((f) => (f.file && !f.path ? [f.file] : []));
  const byPath = files.filter((f) => f.path && f.origin);
  const attachments = [
    ...(dropped.length ? await attachmentsFromFiles(dropped) : []),
    ...(byPath.length ? await attachmentsFromPaths(byPath[0]!.origin!, byPath.map((f) => f.path!)) : []),
  ];
  giveComposerFiles(sessionId, attachments);
}

/**
 * Opens files from outside in a Work thread's canvas: each a kind shows is kept in the
 * workspace's folder and opened, the first shown; the rest are offered as attachments in
 * one line. The thread's pane says what is opening, with the upload's progress and Cancel
 * (CanvasSeat's `OpeningState`).
 */
export async function openOutside(place: FilePlace, files: readonly OutsideFile[]): Promise<void> {
  if (files.length === 0) return;
  if (place.at === "files") return openInFilesTabs(files);
  const toast = await loadToast();
  const { shows, unknown } = sortFiles(files);
  const id = place.sessionId;
  if (unknown.length > 0) {
    const add = (): void => void addAsFiles(id, unknown).catch((error: unknown) => toast.error(unknown.length === 1 ? `Couldn't add ${unknown[0]!.name}` : "Couldn't add the files", { description: failWords(error) }));
    toast(noViewerLine(unknown), { action: { label: "Add to the thread as a file", onClick: add } });
  }
  if (shows.length === 0) return;

  const controller = new AbortController();
  const cancel = (): void => controller.abort();
  const token = {};
  setOpening(id, token, { name: shows[0]!.file.name, sent: 0, total: 0, cancel });
  let host: string | undefined;
  try {
    const { env, folder } = await threadOf(id);
    host = env;
    await openFiles({
      env,
      sessionId: id,
      files: shows,
      folder,
      signal: controller.signal,
      onProgress: (file, progress) => setOpening(id, token, { name: file.name, ...progress, cancel }),
    });
  } catch (error) {
    if (!controller.signal.aborted) toast.error(shows.length === 1 ? `Couldn't open ${shows[0]!.file.name}` : "Couldn't open the files", { description: failWords(error, host) });
  } finally {
    setOpening(id, token, null);
  }
}

/** The system's open dialog, then the same as a drop. */
export async function pickAndOpen(place: FilePlace): Promise<void> {
  const paths = await pickFiles("Open");
  if (!paths?.length) return;
  const origin = registry.primary().environmentId;
  await openOutside(
    place,
    paths.map((path) => ({ name: path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1), path, origin })),
  );
}

/** Why, in his words and naming the computer asked (`workErrorWords`); a raw line says nothing and the title stands alone. */
const failWords = (error: unknown, env?: string): string | undefined =>
  workErrorWords(error, env && registry.environment(env) ? { host: hostName(env) } : {}) || undefined;
