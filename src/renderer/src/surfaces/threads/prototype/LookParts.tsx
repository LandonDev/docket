import { useEffect, useState, type ReactNode } from "react";
import { pickOf, type Look, type LookPick } from "@shared/looks";
import { ExternalLink } from "../../../chrome/icons";
import { HeldTip } from "../../../components/heldTip";
import { Tip, TruncateTip } from "../../../components/tip";
import { BusyLabel, Button } from "../../../components/ui/button";
import { ROW_OPEN } from "../../../components/ui/press";
import { cn } from "../../../lib/cn";
import { openUrl } from "../../../lib/devPorts";
import { useSessionChrome } from "../../../lib/tcserver/store";
import { lookReachable, onLoopback, useLookImage, useLookOpenUrl } from "../../../lib/looks";
import { LOOK_OUTLINE, LookImageBox } from "./LookPicture";

/**
 * The parts every place a look is drawn shares (docs/LAYOUT.md "Prototype"):
 * its frame, its caption with Build this, and Open live. The thread's board,
 * the stage and the Prototypes place draw a look with these, so a look reads
 * and acts the same wherever he meets it.
 */

/** What a look's row of presses needs from the view. */
export type LookActions = {
  environmentId: string;
  /** The looks' thread: a live address opens only at its own dev server. */
  sessionId: string;
  /** The look whose build is starting now. */
  building: string | null;
  /** His picks: the looks built, each with its build. */
  picks: readonly LookPick[];
  mayBuild: boolean;
  held: string | null;
  onBuild: (look: Look) => void;
  onOpenBuild?: (threadId: string) => void;
};

/** The picture's box: the stage the look sits on, with the image's edge. A picked look's is the selection's edge (accent), a 2px gap out. */
export const frameClass = (picked: boolean): string =>
  cn("overflow-hidden rounded-lg bg-(--stage)", picked ? "outline outline-2 outline-offset-2 outline-accent" : LOOK_OUTLINE);

/** The shape a frame takes before it knows its picture's. */
const FRAME_RATIO = 16 / 10;

/**
 * The look's picture, and a press on it where the caller gives one (the
 * grid's puts the look on the stage, the stage's opens the picture whole).
 * A picture that is gone or was no picture takes no press. A look that only
 * runs live has no picture to draw: its frame says so in one muted line,
 * and still takes the grid's press. In the grid the frame is the box its
 * tile gives it, the picture whole inside. `hug` makes the frame the
 * picture's own shape, as large as its place allows and never larger than
 * the picture: the edge sits on the picture, and two looks start on one
 * line. The shape is the host's word (`width`, `height`), else the
 * picture's once drawn. `children` lie over the picture (a note's pins).
 */
