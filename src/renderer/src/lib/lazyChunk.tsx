import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useState,
  type ComponentType,
  type LazyExoticComponent,
  type ReactNode,
} from "react";
import { Button } from "@renderer/components/ui/button";

/**
 * A loading boundary around one dynamic import: the renderer's index bundle
 * carries only what the rail, the transcript, the composer and the thread
 * header paint at launch, and every other surface lives in a chunk behind
 * one of these (surfaces/chunks.ts lists them).
 *
 * `surface(name, fallback)` is React.lazy plus a Suspense boundary; the
 * fallback is the surface's own skeleton (SurfaceSkeleton, drawn in bones:
 * components/bones.tsx), so the chrome around it paints with the click. The
 * bones wait 150 ms before they show, so a chunk that lands sooner shows
 * none; when it lands later, a copy of the bones fades out over the surface
 * (components/bonesBridge.ts), or the surface's own bones take their place
 * with no second wait. `preload()` runs the import without
 * rendering: a trigger's hover or focus (`intent`) and an idle slot after
 * the first thread opens (`preloadWhenIdle`) warm the chunk, so a click on
 * a warm machine never shows the fallback at all. Once the module has
 * landed, the lazy initializer resolves synchronously (a settled thenable
 * whose `then` calls back at once), so the first mount after a preload
 * commits in one pass instead of suspending for a microtask. A mount
 * before that draws the fallback itself and mounts the lazy once the import
 * lands, so no Suspense fallback commits and React's 300 ms reveal throttle
 * never holds the surface back.
 *
 * A surface that throws (its import failed, or it threw while rendering)
 * stays inside its own boundary (`ChunkBoundary`): the fallback stays, still,
 * with "Couldn't load" and Retry over it, and everything beside it (the
 * rail, the other panes) keeps running. React.lazy remembers a rejection for
 * good, so Retry drops the surface's lazy and the chunk's promise and mounts
 * a fresh one, which calls the loader again.
 */

type AnyProps = Record<string, unknown>;
type ComponentKeys<M> = {
  [K in keyof M]: M[K] extends ComponentType<never> ? K : never;
}[keyof M];
type PropsOf<C> = C extends ComponentType<infer P> ? P : never;

export interface IntentProps {
  onPointerEnter: () => void;
  onFocus: () => void;
}

export interface Chunk<M extends object> {
  readonly name: string;
  /** Starts the import once and resolves with the module. */
  load(): Promise<M>;
  /** The warm-up: `load()` with the promise dropped (an import error logs once). */
  preload(): void;
  /** The module once it has landed, else null. */
  loaded(): M | null;
  /** True once a load started, settled or not. */
  started(): boolean;
  /** Handlers for a trigger: hover or focus warms the chunk. */
  readonly intent: IntentProps;
  /** The component `name` of the module behind React.lazy and a Suspense boundary. */
  surface<K extends ComponentKeys<M>>(name: K, fallback?: ReactNode, failed?: BoundaryProps["failed"]): ComponentType<PropsOf<M[K]>>;
}

/** A thenable that is already settled and calls `then` back synchronously. */
function settled<T>(value: T): PromiseLike<T> {
  return {
    then(onFulfilled) {
      const next = onFulfilled ? onFulfilled(value) : value;
      return settled(next as never);
    },
  } as PromiseLike<T>;
}

