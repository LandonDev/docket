import { lazy, Suspense } from "react";
import { draftPlacePort, type DraftPlaceSeatProps } from "../../../lib/draftPlacePort";
import { defineChunk } from "../../../lib/lazyChunk";
import { worktreeRepo } from "./worktreeRepo";

const worktree = defineChunk("worktree", () => import("./WorktreeControl"));
const WorktreeSeat = lazy(async () => ({ default: (await worktree.load()).WorktreeSeat }));

function DraftSeat(props: DraftPlaceSeatProps) {
  return (
    <Suspense fallback={props.children}>
      <WorktreeSeat {...props} />
    </Suspense>
  );
}

/** One Docket's seat in the draft row, bound at load (root/OneApp.tsx): the classic app never reads it. */
export function bindWorktreeSeat(): () => void {
  draftPlacePort.Seat = DraftSeat;
  draftPlacePort.folderOf = (sessionId) => worktreeRepo(sessionId)?.path;
  return () => {
    draftPlacePort.Seat = null;
    draftPlacePort.folderOf = null;
  };
}
