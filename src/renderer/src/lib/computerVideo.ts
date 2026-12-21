import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { PreviewOptions, PreviewState } from "./computerPreview";
import type { ComputerEntry } from "./computerSessions";
import type { CursorShape, InputEvent } from "@server/shared/video/nsl1";
import type { Room } from "@server/shared/video/guestSize";
import { guestSizeAsk, type GuestSizeAsk, type GuestSizeSetting } from "./guestSize";
import { fitStage } from "./stageLayout";
import type { StreamReading } from "./video/messages";
import type { StreamHandle, StreamView } from "./video/streams";
import { REGROW_QUIET_MS, nextEdge, pixelRatioOf, videoEdge, videoSupported, watchPixelRatio } from "./video/support";
import { registry } from "./connection/registry";

/** Live `devicePixelRatio` of the window an element lives in, re-rendering when mounted or moved across 1× and Retina displays. */
export function usePixelRatio(
  ref?: RefObject<Element | null> | null,
  fallback?: RefObject<Element | null> | null,
  third?: RefObject<Element | null> | null,
  readyKey?: unknown,
): number {
  const [dpr, setDpr] = useState(() => pixelRatioOf(ref?.current ?? fallback?.current ?? third?.current));
  useEffect(() => {
    const el = ref?.current ?? fallback?.current ?? third?.current;
    const now = pixelRatioOf(el);
    setDpr((prev) => (prev === now ? prev : now));
    return watchPixelRatio(el, (next) => setDpr((prev) => (prev === next ? prev : next)));
  }, [ref, fallback, third, readyKey]);
  return dpr;
}

export type { GuestSizeSetting } from "./guestSize";

/**
 * A computer session as live video (docs/agents/live-video.md "The viewer"):
 * `video.open` on the session's host, the stream on its own socket, decoded
 * and drawn by the window's worker. It speaks the preview's own states, so
 * a place that shows the 4 fps picture shows video with nothing changed
 * around it. When there is no video to be had (the host refuses, this
 * machine cannot decode it, the stream kept dropping, the box's display went
 * to another page) it says it gave way, and the picture takes its place.
 *
 * The viewer's code is a chunk of its own, loaded when the first stream is
 * wanted.
 */

export interface VideoOptions extends PreviewOptions {
  /** this place is the thread on screen: it takes the box's one display from another page */
  take: boolean;
  /** he drives this page from this place: the stream is asked for as one his pointer and keys go down */
  drive?: boolean;
  /** measured height of the picture's own box (stage, pop-out, full window — never a taller parent panel) */
  boxHeight?: number;
  /** always-mounted element inside the target window, so pop-outs read their own display's DPR even before the box mounts */
  measure?: RefObject<Element | null>;
  /** the whole room its picture may fill; only the places that size the guest supply it */
  room?: Room;
  guestSize?: GuestSizeSetting;
  onReading?: (reading: StreamReading | null) => void;
}

/** His input into the page he drives, while a stream that takes it is live. */
export interface VideoDrive {
  send(event: InputEvent): void;
  paste(text: string): Promise<void>;
  /** the far clipboard's text after his copy there; null when it holds none */
  copy(): Promise<string | null>;
}

let loading: Promise<typeof import("./video/streams")> | null = null;
const loadStreams = (): Promise<typeof import("./video/streams")> => (loading ??= import("./video/streams"));

/** A chord pressed on the drive stream of a host's computer (`VideoStreams.press`); false when none is live here. */
export async function pressKeys(host: string, key: string, keys: readonly number[]): Promise<boolean> {
  const { videoStreams } = await loadStreams();
  return videoStreams.press(host, key, keys);
}

const starting = (prev: PreviewState): PreviewState =>
  (prev.status === "live" || prev.status === "starting") && prev.width && prev.height ? { status: "starting", width: prev.width, height: prev.height } : { status: "starting" };

/** A stream's view in the preview's words; null when the picture stands in for it. */
export function videoState(view: StreamView, app: string, window: string | null): PreviewState | null {
  if (view.status === "opening") return view.width && view.height ? { status: "starting", width: view.width, height: view.height } : { status: "starting" };
  if (view.status === "live") return { status: "live", app, window, width: view.width, height: view.height, drawn: true };
  // the display went elsewhere, or an act is held: the picture shows what there is
  if (view.face === "picture" || view.face === "kept") return null;
  if (view.face === "permission") return { status: "ended", reason: "permission" };
  if (view.face === "refused") return { status: "ended", reason: "refused", refused: view.reason };
  return { status: "ended", reason: view.retry ? "error" : "closed" };
}

