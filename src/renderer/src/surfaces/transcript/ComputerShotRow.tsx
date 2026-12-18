import { useEffect, useRef, useState } from "react";
import { hostWords } from "@shared/hostState";
import { Bone, Region } from "../../components/bones";
import { BusyLabel, Button } from "../../components/ui/button";
import { openLightbox, type LightboxItem } from "../../chrome/lightboxStore";
import { cn } from "../../lib/cn";
import { LOCAL_ENVIRONMENT_ID, registry } from "../../lib/connection";
import { dropFarMedia, farMediaUrl, reachedThroughBox } from "../../lib/farMedia";
import { fileMedia, type FileMedia } from "../../lib/fs";
import { useHostState } from "../../lib/hostState";
import { assetHref } from "../../lib/nativeWeb";
import type { Block } from "../../lib/session";
import type { ApprovalDecision } from "../../lib/harness";
import type { OpenFileFn } from "../../lib/search";
import { computerShotsOf, type ComputerShot } from "../computerShots";
import { ToolCall } from "./ToolCall";

/**
 * A computer call that returned a picture the model asked for (docs/DESIGN.md
 * "The transcript"): its action line as a lone step draws it, then 8px under
 * it the picture, read through `fs.media` from the thread's own host (a far computer's bytes over this window's own
 * lane, lib/farMedia.ts). One
 * picture takes the column's width and its own shape, at most 320px tall;
 * two to four sit in one line 8px apart, each at most 240px tall. The shape
 * is set from the shot line before a byte arrives, so the row's height is
 * right from its first frame. A click opens the lightbox on the call's
 * pictures, from the one clicked.
 */

const ONE_MAX = 320;
const SEVERAL_MAX = 240;
/** What one line holds; the result attaches at most this many (MAX_IMAGE_PARTS). */
const LINE_MAX = 4;

/** `missing`: its host answered that it has no such picture. `failed`: the read itself did not answer (the host out
 *  of reach, a dropped call): nothing is known of the picture, and `retry` asks again; `retrying` while it does.
 *  `away`: the host cannot answer now (offline, asleep, signed out), said as its sentence ("Mac mini is offline"),
 *  in place of a Retry that cannot work; the picture is read again when it is back. */
export type ShotMedia =
  | { status: "pending" }
  /** `fail`: the image itself did not load (the host answered, then dropped): the picture becomes a failed read. */
  | { status: "ready"; url: string; fail?: () => void }
  | { status: "missing" }
  | { status: "failed"; retry: () => void; retrying?: boolean; away?: string | null };

/** What a picture's host answers: the picture, none (it no longer has it), or no answer at all (`failed`). */
type ShotRead = { status: "ready"; url: string } | { status: "missing" } | { status: "failed" };

/**
 * Whether a picture's image is in and can be drawn. A read is ready only then, so the Region's one bone covers the
 * address and the bytes both, with its 150 ms hold, its reveal and reduced motion (DESIGN "Loading and empty
 * states"): no second bone, no blank frame between the two. An engine with no `decode` (a test's DOM) cannot say,
 * and the image itself reports a failure there (`ShotImage`'s `onError`).
 */
function imageDecodes(url: string): Promise<boolean> {
  if (typeof Image === "undefined") return Promise.resolve(true);
  const image = new Image();
  image.src = url;
  if (typeof image.decode !== "function") return Promise.resolve(true);
  return image.decode().then(
    () => true,
    () => false,
  );
}

/** A far picture's bytes over this window's own lane; a held one that no longer loads is read once more. */
async function readOverLane(host: string, m: FileMedia): Promise<ShotRead> {
  for (let tries = 0; tries < 2; tries++) {
    const url = await farMediaUrl(host, m).catch(() => null);
    if (!url) return { status: "failed" };
    if (await imageDecodes(url)) return { status: "ready", url };
    dropFarMedia(host, m);
  }
  return { status: "failed" };
}