export function LookFrame({
  look,
  environmentId,
  picked,
  hug = false,
  onOpen,
  openLabel,
  zoom = false,
  foot,
  className,
  children,
}: {
  look: Look;
  environmentId: string;
  picked: boolean;
  hug?: boolean;
  /** The press on the picture; absent, the picture takes none. */
  onOpen?: (from: DOMRect) => void;
  openLabel?: string;
  /** The press opens the picture whole (the lightbox): the pointer says so. */
  zoom?: boolean;
  /** With `hug`: one line right under the frame (why a look is not running live), whose 24px the frame leaves it. */
  foot?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  const [drawn, setDrawn] = useState<{ id: string; width: number; height: number } | null>(null);
  const known = look.width && look.height ? { width: look.width, height: look.height } : drawn?.id === look.id ? drawn : null;
  // One read for the picture and its press: what cannot be drawn cannot be opened.
  const image = useLookImage(environmentId, look.picture, look.thumb);
  const picture =
    !look.picture && look.url ? (
      // No picture was taken: the frame says what the look is, and its caption holds Open live.
      <span data-look-live-only className="grid size-full place-items-center px-3 text-center text-xs text-muted-foreground">
        {onOpen ? "Runs live" : "No picture of this look"}
      </span>
    ) : (
      <LookImageBox
        image={image}
        title={look.title}
        onSize={hug && !(look.width && look.height) ? (width, height) => width > 0 && height > 0 && setDrawn({ id: look.id, width, height }) : undefined}
      />
    );
  const ratio = known ? known.width / known.height : FRAME_RATIO;
  // The frame's own shape inside its place: as wide as the place, as tall as the place, or the picture's own width
  // where the host said it (the small copy drawn first must not set the limit), whichever is least.
  // `--frame-h` is the height the place gives (the place's own, unless its caller holds the frame to less of it).
  const room = foot ? "(var(--frame-h, 100cqh) - 32px)" : "var(--frame-h, 100cqh)";
  const shape = hug ? { aspectRatio: String(ratio), width: `min(100cqw, calc(${room} * ${ratio})${look.width ? `, ${look.width}px` : ""})` } : undefined;
  // The frame holds the picture and its edge; the press lies over it (press.ts ROW_OPEN), so the button's own
  // outline stays its focus ring and never the picture's edge.
  const frame = (
    <div data-look-frame className={cn("relative", frameClass(picked), hug ? "" : className)} style={shape}>
      {picture}
      {/* A look with an address still opens when its picture could not be read: the page itself may run. */}
      {onOpen && ((look.picture && image.state !== "failed") || (!zoom && !!look.url)) ? (
        <Button
          variant="ghost"
          aria-label={openLabel ?? `Open ${look.title}`}
          className={cn(ROW_OPEN, zoom && "cursor-zoom-in")}
          onClick={(event) => onOpen(event.currentTarget.getBoundingClientRect())}
        />
      ) : null}
      {children}
    </div>
  );
  // The place is a size container (its caller's class says when), so the frame can read both its width and its height.
  return hug ? (
    <div data-look-place className={cn("flex min-w-0 flex-col items-start gap-2", className)}>
      {frame}
      {foot}
    </div>
  ) : (
    frame
  );
}

/** How long a press that found its endpoint gone holds before he may try it again. */
const OPEN_LIVE_RETRY_MS = 5_000;

/** The id a look's title wears, so its presses can say which look they are of. */
const titleId = (look: Look): string => `look-title-${look.id}`;

/**
 * Build this, or Open build while the build of the picture he picked is there to open; nothing for a key that may
 * not start a thread. A build archived or deleted since leaves Build this again, which starts a fresh one. Each is
 * described by its look's title.
 */
export function BuildPress({ look, actions }: { look: Look; actions: LookActions }) {
  const pick = pickOf(actions, look);
  const build = useSessionChrome(pick?.threadId);
  const standing = !!build && !build.archived;
  const starting = actions.building === look.id;
  if (pick && standing && actions.onOpenBuild) {
    const threadId = pick.threadId;
    return (
      <Button variant="ghost" size="xs" aria-describedby={titleId(look)} onClick={() => actions.onOpenBuild?.(threadId)}>
        Open build
      </Button>
    );
  }
  if ((pick && standing) || !actions.mayBuild) return null;
  return (
    <HeldTip held={actions.held}>
      <Button variant="outline" size="xs" aria-describedby={titleId(look)} disabled={!!actions.held || (actions.building !== null && !starting)} aria-busy={starting || undefined} onClick={() => actions.onBuild(look)}>
        <BusyLabel busy={starting} label="Build this" busyLabel="Starting…" />
      </Button>
    </HeldTip>
  );
}

/**
 * A look's letter and title over its one line, whole (it is what he compares
 * looks on), and its presses at the row's end: his notes on it (`notes`,
 * the caller's press), Open live where it has an address, then Build this
 * (Open build once it is picked). `facts` follow the title, muted: its
 * round, and that it was picked, where the place does not already say them.
 */
export function LookCaption({ look, letter, actions, facts, notes }: { look: Look; letter: string; actions: LookActions; facts?: string; notes?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      {/* The title's line is the presses' height, so the letter, the title and the verb sit on one centre. Where the
          title would be left under 96px (a narrow compare column), the presses take a line of their own under it, at
          its end as they are everywhere. */}
      <div className="flex min-h-6 min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <div className="flex h-6 min-w-24 flex-1 items-baseline gap-1.5 text-[13px]/6">
          <span className="shrink-0 text-muted-foreground tabular-nums">{letter}</span>
          <TruncateTip text={look.title}>
            <span id={titleId(look)} className="truncate font-medium text-foreground">
              {look.title}
            </span>
          </TruncateTip>
          {facts ? <span className="shrink-0 text-xs text-muted-foreground">{facts}</span> : null}
        </div>
        <div className="ms-auto flex shrink-0 items-center gap-1">
          {notes}
          {look.url ? <OpenLive look={look} environmentId={actions.environmentId} sessionId={actions.sessionId} /> : null}
          <BuildPress look={look} actions={actions} />
        </div>
      </div>
      <p className="text-xs/4 text-pretty text-muted-foreground">{look.note}</p>
    </div>
  );
}

/**
 * The look running live, opened in the browser: held, with why, while its
 * address does not reach this computer (its thread's server stopped, its
 * port is not carried here, or this is the web window).
 */
export function OpenLive({ look, environmentId, sessionId }: { look: Look; environmentId: string; sessionId: string }) {
  const found = useLookOpenUrl(look.url, environmentId, sessionId);
  // The address the press found its endpoint gone at: held a moment, then his to try again (a server back on the same
  // address), and at once for a new one.
  const [gone, setGone] = useState<string | null>(null);
  useEffect(() => {
    if (!gone) return;
    const again = setTimeout(() => setGone(null), OPEN_LIVE_RETRY_MS);
    return () => clearTimeout(again);
  }, [gone]);
  const href = found && found !== gone ? found : null;
  const button = (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={`Open ${look.title} live`}
      disabled={!href}
      className="text-muted-foreground hover:text-foreground"
      onClick={() => {
        // A public address opens as written. A loopback one is asked of its own thread's endpoint as it stands now, at
        // the address this computer opens (a forward's number here, not the one on its host): a server that stopped
        // since the ledger last said opens nothing.
        if (!href) return;
        if (!onLoopback(href)) openUrl(href);
        else void lookReachable(href, sessionId).then((live) => (live ? openUrl(href) : setGone(href)));
      }}
    >
      <ExternalLink />
    </Button>
  );
  return href ? <Tip label="Open in the browser">{button}</Tip> : <HeldTip held="Not reachable from here">{button}</HeldTip>;
}

/** The strip's one picture: a look as a 64 by 40px toggle, the ones on the stage in the selection's edge. A picture is never dimmed. */
export const STRIP_TILE = cn(
  "h-10 w-16 shrink-0 overflow-hidden rounded-md bg-(--stage) p-0 hover:bg-(--stage) data-pressed:bg-(--stage)",
  LOOK_OUTLINE,
  "data-pressed:outline-2 data-pressed:outline-offset-2 data-pressed:outline-accent",
);
