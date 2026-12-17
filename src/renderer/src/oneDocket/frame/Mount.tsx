import { Component, type ReactNode, type RefObject } from "react";
import type { WorkspaceMeta } from "../../lib/tcserver/types";
import type { Actions } from "../navigation/native";

export type FrameProps = {
  actions: Actions;
  railRef?: RefObject<((workspace: WorkspaceMeta, after?: () => void) => void) | null>;
  backRef: RefObject<(() => boolean) | null>;
  park: (on: boolean) => void;
  setActivityOpen: (on: boolean) => void;
  activityOpen: boolean;
  nativeOverlay?: boolean;
};

/** A failed feature slot leaves the rest of the frame in place. */
export class Boundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
