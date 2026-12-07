import { useState, type KeyboardEvent, type ReactNode } from "react";
import { letterOf, roundsOf, type Look, type ThreadLooks } from "@shared/looks";
import { Columns2, ExternalLink } from "../../chrome/icons";
import { openLightbox } from "../../chrome/lightboxStore";
import { HeldTip } from "../../components/heldTip";
import { Tip, TruncateTip } from "../../components/tip";
import { BusyLabel, Button } from "../../components/ui/button";
import { ROW_OPEN } from "../../components/ui/press";
import { Toggle } from "../../components/ui/toggle";
import { useChatFold } from "../../lib/chatFold";
import { cn } from "../../lib/cn";
import { useHostHeld } from "../../lib/connection/degraded";
import { openUrl } from "../../lib/devPorts";
import { useLinkMay } from "../../lib/linkMayCore";
import { buildLook, useLookOpenUrl, useLooks } from "../../lib/looks";
import { actionFailed } from "../../lib/threadActionToast";
import { heldRowOf } from "./chatSlots";
import { LOOK_OUTLINE, LookPicture } from "./prototype/LookPicture";
import { boardLine, compareShown, compareStart, compareToggle } from "./prototype/prototypeBoard";
import { SplitShell } from "./SplitShell";
import type { ThreadViewProps } from "./ThreadView";

/**
 * Prototype thread: the LOOKS are the view (docs/LAYOUT.md "Prototype",
 * docs/agents/prototype-threads.md). It opens as a chat; from the first
 * look the thread pins, the board takes the left: the looks side by side,
 * newest round first, each with its letter, title, the one line on what
 * sets it apart and Build this, which starts the implementation thread for
 * that look. A press on a picture opens it whole in the lightbox; Compare
 * sets up to three looks next to each other at the board's full height,
 * picked from a strip under them. The chat stays beside it, where he writes
 * what he thinks of them.
 */

const NO_LOOKS: Look[] = [];

/** What a look's row of presses needs from the view. */
type LookActions = {
  environmentId: string;
  /** The look whose build is starting now. */
  building: string | null;
  /** The pick, once made. */
  pick: ThreadLooks["pick"];
  mayBuild: boolean;
  held: string | null;
  onBuild: (look: Look) => void;
  onOpenBuild?: (threadId: string) => void;
};

