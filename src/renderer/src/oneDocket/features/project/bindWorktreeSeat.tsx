import { Component, lazy, Suspense, type ComponentType, type LazyExoticComponent, type ReactNode } from "react";
import { draftPlacePort, type DraftPlaceSeatProps, type DraftWhereProps, type TaskPlacesProps } from "../../../lib/draftPlacePort";
import { defineChunk, preloadWhenIdle, settled } from "../../../lib/lazyChunk";
import { tagRendererError } from "../../../lib/rendererErrors";
import { worktreeRepo } from "./worktreeRepo";

const worktree = defineChunk("worktree", () => import("./WorktreeControl"));

/** Where the draft files (PlaceControl.tsx): asked for with the first draft, in its own chunk. A chunk that fails says
 *  so in the row and is asked for again at the next draft (lib/lazyChunk.ts). */
const place = defineChunk("placeControl", () => import("./PlaceControl"));
const Where: ComponentType<DraftWhereProps> = place.surface("PlaceControl", <span className="h-6 min-w-0" />);

const TaskPlaces: ComponentType<TaskPlacesProps> = place.surface("TaskPlaces", null);

const makeLazy = (): LazyExoticComponent<ComponentType<DraftPlaceSeatProps>> =>
  lazy(() => {
    const loaded = worktree.loaded();
    return (loaded
      ? settled({ default: loaded.WorktreeSeat })
      : worktree.load().then((m) => ({ default: m.WorktreeSeat }))) as Promise<{
      default: ComponentType<DraftPlaceSeatProps>;
    }>;
  });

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
  const Rendered = CurrentSeat;
  return (
    <WorktreeBoundary
      fallback={props.children}
      onError={() => {
        // Drop the rejected lazy so the next mount retries the import cleanly.
        if (!worktree.loaded() && Rendered === CurrentSeat) CurrentSeat = makeLazy();
      }}
    >
      <Suspense fallback={props.children}>
        <Rendered {...props} />
      </Suspense>
    </WorktreeBoundary>
  );
}

export const warmWorktreeChunk = (): void => {
  preloadWhenIdle(worktree);
  preloadWhenIdle(place);
};

/** One Docket's seat in the draft row, bound at load (root/OneApp.tsx): the classic app never reads it. */
export function bindWorktreeSeat(): () => void {
  draftPlacePort.Where = Where;
  draftPlacePort.Seat = DraftSeat;
  draftPlacePort.TaskPlaces = TaskPlaces;
  draftPlacePort.folderOf = (sessionId) => worktreeRepo(sessionId)?.path;
  return () => {
    draftPlacePort.Where = null;
    draftPlacePort.Seat = null;
    draftPlacePort.TaskPlaces = null;
    draftPlacePort.folderOf = null;
  };
}
