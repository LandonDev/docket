import { Component, lazy, Suspense, type ComponentType, type LazyExoticComponent, type ReactNode } from "react";
import { draftPlacePort, type DraftPlaceSeatProps } from "../../../lib/draftPlacePort";
import { defineChunk, preloadWhenIdle } from "../../../lib/lazyChunk";
import { tagRendererError } from "../../../lib/rendererErrors";
import { worktreeRepo } from "./worktreeRepo";

const worktree = defineChunk("worktree", () => import("./WorktreeControl"));

const makeLazy = (): LazyExoticComponent<ComponentType<DraftPlaceSeatProps>> =>
  lazy(async () => ({ default: (await worktree.load()).WorktreeSeat }));

let CurrentSeat: LazyExoticComponent<ComponentType<DraftPlaceSeatProps>> = makeLazy();

class WorktreeBoundary extends Component<
  { fallback: ReactNode; onError: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  componentDidCatch(error: unknown): void {
    tagRendererError(error, { chunk: "worktree.WorktreeSeat" });
    this.props.onError();
  }
  render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function DraftSeat(props: DraftPlaceSeatProps) {
  "use no memo";
  const Loaded = worktree.loaded()?.WorktreeSeat;
  const Rendered = Loaded ?? CurrentSeat;
  return (
    <WorktreeBoundary
      fallback={props.children}
      onError={() => {
        // Drop the rejected lazy so the next mount retries the import cleanly.
        if (!Loaded && Rendered === CurrentSeat) CurrentSeat = makeLazy();
      }}
    >
      {Loaded ? (
        <Loaded {...props} />
      ) : (
        <Suspense fallback={props.children}>
          <Rendered {...props} />
        </Suspense>
      )}
    </WorktreeBoundary>
  );
}

export const warmWorktreeChunk = (): void => preloadWhenIdle(worktree);

/** One Docket's seat in the draft row, bound at load (root/OneApp.tsx): the classic app never reads it. */
export function bindWorktreeSeat(): () => void {
  draftPlacePort.Seat = DraftSeat;
  draftPlacePort.folderOf = (sessionId) => worktreeRepo(sessionId)?.path;
  return () => {
    draftPlacePort.Seat = null;
    draftPlacePort.folderOf = null;
  };
}