function readShot(host: string, path: string): Promise<ShotRead> {
  return fileMedia(host, path).then(
    async (m): Promise<ShotRead> => {
      if (!m || m.kind !== "image") return { status: "missing" };
      // A computer this window reaches through the box: its address is one this window's main process has no link
      // to fetch (lib/farMedia.ts), so the bytes come over the lane that answered.
      if (reachedThroughBox(host)) return readOverLane(host, m);
      const url = assetHref(m.url);
      if (await imageDecodes(url)) return { status: "ready", url };
      // The host answered with the address and the image never came: a failed read, never a blank frame. A far
      // host's may still come over the lane (its link from this window's main process is down while the lane is up).
      return host === registry.primaryEnvironmentId || host === LOCAL_ENVIRONMENT_ID ? { status: "failed" } : readOverLane(host, m);
    },
    // A read that did not answer is not a picture that is gone: say so, with the way to ask again.
    (): ShotRead => ({ status: "failed" }),
  );
}

/** The host's sentence while it cannot answer at all (DESIGN "A computer's state"); null while a read may work. */
function awaySentence(state: ReturnType<typeof useHostState>): string | null {
  if (!state || state.own) return null;
  const { is } = state.link;
  return is === "offline" || is === "asleep" || is === "refused" ? hostWords(state).sentence : null;
}

const NO_READS: Readonly<Record<string, ShotRead>> = {};

/**
 * Each picture of a line as its host answers, read once a picture; `retry` asks every failed one again. A failed
 * picture stays failed while it is asked again (`retrying`), and each lands as its own answer comes: a picture that
 * is ready is drawn at once, beside the line for those still out, whose one Retry spins until the last answers. The
 * pictures that did load stay as they are.
 */
export function useShotsMedia(
  host: string,
  paths: readonly string[],
  known?: Readonly<Record<string, ShotMedia>>,
): { media: (path: string) => ShotMedia; failed: readonly string[]; retry: () => void; retrying: boolean; away: string | null } {
  const key = paths.join("\n");
  // What the caller already holds is never asked for; the effect keys on which paths those are, not on the object.
  const knownKey = paths.filter((path) => known?.[path]).join("\n");
  // Which read cycle the answers are for. Each cycle (a mount, a change of host or pictures) holds a token of its
  // own, and an answer or a Retry's end is written only where the state still holds that token: an answer that
  // lands after the line changed is dropped, and so is one from an earlier cycle for the same pictures (a thread
  // that moved hosts and came back). State alone, no ref read while rendering.
  const set = `${host}\n${key}\n\n${knownKey}`;
  const [held, setHeld] = useState<{ set: string; cycle: object; reads: Readonly<Record<string, ShotRead>> }>(() => ({ set, cycle: {}, reads: {} }));
  const [askingIn, setAskingIn] = useState<object | null>(null);
  const reads = held.set === set ? held.reads : NO_READS;
  const asking = held.set === set && askingIn === held.cycle;
  const publish = (cycle: object, path: string, read: ShotRead): void => setHeld((was) => (was.cycle === cycle ? { ...was, reads: { ...was.reads, [path]: read } } : was));
  useEffect(() => {
    const cycle = {};
    setHeld({ set, cycle, reads: {} });
    setAskingIn(null);
    const have = new Set(knownKey ? knownKey.split("\n") : []);
    for (const path of key ? key.split("\n") : []) {
      if (have.has(path)) continue;
      void readShot(host, path).then((read) => setHeld((was) => (was.cycle === cycle ? { ...was, reads: { ...was.reads, [path]: read } } : was)));
    }
  }, [host, key, knownKey, set]);
  // A picture the caller held as ready whose image did not load: failed until its Retry.
  const [broken, setBroken] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => setBroken(new Set()), [host, key]);
  const given = (path: string): ShotMedia | undefined => (broken.has(path) ? undefined : known?.[path]);
  /** The image of a picture the host answered for did not load: it is a failed read, asked again by the one Retry. */
  const fail = (path: string): void => {
    if (known?.[path]) setBroken((was) => new Set(was).add(path));
    else publish(held.cycle, path, { status: "failed" });
  };
  const retrying = asking || paths.some((path) => {
    const m = given(path);
    return m?.status === "failed" && !!m.retrying;
  });
  const retry = (): void => {
    if (retrying) return;
    // A held picture whose image broke is drawn again from what the caller holds.
    if (paths.some((path) => broken.has(path))) setBroken(new Set());
    const asked = paths.filter((path) => !known?.[path] && reads[path]?.status === "failed");
    for (const path of paths) {
      const m = given(path);
      if (m?.status === "failed") m.retry();
    }
    if (asked.length === 0) return;
    const cycle = held.cycle;
    setAskingIn(cycle);
    // Each answer is published as it lands (a region lands as soon as its own read answers); a picture that fails
    // again changes nothing until the last is in, so the line and its spinning Retry stay put.
    void Promise.all(
      asked.map((path) =>
        readShot(host, path).then((read) => {
          if (read.status !== "failed") publish(cycle, path, read);
        }),
      ),
    ).then(() => setAskingIn((was) => (was === cycle ? null : was)));
  };
  const away = awaySentence(useHostState(host));
  const media = (path: string): ShotMedia => {
    if (broken.has(path)) return { status: "failed", retry, retrying, away };
    const m = given(path);
    if (m) return m.status === "failed" ? { ...m, retry, retrying, away } : m.status === "ready" ? { ...m, fail: () => fail(path) } : m;
    const read = reads[path];
    if (!read) return { status: "pending" };
    if (read.status === "ready") return { ...read, fail: () => fail(path) };
    return read.status === "failed" ? { status: "failed", retry, retrying, away } : read;
  };
  const failed = paths.filter((path) => media(path).status === "failed");
  // The host came back: what failed while it was away is asked again, unpressed, once.
  const latestRetry = useRef(retry);
  useEffect(() => {
    latestRetry.current = retry;
  });
  const [wasAway, setWasAway] = useState(false);
  useEffect(() => {
    if (away) setWasAway(true);
    else if (wasAway) {
      setWasAway(false);
      latestRetry.current();
    }
  }, [away, wasAway]);
  return { media, failed, retry, retrying, away };
}

