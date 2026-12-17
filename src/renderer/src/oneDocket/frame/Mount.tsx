import { TrafficLightSpacer } from "../../chrome/TitleBar";
import { WindowControls } from "../../chrome/WindowControls";
import { Bones } from "../../components/bones";
import { Component, lazy, Suspense, type ReactNode, type RefObject } from "react";
import { Button } from "../../components/ui/button";
import type { WorkspaceMeta } from "../../lib/tcserver/types";
import type { Actions } from "../navigation/native";
import { setEnabled } from "../switch";

const Frame = lazy(() => import("./Frame"));

export type FrameProps = {
  actions: Actions;
  railRef?: RefObject<((workspace: WorkspaceMeta, after?: () => void) => void) | null>;
  backRef: RefObject<(() => boolean) | null>;
  park: (on: boolean) => void;
  showNavigation: (on: boolean) => void;
  navigationOpen: boolean;
  nativeOverlay?: boolean;
};

/** Isolate the extension tree. Native panes never sit below this boundary or Suspense. */
export class Boundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function ShellHeader({ children }: { children: ReactNode }) {
  return (
    <header data-tauri-drag-region="deep" className="col-span-full row-start-1 flex min-h-10 min-w-0 items-center gap-3 border-b border-border bg-sidebar px-2 text-[13px]">
      <TrafficLightSpacer />
      <div className="min-w-0 flex-1 overflow-hidden">{children}</div>
      <WindowControls />
    </header>
  );
}

export function FrameMount(props: FrameProps) {
  const escape = (
    <Button variant="ghost" size="sm" onClick={() => setEnabled(false)}>
      Use previous layout
    </Button>
  );
  return (
    <Boundary
      fallback={
        <ShellHeader><div role="alert" className="flex flex-wrap items-center gap-2">
          One Docket couldn’t load. {escape}
        </div></ShellHeader>
      }
    >
      <Suspense
        fallback={
          <ShellHeader><div role="status" aria-label="Opening One Docket">
            <Bones>
              <div className="flex h-10 items-center gap-5 text-[13px]">
                <span>Chats</span>
                <span>Workspaces</span>
                <span className="ml-auto">Pages</span>
                <span>Overview</span>
              </div>
            </Bones>
          </div></ShellHeader>
        }
      >
        <Frame {...props} />
      </Suspense>
    </Boundary>
  );
}

/** The job has no matching pane to uncover. The displaced tab remains parked. */
export function EmptyWorkPane({ name, open, unavailable }: { name?: string; open: () => void; unavailable?: boolean }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-5 text-center">
      <p className="max-w-sm break-words text-balance text-[13px] text-muted-foreground">
        {unavailable ? "Choose an available workspace to open a chat." : name ? `No thread open in ${name}` : "No thread open"}
      </p>
      <Button size="sm" variant="outline" disabled={unavailable} onClick={open}>
        New chat
      </Button>
    </div>
  );
}
