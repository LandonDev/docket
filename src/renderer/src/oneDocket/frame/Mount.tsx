import { Component, type ReactNode, type RefObject } from "react";
import type { Actions } from "../navigation/resolve";

export type FrameProps = {
  actions: Actions;
  titleActions?: import("../ports").TitleActions;
  rail?: import("../ports").RailActions;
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
