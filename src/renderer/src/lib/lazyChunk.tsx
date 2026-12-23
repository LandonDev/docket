import {
  Component,
  lazy,
  Suspense,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type LazyExoticComponent,
  type ReactNode,
} from "react";
import { Button } from "@renderer/components/ui/button";
import { tagRendererError } from "./rendererErrors";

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
 * commits in one pass instead of suspending for a microtask.
 *
 * A surface that throws (its import failed, or it threw while rendering)
 * stays inside its own boundary (`ChunkBoundary`): the fallback stays, still,
 * with "Couldn't load" and Retry over it, and everything beside it (the
 * rail, the other panes) keeps running. A surface with no fallback says it in
 * one row where it stands, the house's fail line with the button: a question
 * or a dialog he must act on never fails in silence, and no row covers a
 * window. Only a host that draws nothing when healthy (the return from Away,
 * the Work rail's) passes `quietFailed` (`chunk.quiet`) and, failed, still draws nothing.
 * Every catch names its surface on the error's line in stalls.log
 * (`chunk=<chunk>.<surface>`). React.lazy remembers a rejection for good, so
 * a catch drops the surface's lazy and the chunk's promise: Retry, or the
 * next mount, calls the loader again.
 *
 * An import cannot always be had again. A module that threw while it was
 * evaluated stays failed for the life of the window, and so does every chunk
 * that imports it: each later import rejects with the same error object, and
 * no address of ours fetches the graph anew (a query on the chunk's own
 * address would run it a second time over the same failed module). Only a
 * reload does. So an import that hands back an error already seen is `spent`,
 * and the button on a spent import reloads the window and says Reload. This file reloads nothing
 * without his press (a chunk file's first failure reloads once on its own:
 * preloadReload.ts).
 */

/** Import rejections seen once, and the ones a later import handed back: those no import can mend. */
const rejected = new WeakSet<object>();
const spent = new WeakSet<object>();
const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

/** The failed views on screen: an import that settles elsewhere can turn their Retry into Reload. */
const watchers = new Set<() => void>();
const onRejection = (wake: () => void): (() => void) => {
  watchers.add(wake);
  return () => void watchers.delete(wake);
};
const notStuck = (): boolean => false;

function noteRejection(error: unknown): void {
  if (!isObject(error)) return;
  if (rejected.has(error)) spent.add(error);
  else rejected.add(error);
  for (const wake of watchers) wake();
}

/** The surfaces that caught `error` in this commit: one error can fail many, and its lines name them all. */
const caughtBy = new WeakMap<object, string[]>();

function tagChunk(error: unknown, surface: string): void {
  if (!isObject(error)) return;
  const names = caughtBy.get(error) ?? [];
  if (!names.length) queueMicrotask(() => caughtBy.delete(error));
  names.push(surface);
  caughtBy.set(error, names);
  tagRendererError(error, { chunk: names.join(",") });
}

/**
 * The `failed` of a host that draws nothing when healthy: failed, it draws nothing either, only the mark a sweep
 * reads. Its line in stalls.log still names it. Never for a surface he must see or act on.
 */
export const quietFailed = (_retry: () => void, _error: unknown, name: string): ReactNode => (
  <span hidden data-chunk-failed={name} />
);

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
  /** `quietFailed`, at hand where the chunk is: `chunk.surface(name, null, chunk.quiet)`. */
  readonly quiet: typeof quietFailed;
}

/** A thenable that is already settled and calls `then` back synchronously. */
export function settled<T>(value: T): PromiseLike<T> {
  return {
    then(onFulfilled) {
      const next = onFulfilled ? onFulfilled(value) : value;
      return settled(next as never);
    },
  } as PromiseLike<T>;
}

export function defineChunk<M extends object>(
  name: string,
  load: () => Promise<M>,
  reload: () => void = () => window.location.reload(),
): Chunk<M> {
  let promise: Promise<M> | null = null;
  let module: M | null = null;
  /** The last import's rejection, and whether his Retry is what asked for the import now running. */
  let failure: unknown = null;
  let pressed = false;
  const stuck = (): boolean => !module && isObject(failure) && spent.has(failure);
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
        failure = error;
        noteRejection(error);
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
    quiet: quietFailed,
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
      const label = `${name}.${String(key)}`;
      function Surface(props: AnyProps) {
        "use no memo";
        // The lazy this mount renders, read again after each retry.
        const [, setAttempt] = useState(0);
        const Rendered = Current;
        return (
          <ChunkBoundary
            name={label}
            fallback={fallback}
            failed={failed}
            stuck={stuck}
            onError={(error) => {
              tagChunk(error, label);
              // The next mount, like Retry, asks the loader again.
              if (Rendered === Current) retry();
              const again = pressed;
              pressed = false;
              if (again && stuck()) reload();
            }}
            onRetry={() => {
              if (stuck()) {
                reload();
                return false;
              }
              if (Rendered === Current) retry();
              pressed = true;
              setAttempt((n) => n + 1);
            }}
          >
            <Suspense fallback={fallback}>
              <Current {...props} />
            </Suspense>
          </ChunkBoundary>
        );
      }
      Surface.displayName = `Chunk(${label})`;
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
  /** `false` keeps the failed view: the owner is reloading the window. */
  onRetry: () => void | false;
  /** The error held, as React hands it to componentDidCatch (a board row tags it with its place). */
  onError?: (error: unknown) => void;
  /** Drawn in the fallback's place, overlay and all, when the surface has its own (the master view's board; a canvas
   *  item's state line, which says why). */
  failed?: (retry: () => void, error: unknown, name: string) => ReactNode;
  /** True while Retry can only reload the window: the button then says so. */
  stuck?: () => boolean;
  /** What is shown, for a boundary that outlives it: another shown is tried afresh, so a failed one never holds its place. */
  shows?: string;
  children: ReactNode;
}