export function defineChunk<M extends object>(name: string, load: () => Promise<M>): Chunk<M> {
  let promise: Promise<M> | null = null;
  let module: M | null = null;
  const surfaces = new Map<PropertyKey, ComponentType<AnyProps>>();
  const start = (): Promise<M> => {
    promise ??= load().then(
      (m) => {
        module = m;
        return m;
      },
      (error: unknown) => {
        // A failed import (a chunk missing from disk, say) may be retried by
        // the next mount; the promise would otherwise stay rejected forever.
        promise = null;
        throw error;
      },
    );
    return promise;
  };
  const preload = (): void => {
    start().catch((error: unknown) => {
      console.warn(`[chunk] ${name} failed to preload`, error);
    });
  };
  const chunk: Chunk<M> = {
    name,
    load: start,
    preload,
    loaded: () => module,
    started: () => promise !== null,
    // A hover or focus is a guess: it waits its turn in the one preload queue. An open calls `load()` at once.
    intent: { onPointerEnter: () => preloadWhenIdle(chunk), onFocus: () => preloadWhenIdle(chunk) },
    // `failed` is the first caller's, as the fallback is: one surface per name.
    surface(key, fallback = null, failed) {
      const cached = surfaces.get(key);
      if (cached) return cached as ComponentType<PropsOf<M[typeof key]>>;
      const pick = (m: M) => ({ default: m[key] as unknown as ComponentType<AnyProps> });
      const makeLazy = () =>
        lazy(() => (module ? settled(pick(module)) : start().then(pick)) as Promise<{ default: ComponentType<AnyProps> }>);
      // One lazy per surface, shared by every mount; a retry replaces it.
      // Capitalized and opted out of the React Compiler: it inlines a
      // lowercase alias into the JSX tag (`jsx("current")`) and memoizes a
      // captured variable as a constant, so a retry would render the old lazy.
      let Current: LazyExoticComponent<ComponentType<AnyProps>> = makeLazy();
      const retry = () => {
        Current = makeLazy();
        if (!module) promise = null;
      };
      function Surface(props: AnyProps) {
        "use no memo";
        // The lazy this mount renders, read again after each retry.
        const [, setAttempt] = useState(0);
        // A module not in hand at the mount: the fallback is drawn here, not by Suspense, and the lazy renders once the
        // import has landed (it then resolves in the same pass). A fallback Suspense commits holds what follows it back
        // 300 ms (React's reveal throttle), even when the import answers in a microtask because the code was already
        // evaluated: Settings' and Review's first opens paid that hold. A failed import is thrown where the lazy would
        // stand, so the boundary says it; its Retry renders the fresh lazy, which imports again.
        const [stage, setStage] = useState<"waiting" | "in" | { failed: unknown }>(() => (module ? "in" : "waiting"));
        useEffect(() => {
          if (stage !== "waiting") return;
          let live = true;
          start().then(
            () => live && setStage("in"),
            (error: unknown) => live && setStage({ failed: error }),
          );
          return () => {
            live = false;
          };
        }, [stage]);
        const Rendered = Current;
        return (
          <ChunkBoundary
            name={`${name}.${String(key)}`}
            fallback={fallback}
            failed={failed}
            onRetry={() => {
              if (Rendered === Current) retry();
              setStage("in");
              setAttempt((n) => n + 1);
            }}
          >
            <Suspense fallback={fallback}>{stage === "in" ? <Current {...props} /> : stage === "waiting" ? fallback : <Thrown error={stage.failed} />}</Suspense>
          </ChunkBoundary>
        );
      }
      Surface.displayName = `Chunk(${name}.${String(key)})`;
      surfaces.set(key, Surface);
      return Surface as ComponentType<PropsOf<M[typeof key]>>;
    },
  };
  return chunk;
}

interface BoundaryProps {
  /** The chunk and surface, for the element's data attribute. */
  name: string;
  fallback: ReactNode;
  onRetry: () => void;
  /** The error held, as React hands it to componentDidCatch (a board row tags it with its place). */
  onError?: (error: unknown) => void;
  /** Drawn in the fallback's place, overlay and all, when the surface has its own (the master view's board; a canvas
   *  item's state line, which says why). */
  failed?: (retry: () => void, error: unknown) => ReactNode;
  children: ReactNode;
}

/**
 * One surface's error boundary: on a throw, the surface's fallback held
 * still (its bones do not sweep: nothing is loading) with one line and Retry over it, or
 * what `failed` draws. Retry asks the owner to replace the lazy, then
 * remounts the children.
 */
export class ChunkBoundary extends Component<BoundaryProps, { failed: boolean; attempt: number; error: unknown }> {
  state = { failed: false, attempt: 0, error: null as unknown };

  static getDerivedStateFromError(error: unknown): Partial<{ failed: boolean; error: unknown }> {
    return { failed: true, error };
  }

  componentDidCatch(error: unknown): void {
    this.props.onError?.(error);
  }

  private retry = (): void => {
    this.props.onRetry();
    this.setState((s) => ({ failed: false, attempt: s.attempt + 1 }));
  };

