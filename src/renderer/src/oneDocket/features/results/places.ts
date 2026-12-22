import { useMemo, useSyncExternalStore } from "react";
import { threadKey } from "../../navigation/routes";
import type { FramePorts, WorkspaceKey } from "../../ports";
import { readSnapshot } from "../../ports/features";
import type { ActivitySnapshot } from "../activity/activity";
import { threadWorkspace, type WorkspaceIdentity } from "../../identity";
import { mixedWorkspaces } from "../activity/membership";
import { ONE_WORDS } from "../../words";

/** Pins and Away events keep their original wire address. Join by that
 * address, never a title, so a renamed or linked workspace follows its tab. */
function resultPlaces(identity: WorkspaceIdentity, activity?: ActivitySnapshot) {
  const places = new Map<string, { workspaceKey: WorkspaceKey; label: string; mixed: boolean }>();
  if (!activity) return places;
  const mixed = mixedWorkspaces(identity, activity.rows);
  for (const row of activity.rows) {
    const key = threadWorkspace(identity, row);
    if (!key) continue;
    const label = key === "chats" ? "Chats" : key === "workChats" ? ONE_WORDS.chats : identity.groups.get(key)?.label;
    if (label) places.set(threadKey(row.ref), { workspaceKey: key, label, mixed: mixed.has(key) });
  }
  return places;
}

const empty = () => () => {};

export function useResultPlaces({ activity, identity }: FramePorts) {
  const snapshot = useSyncExternalStore(activity?.subscribe ?? empty, () => readSnapshot(activity));
  return useMemo(() => resultPlaces(identity, snapshot as ActivitySnapshot | undefined), [identity, snapshot]);
}
