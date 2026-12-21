import { Component, lazy, Suspense, type ComponentProps, type ComponentType, type LazyExoticComponent, type ReactNode } from "react";
import { runningPort, type RunningParts } from "../../../lib/runningPort";
import { defineChunk, preloadWhenIdle } from "../../../lib/lazyChunk";
import { tagRendererError } from "../../../lib/rendererErrors";
import { SurfaceSkeleton } from "../../../surfaces/SurfaceSkeleton";

type ComputerRunningProps = ComponentProps<RunningParts["Computer"]>;

const runningSectionChunk = defineChunk("runningSection", () => import("./RunningSection"));
const computerRunningChunk = defineChunk("computerRunning", () => import("./ComputerRunning"));

const RunningSection = runningSectionChunk.surface(
  "RunningSection",
  <SurfaceSkeleton kind="rows" count={3} label="Loading what is running" />,
);

const makeComputerLazy = (): LazyExoticComponent<ComponentType<ComputerRunningProps>> =>
  lazy(async () => ({ default: (await computerRunningChunk.load()).ComputerRunning }));

let CurrentComputer: LazyExoticComponent<ComponentType<ComputerRunningProps>> = makeComputerLazy();

class ComputerRunningBoundary extends Component<
  { fallback: ReactNode; onError: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  componentDidCatch(error: unknown): void {
    tagRendererError(error, { chunk: "computerRunning.ComputerRunning" });
    this.props.onError();
  }
  render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** Keeps the computer page's legacy `fallback` list if the lazy chunk is still loading or fails to load. */
function ComputerRunningSeat(props: ComputerRunningProps) {
  "use no memo";
  const Loaded = computerRunningChunk.loaded()?.ComputerRunning;
  const Rendered = Loaded ?? CurrentComputer;
  return (
    <ComputerRunningBoundary
      fallback={props.fallback}
      onError={() => {
        if (!Loaded && Rendered === CurrentComputer) CurrentComputer = makeComputerLazy();
      }}
    >
      {Loaded ? (
        <Loaded {...props} />
      ) : (
        <Suspense fallback={props.fallback}>
          <Rendered {...props} />
        </Suspense>
      )}
    </ComputerRunningBoundary>
  );
}

export const warmRunningChunks = (): void => {
  preloadWhenIdle(runningSectionChunk);
  preloadWhenIdle(computerRunningChunk);
};

/**
 * One Docket's Running screens in the shared panel and computer page (lib/runningPort.ts): bound at load by the
 * root, so the old app never draws them or asks `running.get`.
 */
export function bindRunning(): () => void {
  runningPort.parts = { Section: RunningSection, Computer: ComputerRunningSeat };
  return () => void (runningPort.parts = null);
}
