import { keepPlace, keptPlace } from "../../../work/shell/place";
import type { SideFaceId } from "./faces";

/**
 * The face he left on a master's page, for this window: whether the pane beside the board is open, and which face
 * it shows (Transcript, Sister or Resources). It lives in the window's return record (lib/workReturn.ts) under the
 * master's workspace, as a tab's last pane does (oneDocket/navigation/lastPlace.ts), under `master:<id>`. There is no
 * second store, and it does not follow him to another computer: two windows on one master each keep their own.
 *
 * A master with no record opens on the board alone, and its pane, once he opens it, on Transcript: the first face.
 * A record that names a face this release lacks reads as Transcript too. A record he left stays as he left it.
 */

/** A bound face, or the master's own transcript (MasterPage.tsx). */
export type FaceId = SideFaceId | "transcript";

export type MasterFace = { open: boolean; face: FaceId };

export const NO_FACE: MasterFace = { open: false, face: "transcript" };

const key = (masterId: string): string => `master:${masterId}`;

export function faceOf(workspaceId: string, masterId: string): MasterFace {
  const kept = keptPlace<{ open: boolean; face: string }>(workspaceId, key(masterId), { open: "boolean", face: "string" });
  return { open: kept.open ?? NO_FACE.open, face: kept.face === "sister" || kept.face === "resources" ? kept.face : NO_FACE.face };
}

export function keepFace(workspaceId: string, masterId: string, face: MasterFace): void {
  keepPlace(workspaceId, key(masterId), face);
}

/**
 * How far he has seen a master's Resources: the time the newest resource he had before him was made, kept beside the
 * face he left (`resources:<id>`), so it holds across a restart of this window. It is this window's: the record does
 * not go to his other computers. Null until this window first learned what the master holds.
 */
const seenKey = (masterId: string): string => `resources:${masterId}`;

export function resourcesSeenTo(workspaceId: string, masterId: string): number | null {
  return keptPlace<{ to: number }>(workspaceId, seenKey(masterId), { to: "number" }).to ?? null;
}

export function keepResourcesSeen(workspaceId: string, masterId: string, to: number): void {
  keepPlace(workspaceId, seenKey(masterId), { to });
}