export function PrototypeView(props: ThreadViewProps) {
  const { session, renderChat, onOpenSession } = props;
  const environmentId = session.environmentId;
  const doc = useLooks(environmentId, session.id);
  const looks = doc?.looks ?? NO_LOOKS;
  const hasBoard = looks.length > 0;
  const waiting = session.status === "waiting";
  // The chat stays open by default: his notes on the looks are written there.
  const [chatOpen, setChatOpen] = useChatFold(session.id, true, waiting);
  // The looks set side by side, or null for the grid of them all.
  const [compare, setCompare] = useState<string[] | null>(null);
  const [building, setBuilding] = useState<string | null>(null);
  const mayBuild = useLinkMay(environmentId, "looks.build");
  const held = useHostHeld(environmentId);

  const build = (look: Look): void => {
    if (building) return;
    setBuilding(look.id);
    void buildLook(environmentId, session.id, look.id)
      .catch((err: unknown) => actionFailed("start the build", look.title, err))
      .finally(() => setBuilding(null));
  };
  const actions: LookActions = { environmentId, building, pick: doc?.pick ?? null, mayBuild, held, onBuild: build, onOpenBuild: onOpenSession };

  const comparing = compare !== null && hasBoard;
  const zoom = (round: readonly Look[], look: Look, from: DOMRect): void => {
    const pictured = round.filter((each) => each.picture);
    openLightbox(
      pictured.map((each) => ({ environmentId, name: each.title, path: each.picture! })),
      pictured.findIndex((each) => each.id === look.id),
      from,
    );
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "Escape" || !comparing || event.defaultPrevented) return;
    event.preventDefault();
    setCompare(null);
  };

  const rounds = roundsOf(looks);
  const board = comparing ? (
    <CompareStage looks={looks} chosen={compare} onChoose={(id) => setCompare((had) => compareToggle(had ?? [], id))} onZoom={zoom} actions={actions} />
  ) : (
    <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
      <div className="flex flex-col gap-6 px-6 pt-6 pb-12">
        {rounds.map(({ round, looks: shown }) => (
          <section key={round} aria-label={`Round ${round}`}>
            {/* One round needs no name: the heading says only what the looks do not. */}
            {rounds.length > 1 ? <h3 className="mb-2 text-xs font-medium text-muted-foreground">Round {round}</h3> : null}
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-x-4 gap-y-6">
              {shown.map((look) => (
                <LookTile key={look.id} look={look} letter={letterOf(looks, look.id)} onZoom={(from) => zoom(shown, look, from)} actions={actions} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );

  const header =
    looks.length > 1 ? (
      <Tip label={comparing ? "Show every look" : "Compare side by side"}>
        <Toggle size="sm" aria-label="Compare" pressed={comparing} onPressedChange={(on) => setCompare(on ? compareStart(looks) : null)}>
          <Columns2 />
        </Toggle>
      </Tip>
    ) : null;

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1" onKeyDown={onKeyDown}>
      <SplitShell
        board={board}
        chat={renderChat()}
        hasBoard={hasBoard}
        collapsed={hasBoard && !chatOpen}
        onToggleChat={setChatOpen}
        title={session.title || "Prototype"}
        detail={doc ? boardLine(session.status ?? "idle", doc) : null}
        actions={header}
        held={heldRowOf(props, session)}
        narrowFold
      />
    </div>
  );
}

/** The picture's box: the stage the look sits on, with the image's edge. The picked look's is drawn in the foreground, a 2px gap out. */
const frameClass = (picked: boolean): string =>
  cn("overflow-hidden rounded-lg bg-(--stage)", picked ? "outline outline-2 outline-offset-2 outline-foreground" : LOOK_OUTLINE);

/** The shape a frame takes before it knows its picture's. */
const FRAME_RATIO = 16 / 10;

/** One look in the grid: its picture, then what it is and what he can do with it. */
function LookTile({ look, letter, onZoom, actions }: { look: Look; letter: string; onZoom: (from: DOMRect) => void; actions: LookActions }) {
  const picked = actions.pick?.lookId === look.id;
  return (
    <li data-look={look.id} data-picked={picked || undefined} className="flex min-w-0 flex-col gap-2">
      <LookFrame look={look} environmentId={actions.environmentId} picked={picked} onZoom={onZoom} className="aspect-[16/10] w-full" />
      <LookCaption look={look} letter={letter} actions={actions} />
    </li>
  );
}

/**
 * The picture as a press that opens it whole; a look with no picture is the
 * stage with its one line, and no press. In the grid the frame is the box
 * its tile gives it, the picture whole inside. `hug` (compare) makes the
 * frame the picture's own shape, as large as its place allows and never
 * larger than the picture: the edge sits on the picture, and two looks
 * start on one line. The shape is the host's word (`width`, `height`), else
 * the picture's once drawn.
 */
function LookFrame({
  look,
  environmentId,
  picked,
  hug = false,
  onZoom,
  className,
}: {
  look: Look;
  environmentId: string;
  picked: boolean;
  hug?: boolean;
  onZoom: (from: DOMRect) => void;
  className?: string;
}) {
  const [drawn, setDrawn] = useState<{ id: string; width: number; height: number } | null>(null);
  const known = look.width && look.height ? { width: look.width, height: look.height } : drawn?.id === look.id ? drawn : null;
  const picture = (
    <LookPicture
      environmentId={environmentId}
      look={look}
      onSize={hug && !(look.width && look.height) ? (width, height) => width > 0 && height > 0 && setDrawn({ id: look.id, width, height }) : undefined}
    />
  );
  const ratio = known ? known.width / known.height : FRAME_RATIO;
  // The frame's own shape inside its place: as wide as the place, as tall as the place, or the picture's own width
  // where the host said it (the small copy drawn first must not set the limit), whichever is least.
  const shape = hug ? { aspectRatio: String(ratio), width: `min(100cqw, calc(100cqh * ${ratio})${look.width ? `, ${look.width}px` : ""})` } : undefined;
  // The frame holds the picture and its edge; the press lies over it (press.ts ROW_OPEN), so the button's own
  // outline stays its focus ring and never the picture's edge.
  const frame = (
    <div className={cn("relative", frameClass(picked), hug ? "" : className)} style={shape}>
      {picture}
      {look.picture ? (
        <Button
          variant="ghost"
          aria-label={`Open ${look.title}`}
          className={cn(ROW_OPEN, "cursor-zoom-in")}
          onClick={(event) => onZoom(event.currentTarget.getBoundingClientRect())}
        />
      ) : null}
    </div>
  );
  // The place is a size container, so the frame can read both its width and its height.
  return hug ? <div className={cn("flex items-start [container-type:size]", className)}>{frame}</div> : frame;
}

/** A look's letter and title over its one line, and its presses at the row's end: Open live where it runs, then Build this (Open build once it is picked). */
function LookCaption({ look, letter, actions }: { look: Look; letter: string; actions: LookActions }) {
  const picked = actions.pick?.lookId === look.id;
  const starting = actions.building === look.id;
  let press: ReactNode = null;
  if (picked && actions.onOpenBuild) {
    const threadId = actions.pick!.threadId;
    press = (
      <Button variant="ghost" size="xs" onClick={() => actions.onOpenBuild?.(threadId)}>
        Open build
      </Button>
    );
  } else if (!picked && actions.mayBuild) {
    press = (
      <HeldTip held={actions.held}>
        <Button
          variant="outline"
          size="xs"
          disabled={!!actions.held || (actions.building !== null && !starting)}
          aria-busy={starting || undefined}
          onClick={() => actions.onBuild(look)}
        >
          <BusyLabel busy={starting} label="Build this" busyLabel="Starting…" />
        </Button>
      </HeldTip>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      {/* The title's line is the presses' height, so the letter, the title and the verb sit on one centre. */}
      <div className="flex h-6 min-w-0 items-center gap-2">
        <div className="flex min-w-0 flex-1 items-baseline gap-1.5 text-[13px]/5">
          <span className="shrink-0 text-muted-foreground tabular-nums">{letter}</span>
          <TruncateTip text={look.title}>
            <span className="truncate font-medium text-foreground">{look.title}</span>
          </TruncateTip>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {look.url ? <OpenLive look={look} environmentId={actions.environmentId} /> : null}
          {press}
        </div>
      </div>
      <p className="line-clamp-2 text-xs/4 text-pretty text-muted-foreground">{look.note}</p>
    </div>
  );
}

/** The look running live, opened in the browser: held, with why, while its server is not up or not carried to this computer. */
function OpenLive({ look, environmentId }: { look: Look; environmentId: string }) {
  const href = useLookOpenUrl(look.url, environmentId);
  const button = (
    <Button variant="ghost" size="icon-xs" aria-label={`Open ${look.title} live`} disabled={!href} className="text-muted-foreground hover:text-foreground" onClick={() => href && openUrl(href)}>
      <ExternalLink />
    </Button>
  );
  return href ? <Tip label="Open live">{button}</Tip> : <HeldTip held="Its server is not running">{button}</HeldTip>;
}

/**
 * Compare: the chosen looks side by side, each as tall as the board allows
 * and whole, their captions over them so the pictures start on one line;
 * under them every look as a small picture, pressed while it is among the
 * ones compared.
 */
function CompareStage({
  looks,
  chosen,
  onChoose,
  onZoom,
  actions,
}: {
  looks: readonly Look[];
  chosen: readonly string[];
  onChoose: (id: string) => void;
  onZoom: (round: readonly Look[], look: Look, from: DOMRect) => void;
  actions: LookActions;
}) {
  const shown = compareShown(looks, chosen);
  const rounds = roundsOf(looks);
  return (
    <div data-compare className="flex min-h-0 flex-1 flex-col">
      {/* Two rows shared by every look: the captions' row as tall as the tallest, so the frames under them start on
          one line and have the same height to fill. A look's two parts are the grid's own cells (`contents`). */}
      <div className="grid min-h-0 flex-1 auto-cols-fr grid-flow-col grid-rows-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 px-6 pt-4">
        {shown.map((look) => (
          <section key={look.id} data-look={look.id} aria-label={look.title} className="contents">
            <LookCaption look={look} letter={letterOf(looks, look.id)} actions={actions} />
            <LookFrame
              look={look}
              environmentId={actions.environmentId}
              picked={actions.pick?.lookId === look.id}
              hug
              onZoom={(from) => onZoom(shown, look, from)}
              className="min-h-0 min-w-0"
            />
          </section>
        ))}
      </div>
      <div role="group" aria-label="Looks to compare" className="flex shrink-0 items-center gap-2 overflow-x-auto px-6 py-3">
        {rounds.map(({ round, looks: inRound }, index) => (
          <div key={round} className={cn("flex shrink-0 items-center gap-2", index > 0 && "border-l border-border ps-2")}>
            {inRound.map((look) => {
              const letter = letterOf(looks, look.id);
              const name = rounds.length > 1 ? `${letter}, ${look.title}, round ${round}` : `${letter}, ${look.title}`;
              return (
                <Tip key={look.id} label={`${letter} ${look.title}`}>
                  <Toggle
                    aria-label={name}
                    pressed={shown.some((each) => each.id === look.id)}
                    onPressedChange={() => onChoose(look.id)}
                    // A picture is never dimmed: the ones compared wear the selection's edge, a 2px gap out.
                    className={cn(
                      "h-10 w-16 shrink-0 overflow-hidden rounded-md bg-(--stage) p-0 hover:bg-(--stage) data-pressed:bg-(--stage)",
                      LOOK_OUTLINE,
                      "data-pressed:outline-2 data-pressed:outline-offset-2 data-pressed:outline-foreground",
                    )}
                  >
                    {look.picture || look.thumb ? <LookPicture environmentId={actions.environmentId} look={look} small /> : <span className="text-xs text-muted-foreground tabular-nums">{letter}</span>}
                  </Toggle>
                </Tip>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
