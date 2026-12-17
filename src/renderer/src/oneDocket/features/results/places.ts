import { threadKey } from "../../navigation/routes";
import type { FramePorts, WorkspaceKey } from "../../ports";
import { readSnapshot } from "../../ports/features";
import type { ActivitySnapshot } from "../activity/activity";
import { mixedWorkspaces, threadWorkspace } from "../activity/membership";

/** Pins and Away events keep their original wire address. Join by that
 * address, never a title, so a renamed or linked workspace follows its tab. */
export function resultPlaces(ports: FramePorts) {
  const activity = readSnapshot(ports.activity) as ActivitySnapshot | undefined;
  const places = new Map<string, { workspaceKey: WorkspaceKey; label: string; mixed: boolean }>();
  if (!activity) return places;
  const mixed = mixedWorkspaces(ports.identity, activity.rows);
  for (const row of activity.rows) {
    const key = threadWorkspace(ports.identity, row);
    if (!key) continue;
    const label = key === "chats" ? "Chats" : key === "workChats" ? "Work Chats" : ports.identity.groups.get(key)?.label;
    if (label) places.set(threadKey(row.ref), { workspaceKey: key, label, mixed: mixed.has(key) });
  }
  return places;
}