export function useComputerVideo(entry: ComputerEntry, opts: VideoOptions): { state: PreviewState; gaveWay: boolean; retry: () => void; drive: VideoDrive | null; cursor: CursorShape | null } {
  const [state, setState] = useState<PreviewState>({ status: "starting" });
  const [gaveWay, setGaveWay] = useState(() => !videoSupported());
  const [attempt, setAttempt] = useState(0);
  const [cursor, setCursor] = useState<CursorShape | null>(null);
  const [edge, setEdge] = useState<number | null>(null);
  const onClick = useRef(opts.onClick);
  const onReading = useRef(opts.onReading);
  const handle = useRef<StreamHandle | null>(null);
  const handleOwner = useRef("");
  const size = useRef<{ owner: string; ask: GuestSizeAsk | null }>({ owner: "", ask: null });
  /** the canvas the stream is on now, and the undo */
  const shown = useRef<{ canvas: HTMLCanvasElement; off: () => void } | null>(null);
  const { canvas, box, take } = opts;
  const drive = !!opts.drive;
  const host = entry.previewHost;
  const key = entry.previewKey;
  const app = entry.row.apps[0]?.name ?? "";
  const window_ = entry.row.apps[0]?.window ?? null;
  const names = useRef({ app, window: window_ });
  // The state is its session's, as the preview's is: another session starts from nothing, and video is tried for it anew.
  const owner = `${host ?? ""}\n${key ?? ""}`;
  const [owned, setOwned] = useState(owner);
  if (owned !== owner) {
    setOwned(owner);
    setState({ status: "starting" });
    setCursor(null);
    setGaveWay(!videoSupported());
  }
  const wanted = opts.run && entry.previewable && !!host && !!key && app !== "";
  // A place that was hidden and is shown again asks for video again: the display may be free now.
  const [was, setWas] = useState(wanted);
  if (was !== wanted) {
    setWas(wanted);
    if (wanted && gaveWay && videoSupported()) setGaveWay(false);
  }
  const run = wanted && !gaveWay && edge !== null;

  useLayoutEffect(() => {
    onClick.current = opts.onClick;
    onReading.current = opts.onReading;
    names.current = { app, window: window_ };
    const ask = drive && opts.room ? guestSizeAsk(opts.room, box?.current ?? null, opts.guestSize) : null;
    size.current = { owner, ask };
    if (handleOwner.current === owner) handle.current?.setGuestSize(ask);
  });

  const dpr = usePixelRatio(opts.measure, box, canvas, opts.run && opts.boxWidth > 0);
  const lastDpr = useRef(dpr);
  const frameWidth = (state.status === "live" || state.status === "starting") && state.width ? state.width : 0;
  const frameHeight = (state.status === "live" || state.status === "starting") && state.height ? state.height : 0;

  // The edge follows the size shown, in the real device pixels of the window that shows it (including Retina DPR moves
  // and uncapped room fits once a frame is known so a growing window upgrades in one step without staying blurred past REGROW).
  // Height is only counted where `room` / `boxHeight` bounds the picture itself, and once the frame's shape is known
  // the long edge is the fitted picture's own width or height (so a landscape picture in a tall box never over-asks).
  useEffect(() => {
    if (opts.boxWidth <= 0) return;
    const roomW = opts.room && opts.room.width > 0 && opts.room.height > 0 ? opts.room.width : 0;
    const roomH = opts.room && opts.room.width > 0 && opts.room.height > 0 ? opts.room.height : 0;
    const fitted =
      roomW > 0 && frameWidth > 0 && frameHeight > 0
        ? fitStage({ width: roomW, height: roomH }, { width: frameWidth, height: frameHeight }, dpr, "screen")
        : null;
    const cssWidth = fitted ? fitted.width : opts.boxWidth;
    const cssHeight = fitted ? fitted.height : (opts.boxHeight ?? 0);
    const want = videoEdge(cssWidth, dpr, cssHeight);
    const dprChanged = lastDpr.current !== dpr;
    lastDpr.current = dpr;
    const next = dprChanged ? want : nextEdge(edge, want);
    if (edge === null || dprChanged) return setEdge(next);
    if (next === edge) return;
    const timer = setTimeout(() => setEdge(next), REGROW_QUIET_MS);
    return () => clearTimeout(timer);
  }, [dpr, edge, frameHeight, frameWidth, opts.boxHeight, opts.boxWidth, opts.room]);

  /** The stream is drawn on the canvas that is there now: it may mount after the stream opened, or be another one. */
  const sync = useCallback(() => {
    const el = canvas.current;
    const stream = handle.current;
    if (shown.current && (shown.current.canvas !== el || !stream)) {
      shown.current.off();
      shown.current = null;
    }
    if (el && stream && !shown.current) shown.current = { canvas: el, off: stream.show(el) };
  }, [canvas]);
  useEffect(sync);

  const wantRef = useRef({ edge: edge ?? 0, take, drive });
  wantRef.current = { edge: edge ?? 0, take, drive };

  useEffect(() => {
    if (!run || !host || !key || edge === null) return;
    let alive = true;
    let offs: (() => void)[] = [];
    setState(starting);
    void loadStreams().then(
      ({ videoStreams }) => {
        if (!alive) return;
        const stream = videoStreams.acquire(host, key, wantRef.current);
        handle.current = stream;
        handleOwner.current = owner;
        if (size.current.owner === owner) stream.setGuestSize(size.current.ask);
        const read = (): void => {
          const next = videoState(stream.view(), names.current.app, names.current.window);
          if (next) setState(next);
          else setGaveWay(true);
        };
        offs = [
          stream.subscribe(read),
          stream.onCount((frames, fps) => {
            if (!box?.current) return;
            box.current.dataset.frames = String(frames);
            box.current.dataset.fps = String(fps);
          }),
          stream.onReading((reading) => onReading.current?.(reading)),
          stream.onCursor(setCursor),
          stream.onClick((x, y) => onClick.current(x, y)),
        ];
        onReading.current?.(stream.reading());
        setCursor(stream.cursor());
        read();
        sync();
      },
      // the chunk would not load: the picture it is
      () => alive && setGaveWay(true),
    );
    return () => {
      alive = false;
      for (const off of offs) off();
      shown.current?.off();
      shown.current = null;
      handle.current?.release();
      handle.current = null;
      setCursor(null);
      onReading.current?.(null);
      setState((prev) => (prev.status === "live" ? starting(prev) : prev));
    };
  }, [attempt, box, host, key, owner, run, sync]);

  // Update drive, edge, and take on the existing handle without releasing the stream (avoids lingerOf=0 teardown and canvas flicker).
  useEffect(() => {
    if (!run || edge === null || handleOwner.current !== owner || !handle.current) return;
    handle.current.update({ edge, take, drive });
    // `useLayoutEffect` ran before `update()`, so re-apply any pending guest-size ask now that `drive` is active on the handle.
    if (drive && size.current.owner === owner && size.current.ask) handle.current.setGuestSize(size.current.ask);
    if (!drive) setCursor(null);
  }, [drive, edge, owner, run, take]);

  const driving = useMemo<VideoDrive>(
    () => ({ send: (event) => handle.current?.input(event), paste: async (text) => handle.current?.paste(text), copy: async () => (await handle.current?.copy()) ?? null }),
    [],
  );

  const retry = useCallback(() => {
    handle.current?.retry();
    setAttempt((n) => n + 1);
  }, []);

  // The host's link came back (a box restart, his link to it cut and mended): a stream that gave way to the picture
  // or ended while it was gone is asked for again, as if the place were shown again.
  const settled = useRef({ gaveWay, ended: false });
  useLayoutEffect(() => {
    settled.current = { gaveWay, ended: state.status === "ended" };
  });
  useEffect(() => {
    if (!host) return;
    return registry.link(host)?.onOpen(() => {
      if (!settled.current.gaveWay && !settled.current.ended) return;
      if (videoSupported()) setGaveWay(false);
      retry();
    });
  }, [host, retry]);
  return { state, gaveWay, retry, cursor, drive: drive && run && state.status === "live" ? driving : null };
}
