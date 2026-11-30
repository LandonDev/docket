import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { assetHref } from "../lib/nativeWeb";
import { basename, fileMedia, gitFileMedia, type FileMedia } from "../lib/fs";
import { watchFile } from "../lib/fileWatch";
import { hostOfCwd } from "../lib/tcserver/projects";
import { displayPath } from "../lib/paths";
import { missingFileText } from "../lib/openFailure";
import { registry } from "../lib/connection";
import { cn } from "../lib/cn";
import { BusyLabel, Button } from "../components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { Bone } from "../components/bones";
import { ToggleGroup, ToggleGroupItem } from "../components/ui/toggle-group";
import { FileHeader, fileFolder } from "./FileHeader";

/**
 * Images, video and audio in the file pane. `MediaGate` asks main whether a
 * path is media before the text editor ever opens it: a media file renders
 * here, anything else falls through to the editor the pane chose. The bytes
 * come over `tempcode-asset://file/<token>/…` (streamed, Range-aware), never
 * through the WebSocket, so a large video scrubs and a large image decodes
 * only once it is on screen. `environmentId` is the host the file lives on
 * (a tab opened from a box thread's transcript names the box); without it
 * the catalog decides from the path. The URL the host mints names that
 * host, and the asset handler fetches a foreign host's bytes over the peer
 * link (src/main/assets.ts).
 */

type MediaState =
  | { status: "pending" }
  | { status: "none" }
  | { status: "media"; media: FileMedia; failure?: MediaFailure; attempt: number };

/** Why an element could not use its bytes, as the host answers when asked again. */
export type MediaFailure = "missing" | "unreachable" | "unsupported";

/**
 * The next state once the host answers (`answer` undefined: the ask was
 * refused). A media tab stays a media tab once it is one: a file that left
 * or a host out of reach is its failure, with Retry, never the editor. After
 * an element error the same URL means the bytes are there and the element
 * cannot use them; a new URL (a fresh token) is tried at once.
 */
export function nextMediaState(
  prev: MediaState,
  answer: FileMedia | null | undefined,
  why: "watch" | "retry" | "error",
  remote: boolean,
): MediaState {
  if (prev.status !== "media") return answer ? { status: "media", media: answer, attempt: 0 } : { status: "none" };
  if (answer === null) return { ...prev, failure: "missing" };
  if (answer === undefined) return { ...prev, failure: remote ? "unreachable" : "missing" };
  if (why === "error" && answer.url === prev.media.url) return { ...prev, failure: "unsupported" };
  return { status: "media", media: answer, attempt: why === "watch" ? prev.attempt : prev.attempt + 1 };
}

/**
 * The file's media facts. `reload` asks the host again (Retry); `failed` is
 * an element's error, answered by asking again too.
 */
export function useFileMedia(
  path: string,
  environmentId?: string,
): { state: MediaState; reload: () => Promise<void>; failed: () => void } {
  const [state, setState] = useState<MediaState>({ status: "pending" });
  const ask = useRef<(why: "watch" | "retry" | "error") => Promise<void>>(async () => {});
  useEffect(() => {
    let cancelled = false;
    setState({ status: "pending" });
    const host = environmentId ?? hostOfCwd(path);
    const remote = hostNameOf(host) !== null;
    const load = (why: "watch" | "retry" | "error"): Promise<void> =>
      fileMedia(host, path).then(
        (media) => {
          if (!cancelled) setState((prev) => nextMediaState(prev, media, why, remote));
        },
        () => {
          if (!cancelled) setState((prev) => nextMediaState(prev, undefined, why, remote));
        },
      );
    ask.current = load;
    void load("watch");
    // A rewritten image (an agent regenerating a screenshot) gets a fresh
    // URL: the mtime rides in the query, so the element fetches again.
    const unwatch = watchFile(path, () => void load("watch"), host);
    return () => {
      cancelled = true;
      unwatch();
    };
  }, [path, environmentId]);
  const reload = useCallback(() => ask.current("retry"), []);
  const failed = useCallback(() => void ask.current("error"), []);
  return { state, reload, failed };
}

