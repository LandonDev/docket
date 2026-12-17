import type { SessionPage } from "@server/shared/wire";
import { registry } from "../../../lib/connection";
import type { WireProjectMeta, WireSessionMeta, WorkspaceMeta } from "../../../lib/tcserver/types";

// The window can still be paging in the host's threads, and archived
// threads may never have been opened here. Count the roots that deletion
// cascades from, including those filed under the folder's projects.
export async function folderThreadCount(row: WorkspaceMeta, cancelled: () => boolean) {
  const link = registry.link(row.environmentId);
  if (!link?.connected) throw Error("This workspace is out of reach.");
  const projects = await link.request<WireProjectMeta[]>("project.list", {}, { retry: false });
  const children = new Set(projects.filter(p => p.workspaceId === row.id).map(p => p.id));
  const ids = new Set<string>();
  for (const archived of [false, true]) {
    let cursor: string | null = null;
    do {
      if (cancelled()) return;
      const result: WireSessionMeta[] | SessionPage = await link.request<WireSessionMeta[] | SessionPage>(
        "session.list", cursor ? { archived, cursor } : { archived }, { retry: false },
      );
      for (const thread of Array.isArray(result) ? result : result.sessions) {
        if (thread.parentId) continue;
        if (thread.workspaceId === row.id || (thread.projectId && children.has(thread.projectId))) ids.add(thread.id);
      }
      cursor = Array.isArray(result) ? null : result.cursor;
    } while (cursor);
  }
  return ids.size;
}