  render(): ReactNode {
    if (!this.state.failed) return <ChunkAttempt key={this.state.attempt}>{this.props.children}</ChunkAttempt>;
    if (this.props.failed) return this.props.failed(this.retry, this.state.error);
    return (
      <div
        data-chunk-failed={this.props.name}
        className="relative flex h-full min-h-0 w-full min-w-0 flex-1 flex-col [--skullet-animation:none]"
      >
        {this.props.fallback}
        <div role="alert" className="absolute inset-0 flex items-center justify-center gap-3">
          <span className="text-[13px] text-muted-foreground">Couldn't load</span>
          <Button variant="secondary" size="sm" onClick={this.retry}>
            Retry
          </Button>
        </div>
      </div>
    );
  }
}

/** A failed import, thrown where its surface would render, for the boundary to catch. */
function Thrown({ error }: { error: unknown }): never {
  throw error;
}

/** A keyed pass-through: a new attempt is a fresh subtree. */
function ChunkAttempt({ children }: { children: ReactNode }) {
  return children;
}

/** `fn` in an idle slot (requestIdleCallback, else a short timer). */
function whenIdle(fn: () => void, timeout: number): void {
  const idle = (globalThis as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
  if (typeof idle === "function") idle(fn, { timeout });
  else setTimeout(fn, 250);
}

/** No warm-up starts within this long of a press: the press's own chunks and paint go first. */
export const PRESS_QUIET_MS = 1000;

type Queued = { chunk: Chunk<object>; timeout: number };
/** The one preload queue: every warm-up waits its turn here, one import at a time. */
const queue: Queued[] = [];
let busy = false;
let lastPress = -Infinity;
let hearing = false;

/** A press (a pointer or a key) holds the queue for `PRESS_QUIET_MS`. An explicit open never waits on it: it calls `load()`. */
function hearPresses(): void {
  if (hearing || typeof window === "undefined") return;
  hearing = true;
  const press = (): void => {
    lastPress = performance.now();
  };
  window.addEventListener("pointerdown", press, true);
  window.addEventListener("keydown", press, true);
}

function pump(): void {
  if (busy) return;
  // One asked for elsewhere while it waited is passed over.
  while (queue.length && queue[0].chunk.started()) queue.shift();
  const next = queue[0];
  if (!next) return;
  busy = true;
  whenIdle(() => {
    const quiet = performance.now() - lastPress;
    if (quiet < PRESS_QUIET_MS) {
      busy = false;
      setTimeout(pump, PRESS_QUIET_MS - quiet);
      return;
    }
    const at = queue.indexOf(next);
    if (at < 0 || next.chunk.started()) {
      if (at >= 0) queue.splice(at, 1);
      busy = false;
      return pump();
    }
    queue.splice(at, 1);
    const done = (): void => {
      busy = false;
      pump();
    };
    next.chunk.load().then(done, (error: unknown) => {
      console.warn(`[chunk] ${next.chunk.name} failed to preload`, error);
      done();
    });
  }, next.timeout);
}

function enqueue(chunk: Chunk<object>, timeout: number): void {
  if (chunk.started() || queue.some((entry) => entry.chunk === chunk)) return;
  hearPresses();
  queue.push({ chunk, timeout });
  pump();
}

/** `preload()` in its turn of the one queue: in an idle slot, never within `PRESS_QUIET_MS` of a press. */
export function preloadWhenIdle(chunk: Chunk<object>, timeout = 2000): void {
  enqueue(chunk, timeout);
}

/**
 * A row of chunks warmed one after another through the one queue, so a job's other views are in hand by the time he
 * presses one, with never two parsing at once. One a load already started for is passed over. Returns its stop: what
 * was not yet asked for leaves the queue.
 */
export function preloadInTurn(chunks: readonly Chunk<object>[], timeout = 2000): () => void {
  for (const chunk of chunks) enqueue(chunk, timeout);
  return () => {
    for (let i = queue.length - 1; i >= 0; i--) if (chunks.includes(queue[i].chunk)) queue.splice(i, 1);
  };
}

/** The queue as it stands, and a fresh one (tests). */
export const preloadQueue = (): readonly string[] => queue.map((entry) => entry.chunk.name);
export function resetPreloadQueue(): void {
  queue.length = 0;
  busy = false;
  lastPress = -Infinity;
}