/** What the working file's body needs from the gate: the host's name (null here), its failure, Retry. */
type MediaHost = { hostName: string | null; failure?: MediaFailure; attempt?: number; onReload?: () => void | Promise<void>; onFailed?: () => void };
const MediaHostContext = createContext<MediaHost>({ hostName: null });

function hostNameOf(host: string): string | null {
  return host === registry.primaryEnvironmentId ? null : (registry.environment(host)?.name ?? "that host");
}

export function MediaGate({
  path,
  cwd,
  environmentId,
  active,
  original,
  children,
}: {
  path: string;
  cwd: string;
  /** The host the file is read from; absent, the catalog decides from the path. */
  environmentId?: string;
  active: boolean;
  /** The git side of a review tab, resolved by the caller once this is media. */
  original?: (media: FileMedia) => ReactNode;
  children: () => ReactNode;
}) {
  const { state, reload, failed } = useFileMedia(path, environmentId);
  if (state.status === "pending") return null;
  if (state.status === "none") return <>{children()}</>;
  const host: MediaHost = {
    hostName: hostNameOf(environmentId ?? hostOfCwd(path)),
    failure: state.failure,
    attempt: state.attempt,
    onReload: reload,
    onFailed: failed,
  };
  if (original) return <MediaHostContext.Provider value={host}>{original(state.media)}</MediaHostContext.Provider>;
  return <MediaViewer path={path} cwd={cwd} media={state.media} active={active} {...host} />;
}

/**
 * A review tab on a media file: the git side (the index, or `base`) beside
 * the working file. Until git answers, the working file alone; when git has
 * no original (an untracked file) it stays that way.
 */
export function MediaReview({
  path,
  cwd,
  environmentId,
  media,
  active,
  base,
}: {
  path: string;
  cwd: string;
  environmentId?: string;
  media: FileMedia;
  active: boolean;
  base?: string;
}) {
  const host = useContext(MediaHostContext);
  const [original, setOriginal] = useState<FileMedia | null>(null);
  useEffect(() => {
    let cancelled = false;
    const relative = displayPath(path, cwd);
    if (!relative || relative === path) return;
    gitFileMedia(environmentId ?? hostOfCwd(path), cwd, relative, base)
      .then((sides) => {
        if (!cancelled) setOriginal(sides.original);
      })
      .catch(() => {
        if (!cancelled) setOriginal(null);
      });
    return () => {
      cancelled = true;
    };
  }, [path, cwd, environmentId, base, media.url]);
  return <MediaViewer path={path} cwd={cwd} media={media} active={active} original={original} {...host} />;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

type Dims = { width: number; height: number } | null;

/** The facts the header and the review captions show, each its own span. */
export function mediaFacts(d: Dims, m: FileMedia): string[] {
  return d && m.kind !== "audio" ? [`${d.width} × ${d.height}`, formatBytes(m.size)] : [formatBytes(m.size)];
}

/** The facts as one comma sentence ("320 × 200, 2.0 KB"), led by `lead` in medium weight where a side names
 *  itself ("Before, 320 × 200, 1.0 KB"): never facts set apart by space alone (DESIGN "Typography"). */
function Facts({ facts, lead }: { facts: string[]; lead?: string }) {
  const parts = lead ? [lead, ...facts] : facts;
  return (
    <span data-media-facts className="flex shrink-0 items-center gap-1 tabular-nums text-muted-foreground [&>span:not(:last-child)]:after:content-[',']">
      {parts.map((part, i) => (
        <span key={part} className={i === 0 && lead ? "font-medium" : undefined}>
          {part}
        </span>
      ))}
    </span>
  );
}

/** The toggle keeps the pane's focus where it was: a click never takes it. */
const keepFocus = (event: MouseEvent) => event.preventDefault();

export function MediaViewer({
  path,
  cwd,
  media,
  active,
  original,
  hostName = null,
  failure,
  attempt = 0,
  onReload,
  onFailed,
  initial,
}: {
  path: string;
  cwd: string;
  media: FileMedia;
  active: boolean;
  /** When set, the review view: `original` on the left, the working file on the right. */
  original?: FileMedia | null;
  /** The host the file lives on, null for this machine: a failure names it. */
  hostName?: string | null;
  /** Why the working file cannot show, as the host answered. */
  failure?: MediaFailure;
  /** Bumped by each Retry, so the element loads again even at the same URL. */
  attempt?: number;
  /** Ask the host again; absent, a failure offers no Retry. */
  onReload?: () => void | Promise<void>;
  /** The working file's element failed: ask the host why. */
  onFailed?: () => void;
  /** The size to open at; the fixtures render it statically. */
  initial?: { fit?: boolean };
}) {
  const name = basename(path);
  const [dims, setDims] = useState<Dims>(null);
  const [oldDims, setOldDims] = useState<Dims>(null);
  const [fit, setFit] = useState(initial?.fit ?? true);
  const toggleFit = useCallback(() => setFit((f) => !f), []);
  // The git side has no host to ask: a blob that will not show is its format.
  const [beforeFailed, setBeforeFailed] = useState<string | null>(null);
  const body = { name, fit, hostName, onReload, onToggleFit: toggleFit };
  const after = { failure, onError: () => (onFailed ? onFailed() : undefined) };

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col bg-background">
      <FileHeader folder={fileFolder(path, cwd)}>
        {/* A file that failed shows no size and no size switch: neither has anything to act on. */}
        {original || failure ? null : <Facts facts={mediaFacts(dims, media)} />}
        {media.kind === "image" && !failure ? (
          <ToggleGroup
            size="sm"
            spacing={0}
            aria-label="Image size"
            value={[fit ? "fit" : "actual"]}
            onValueChange={(value) => {
              const next = value[0];
              if (next) setFit(next === "fit");
            }}
          >
            <ToggleGroupItem value="fit" className="text-xs" onMouseDown={keepFocus}>
              Fit
            </ToggleGroupItem>
            <ToggleGroupItem value="actual" className="text-xs" onMouseDown={keepFocus}>
              100%
            </ToggleGroupItem>
          </ToggleGroup>
        ) : null}
      </FileHeader>
      {original ? (
        <div className="flex min-h-0 flex-1">
          <ReviewSide label="Before" facts={mediaFacts(oldDims, original)} className="border-r border-border">
            <MediaBody
              key={original.url}
              media={original}
              active={false}
              onDims={setOldDims}
              failure={beforeFailed === original.url ? "unsupported" : undefined}
              onError={() => setBeforeFailed(original.url)}
              {...body}
            />
          </ReviewSide>
          <ReviewSide label="After" facts={mediaFacts(dims, media)}>
            <MediaBody key={`${media.url}#${attempt}`} media={media} active={active} onDims={setDims} {...after} {...body} />
          </ReviewSide>
        </div>
      ) : (
        <div className="min-h-0 flex-1">
          <MediaBody key={`${media.url}#${attempt}`} media={media} active={active} onDims={setDims} {...after} {...body} />
        </div>
      )}
    </div>
  );
}