/** One picture as its host answers (the code dialog's window). */
export function useShotMedia(host: string, path: string, known?: ShotMedia): ShotMedia {
  return useShotsMedia(host, [path], known ? { [path]: known } : undefined).media(path);
}

/**
 * A picture's image. What the hook read is drawn only once its image has decoded (`readShot`), so it lands whole
 * over the Region's bone; an image that dies later (the address dropped) is the picture's failed read (`fail`),
 * which the one Retry asks again. Never lazy: its bytes are in before it is drawn, and a lazy image can wait a frame
 * on its visibility check, an empty outline just after the bone leaves.
 */
export function ShotImage({ media }: { media: Extract<ShotMedia, { status: "ready" }> }) {
  return (
    <img
      src={media.url}
      alt=""
      decoding="async"
      draggable={false}
      onError={() => media.fail?.()}
      className="block size-full rounded-lg object-contain outline outline-1 -outline-offset-1 outline-image-outline"
    />
  );
}

/**
 * Pictures whose read did not answer: one red line with Retry (DESIGN "Loading and empty states"), however many of
 * a line failed, so the same words are never said twice. The Retry pressed spins until every picture it asked for
 * answers, and the line stays while it does. While their host cannot answer at all (`away`), its sentence stands in
 * the line's place, muted, with no Retry: asking again could not work, and they are read again when it is back.
 */
export function PictureReadFailed({ retry, retrying = false, count = 1, away }: { retry: () => void; retrying?: boolean; count?: number; away?: string | null }) {
  if (away) {
    return (
      <p data-slot="computer-shot-away" className="min-w-0 text-xs text-muted-foreground">
        {away}
      </p>
    );
  }
  return (
    <p data-slot="computer-shot-failed" className="flex min-w-0 items-center gap-2 text-xs">
      <span role="alert" className="min-w-0 text-destructive">
        {count > 1 ? "Couldn't load these pictures" : "Couldn't load this picture"}
      </span>
      <Button variant="ghost" size="xs" className="shrink-0" aria-busy={retrying || undefined} onClick={retry}>
        <BusyLabel busy={retrying} label="Retry" />
      </Button>
    </p>
  );
}

