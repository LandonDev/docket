import { keepPlace, keptPlace } from "../../../work/shell/place";
import type { SideFaceId } from "./faces";

/**
 * The face he left on a master's page, for this window: whether the pane beside the board is open, and which face
 * it shows (Sister, Resources or Transcript). It lives in the window's return record (lib/workReturn.ts) under the
 * master's workspace, as a tab's last pane does (oneDocket/navigation/lastPlace.ts), under `master:<id>`. There is no
 * second store, and it does not follow him to another computer: two windows on one master each keep their own.
 *
 * A master with no record opens on the board alone. A record that names a face this release lacks reads as Sister.
 */

/** A bound face, or the master's own transcript (MasterPage.tsx). */
export type FaceId = SideFaceId | "transcript";

export type MasterFace = { open: boolean; face: FaceId };

export const NO_FACE: MasterFace = { open: false, face: "sister" };

const key = (masterId: string): string => `master:${masterId}`;

export function faceOf(workspaceId: string, masterId: string): MasterFace {
  const kept = keptPlace<{ open: boolean; face: string }>(workspaceId, key(masterId), { open: "boolean", face: "string" });
  return { open: kept.open ?? NO_FACE.open, face: kept.face === "resources" || kept.face === "transcript" ? kept.face : "sister" };
}

export function keepFace(workspaceId: string, masterId: string, face: MasterFace): void {
  keepPlace(workspaceId, key(masterId), face);
}