function ReviewSide({
  label,
  facts,
  className,
  children,
}: {
  label: string;
  facts: string[];
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={label} className={cn("flex min-w-0 flex-1 flex-col", className)}>
      <div className="flex h-8 shrink-0 items-center px-3 text-xs">
        <Facts lead={label} facts={facts} />
      </div>
      <div className="min-h-0 flex-1">{children}</div>
    </section>
  );
}

/** The hairline on the media's own edge pixels: no wash, no radius. */
const OUTLINE = "outline outline-1 -outline-offset-1 outline-image-outline";
const FOCUS_RING = "focus-ring";

function MediaBody({
  media,
  name,
  fit,
  active,
  hostName,
  onReload,
  onToggleFit,
  onDims,
  failure,
  onError,
}: {
  media: FileMedia;
  name: string;
  fit: boolean;
  active: boolean;
  hostName: string | null;
  onReload?: () => void | Promise<void>;
  onToggleFit: () => void;
  onDims: (d: Dims) => void;
  failure?: MediaFailure;
  onError: () => void;
}) {
  // Keyed by the URL and the retry: a rewritten file or a Retry mounts afresh, its loading line with it.
  const [loaded, setLoaded] = useState(false);
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);

  // Space and the arrow keys drive the native controls when the element has
  // focus; give it focus with the tab so playback is one keypress away.
  useEffect(() => {
    if (active && media.kind !== "image") ref.current?.focus({ preventScroll: true });
  }, [active, media.kind]);

  if (failure) return <FailureState failure={failure} media={media} name={name} hostName={hostName} onReload={onReload} />;

  if (media.kind === "image") {
    const onLoad = (e: SyntheticEvent<HTMLImageElement>) => {
      setLoaded(true);
      onDims({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight });
    };
    return (
      <div
        className={cn("relative h-full min-h-0 overflow-auto bg-media-ground", !fit && FOCUS_RING)}
        tabIndex={fit ? undefined : 0}
        aria-label={fit ? undefined : `${name} at actual size`}
      >
        <div
          className={fit ? "grid h-full place-items-center p-4" : "grid min-h-full w-max min-w-full place-items-center p-4"}
        >
          <img
            src={assetHref(media.url)}
            alt={name}
            draggable={false}
            loading="lazy"
            decoding="async"
            onLoad={onLoad}
            onError={onError}
            // One switch per click: a double-click is one gesture, not two.
            onClick={(e) => {
              if (e.detail <= 1) onToggleFit();
            }}
            className={cn(
              OUTLINE,
              fit ? "max-h-full max-w-full cursor-zoom-in object-contain" : "max-w-none cursor-zoom-out",
              !loaded && "invisible",
            )}
          />
        </div>
        {loaded ? null : <ImageBones />}
      </div>
    );
  }

  if (media.kind === "video") {
    return (
      <div className="grid h-full min-h-0 place-items-center bg-media-ground p-4">
        <video
          ref={ref}
          src={assetHref(media.url)}
          aria-label={name}
          controls
          preload="metadata"
          tabIndex={0}
          onLoadedMetadata={(e) => onDims({ width: e.currentTarget.videoWidth, height: e.currentTarget.videoHeight })}
          onError={onError}
          className={cn("max-h-full max-w-full", OUTLINE, FOCUS_RING)}
        />
      </div>
    );
  }

  return (
    <div className="grid h-full min-h-0 place-items-center p-4">
      <audio
        ref={ref}
        src={assetHref(media.url)}
        aria-label={name}
        controls
        preload="metadata"
        tabIndex={0}
        onError={onError}
        className={cn("w-full max-w-md rounded-full", FOCUS_RING)}
      />
    </div>
  );
}