/**
 * One surface's error boundary: on a throw, the surface's fallback held
 * still (its bones do not sweep: nothing is loading) with one line and Retry over it, or
 * what `failed` draws; with no fallback and no `failed`, the fail line alone, a row
 * where the surface stands. Retry asks the owner to replace the lazy, then remounts the children.
 */
export class ChunkBoundary extends Component<BoundaryProps, { failed: boolean; attempt: number; error: unknown; shows?: string }> {
  state = { failed: false, attempt: 0, error: null as unknown, shows: this.props.shows };

  static getDerivedStateFromProps(props: BoundaryProps, state: { failed: boolean; attempt: number; shows?: string }) {
    if (props.shows === state.shows) return null;
    return { shows: props.shows, ...(state.failed ? { failed: false, attempt: state.attempt + 1 } : null) };
  }

  static getDerivedStateFromError(error: unknown): Partial<{ failed: boolean; error: unknown }> {
    return { failed: true, error };
  }

  componentDidCatch(error: unknown): void {
    this.props.onError?.(error);
  }

  private retry = (): void => {
    if (this.props.onRetry() === false) return;
    this.setState((s) => ({ failed: false, attempt: s.attempt + 1 }));
  };

  render(): ReactNode {
    if (!this.state.failed) return <ChunkAttempt key={this.state.attempt}>{this.props.children}</ChunkAttempt>;
    if (this.props.failed) return this.props.failed(this.retry, this.state.error, this.props.name);
    return (
      <ChunkFailed
        name={this.props.name}
        fallback={this.props.fallback}
        retry={this.retry}
        stuck={this.props.stuck ?? notStuck}
      />
    );
  }
}

/**
 * The failed view: over a fallback, the line and the button in its middle; with none, the house's fail line, a row
 * no taller than its button, so it never covers a window. The button says what a press does, and follows `stuck`
 * as imports settle elsewhere (one failed module fails every chunk that imports it).
 */
function ChunkFailed({ name, fallback, retry, stuck }: { name: string; fallback: ReactNode; retry: () => void; stuck: () => boolean }) {
  const action = useSyncExternalStore(onRejection, stuck) ? "Reload" : "Retry";
  // surfaces/FailLine.tsx's line and button, drawn here: its tooltip is a chunk, and this file imports none.
  if (fallback == null)
    return (
      <div data-chunk-failed={name} data-slot="fail-line" className="flex items-start gap-3 px-3 py-2">
        <p role="alert" className="min-w-0 flex-1 text-xs text-destructive">
          Couldn't load
        </p>
        <span className="-my-1.5 flex shrink-0">
          <Button variant="ghost" size="sm" onClick={retry}>
            {action}
          </Button>
        </span>
      </div>
    );
  return (
    <div
      data-chunk-failed={name}
      className="relative flex h-full min-h-0 w-full min-w-0 flex-1 flex-col [--skullet-animation:none]"
    >
      {fallback}
      <div role="alert" className="absolute inset-0 flex items-center justify-center gap-3">
        <span className="text-[13px] text-muted-foreground">Couldn't load</span>
        <Button variant="secondary" size="sm" onClick={retry}>
          {action}
        </Button>
      </div>
    </div>
  );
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
let active: Queued | undefined;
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
  if (active) return;
  // One asked for elsewhere while it waited is passed over.
  while (queue.length && queue[0].chunk.started()) queue.shift();
  const next = queue[0];
  if (!next) return;
  active = next;
  whenIdle(() => {
    // A reset can retire this slot while its callback or its import is still pending.
    if (active !== next) return;
    const quiet = performance.now() - lastPress;
    if (quiet < PRESS_QUIET_MS) {
      active = undefined;
      setTimeout(pump, PRESS_QUIET_MS - quiet);
      return;
    }
    const at = queue.indexOf(next);
    if (at < 0 || next.chunk.started()) {
      if (at >= 0) queue.splice(at, 1);
      active = undefined;
      return pump();
    }
    queue.splice(at, 1);
    const done = (): void => {
      if (active !== next) return;
      active = undefined;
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
  active = undefined;
  lastPress = -Infinity;
}