const hostNameOf = (host: string): string | null => (host === registry.primaryEnvironmentId ? null : (registry.environment(host)?.name ?? "that host"));

/** A picture its host no longer has, said as the picture: "The Mac no longer has this picture", no path and no file. */
export function pictureGoneText(hostName: string | null): string {
  const who = hostName ?? "This computer";
  return `${who.charAt(0).toUpperCase()}${who.slice(1)} no longer has this picture`;
}

function Picture({
  shot,
  host,
  max,
  share,
  media,
  onOpen,
}: {
  shot: ComputerShot;
  host: string;
  max: number;
  /** one of several in a line: an equal share of it */
  share: boolean;
  media: ShotMedia;
  onOpen: (from: DOMRect, url: string | null) => void;
}) {
  const box = useRef<HTMLButtonElement>(null);
  const aspect = shot.width / shot.height;
  // A failed read is the row's one line (ComputerShotRow), never a line in each picture's place.
  if (media.status === "failed") return null;
  if (media.status === "missing") {
    return (
      <p data-slot="computer-shot-missing" className="min-w-0 text-xs text-muted-foreground">
        {pictureGoneText(hostNameOf(host))}
      </p>
    );
  }
  return (
    <button
      ref={box}
      type="button"
      aria-label={shot.label}
      data-slot="computer-shot"
      onClick={() => box.current && onOpen(box.current.getBoundingClientRect(), media.status === "ready" ? media.url : null)}
      className={cn("relative block min-w-0 cursor-zoom-in overflow-hidden rounded-lg", share ? "flex-1" : "w-full")}
      style={{ aspectRatio: `${shot.width} / ${shot.height}`, maxWidth: `${Math.round(max * aspect)}px` }}
    >
      <Region loading={media.status !== "ready"} label="" bones={<Bone className="size-full rounded-lg" />} className="absolute inset-0">
        {media.status === "ready" ? <ShotImage media={media} /> : null}
      </Region>
    </button>
  );
}

export function ComputerShotRow({
  block,
  host,
  cwd,
  onApproval,
  onOpenFile,
  onOpenDiff,
  media,
}: {
  block: Block;
  host: string;
  /** What each picture's host already said, by path (a fixture's still pictures); else fs.media asks. */
  media?: Readonly<Record<string, ShotMedia>>;
  cwd?: string;
  onApproval?: (requestId: string | number, decision: ApprovalDecision) => void;
  onOpenFile?: OpenFileFn;
  onOpenDiff?: (path: string) => void;
}) {
  const shots = computerShotsOf(block).slice(0, LINE_MAX);
  const reads = useShotsMedia(host, shots.map((shot) => shot.path), media);
  const urls = useRef(new Map<string, string>());
  const several = shots.length > 1;
  const open = (index: number, from: DOMRect, url: string | null): void => {
    if (url) urls.current.set(shots[index].path, url);
    const items: LightboxItem[] = shots.map((s) => {
      const src = urls.current.get(s.path);
      return src ? { environmentId: host, name: s.label, src } : { environmentId: host, name: s.label, path: s.path };
    });
    openLightbox(items, index, from);
  };
  return (
    <div data-slot="computer-shot-row" className="min-w-0">
      <ToolCall block={block} cwd={cwd} onApproval={onApproval} onOpenFile={onOpenFile} onOpenDiff={onOpenDiff} />
      {reads.failed.length < shots.length ? (
        <div className="mt-2 flex min-w-0 items-start gap-2">
          {shots.map((shot, i) => (
            <Picture
              key={shot.path}
              shot={shot}
              host={host}
              max={several ? SEVERAL_MAX : ONE_MAX}
              share={several}
              media={reads.media(shot.path)}
              onOpen={(from, url) => open(i, from, url)}
            />
          ))}
        </div>
      ) : null}
      {/* However many of the line failed, one line under it says so, with one Retry for them all. */}
      {reads.failed.length ? (
        <div className="mt-2 min-w-0">
          <PictureReadFailed retry={reads.retry} retrying={reads.retrying} count={reads.failed.length} away={reads.away} />
        </div>
      ) : null}
    </div>
  );
}