/** An image's load is a load, so a picture's bone in the box it will fit into, never a spinner with a word (DESIGN "Loading and
 *  empty states"). Fades in only after --dur-slow, so an image that decodes at once never shows it. */
function ImageBones() {
  return (
    <div
      role="status"
      aria-label="Loading image"
      data-image-bones
      // The image is in the page already, decoding unseen, so its wait is one bone over its box, on the media ground's stage.
      data-bones-on="stage"
      className="pointer-events-none absolute inset-4 animate-in fade-in fill-mode-both duration-(--dur-base) [--tw-animation-delay:var(--dur-slow)]"
    >
      <Bone className="size-full rounded-none" />
    </div>
  );
}

function FailureState({
  failure,
  media,
  name,
  hostName,
  onReload,
}: {
  failure: MediaFailure;
  media: FileMedia;
  name: string;
  hostName: string | null;
  onReload?: () => void | Promise<void>;
}) {
  // The pressed Retry spins until the host answers: the line stays, then gives way to the file or a new cause.
  const [busy, setBusy] = useState(false);
  const [title, line] =
    failure === "missing"
      ? [`Couldn't open ${name}`, missingFileText(hostName)]
      : failure === "unreachable"
        ? [`Couldn't open ${name}`, `${hostName ?? "The computer"} did not answer.`]
        : media.kind === "image"
          ? [`Can't show ${name}`, `This ${media.mime.replace(/^image\//, "").toUpperCase()} image isn't supported here.`]
          : [`Can't play ${name}`, `This ${media.kind === "audio" ? "audio file" : "video"} can't play here.`];
  // A retry can bring a file or a host back, never a codec.
  const retry = failure !== "unsupported" && onReload;
  return (
    <Empty className="h-full">
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{line}</EmptyDescription>
      </EmptyHeader>
      {retry ? (
        <EmptyContent>
          <Button
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void Promise.resolve(retry()).finally(() => setBusy(false));
            }}
          >
            <BusyLabel busy={busy} label="Retry" />
          </Button>
        </EmptyContent>
      ) : null}
    </Empty>
  );
}
