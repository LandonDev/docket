import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, FolderOpen } from "../../chrome/icons";
import { RowsMenu, type MenuRow } from "../../chrome/menuRows";
import { Tip } from "../../components/tip";
import { BusyLabel, Button } from "../../components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../../components/ui/tooltip";
import { loadToast } from "../../components/ui/toaster";
import { Download, History } from "../icons";
import { Face, HostFacesScope, type HostFaces } from "../mail/face";
import { Avatar } from "../../components/ui/avatar";
import { useHostLinkDown } from "../shell/hostLinkDown";
import { sayError, type Feeds } from "./frame";
import type { BarAgent, CanvasMode, Presence, ReviewAdapter, WrittenLine } from "./kind";

export const MODE_WORDS = { suggests: "Agent suggests", writes: "Agent writes" } as const;
/** The mode in a narrow bar; the full words stay its name and its menu's rows. */
const MODE_SHORT = { suggests: "Suggests", writes: "Writes" } as const;

/**
 * Whether the bar holds anything besides the kind's own tools. A kind
 * that feeds it nothing gets no bar; one whose `Bar` renders nothing gets
 * none either (`KindBar`), though its `Bar` stays mounted to fill it later.
 */
export function barShown(feeds: Feeds, tools: boolean, history: boolean): boolean {
  return feeds.presence.length > 0 || feeds.mode !== null || tools || history || (feeds.review !== null && feeds.review.count > 0) || feeds.written !== null;
}

/**
 * The bar's class while the kind's tools are all it could hold: it is drawn only once they render something. The hold's
 * mark alone (`BarHold`) is nothing to draw once the hold lets go: a Word file whose import failed leaves no empty row.
 */
export const BAR_TOOLS_ONLY = "has-[[data-canvas-tools]:empty]:hidden has-[[data-canvas-tools]>[data-bar-hold]:only-child]:hidden";

/**
 * Whether the bar has been drawn for this item by the kind itself: once its own `Bar` drew something (its bone, its
 * tools, `BarHold`), the bar keeps its 32px while those tools draw nothing, so the body never moves up and back as they
 * come and go (a bone, then nothing, then Share). The pane's own bone while the kind's code loads (`data-bar-bone`) does
 * not count: a kind whose `Bar` has nothing (a meeting with no recording) still has no bar. Read before paint, from the
 * tools slot itself, since a `Bar` that renders null is still a truthy element here. A shut item (`shut`) lets the hold
 * go: nothing will come to fill the row, so the bar is drawn only for what it holds.
 */
function useHeld(slot: React.RefObject<HTMLElement | null>, others: boolean, shut: boolean): boolean {
  const [held, setHeld] = useState(false);
  useLayoutEffect(() => {
    if (shut) {
      if (held) setHeld(false);
      return;
    }
    if (held) return;
    const own = [...(slot.current?.childNodes ?? [])].some((node) => !(node instanceof Element && node.hasAttribute("data-bar-bone")));
    if (others || own) setHeld(true);
  });
  return held && !shut;
}

/**
 * Whether every tool in the slot is one the narrow form hides (`data-narrow-hide`: a read-only sheet's Share, which goes
 * to More there). Such a bar with nothing else in it and no hold draws nothing in the narrow form, rather than an empty
 * 32px band: by a container query on the box around the bar (`BAR_BOX`), so it is the same at run time and in a static
 * render. Read before paint from the slot's children.
 */
function useNarrowOnly(slot: React.RefObject<HTMLElement | null>): boolean {
  const [only, setOnly] = useState(false);
  useLayoutEffect(() => {
    const nodes = [...(slot.current?.childNodes ?? [])];
    setOnly(nodes.length > 0 && nodes.every((node) => node instanceof Element && node.hasAttribute("data-narrow-hide")));
  });
  return only;
}

/** The box around the bar: the size container the bar's own narrow rule is read against from outside (the bar cannot hide itself by its own query). Its width is the bar's, so 580px of box is the bar's 560px content box. */
const BAR_BOX = "@container/barbox min-w-0 shrink-0";
const NARROW_GONE = "@max-[580px]/barbox:hidden";

/**
 * Under this width of canvas the bar takes its narrow form: the other people go, the mode says "Suggests" or "Writes",
 * the kind's tools marked `data-narrow-hide` go, History is its glyph alone, and the stepper drops its group's name and
 * trades Previous and Next for one Next that goes round from the last change to the first, keeping "1/3", Reject and
 * Accept. A container query on the bar (`NARROW_HIDE`), so the form is
 * the same wherever the bar is drawn, a static render included.
 */
export const BAR_NARROW = 560;
export const NARROW_HIDE = "@max-[560px]/bar:hidden";
const NARROW_ONLY = "hidden @max-[560px]/bar:inline";
/** The narrow bar's mode button: 6px each side, not 8, its words kept on the bar's start line; with History's 6px and the tighter gaps, room for the narrow step at 340px of bar. */
const NARROW_TIGHT = "@max-[560px]/bar:-ms-1.5 @max-[560px]/bar:px-1.5";
/** A control only the narrow bar draws, as a flex item (a button keeps its own box). */
const NARROW_STEP = "hidden @max-[560px]/bar:inline-flex";
/**
 * On the tools slot: a tool a kind marks `data-narrow-hide` goes in the narrow form, whole, rather than be cut by the
 * slot's clip; and above it too while the slot cannot hold its tools (`data-tight`, `useTight`).
 */
const TOOLS_NARROW = "@max-[560px]/bar:[&_[data-narrow-hide]]:hidden data-tight:[&_[data-narrow-hide]]:hidden";

/**
 * Whether the tools overflow their slot: then the marked tools go, until the slot is as wide as the tools needed. Read
 * on every render (the tools change) and on every resize.
 */
function useTight(ref: React.RefObject<HTMLElement | null>, drawn: boolean): boolean {
  const [tight, setTight] = useState(false);
  const need = useRef(0);
  const check = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setTight((was) => {
      if (!was && el.scrollWidth > el.clientWidth + 1) {
        need.current = el.scrollWidth;
        return true;
      }
      return was && el.clientWidth < need.current;
    });
  }, [ref]);
  useLayoutEffect(check);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, check, drawn]);
  return tight;
}

/**
 * The one hold every kind's review takes from its item's host: while the link is down a verdict would only be refused,
 * so Reject and Accept rest (with More's Accept all and Reject all) as a kind's own `verdictsHeld` rests them, and the
 * steps stay live. The pane's line or the seat's says the link.
 */
export function useLinkHeld(review: ReviewAdapter | null, environmentId?: string | null): ReviewAdapter | null {
  const down = !!useHostLinkDown(environmentId);
  return review && down && !review.verdictsHeld ? { ...review, verdictsHeld: true } : review;
}

/**
 * The kind's own bar, in the one order every kind keeps (docs/DESIGN.md
 * "The canvas pane"): the other people in the item, what the agent does to
 * it, the kind's own tools, History, then the changes to review at the end,
 * or the line that says what the agent last wrote. In a narrow canvas the
 * people go, the mode shortens, the group's name and History's word go; a
 * kind's tool goes whole or stays whole, and Reject and Accept never clip.
 */
export function KindBar({
  feeds,
  tools,
  onHistory,
  onDownload,
  onKeep,
  lead,
  end,
  savedAt = null,
  shut = false,
  environmentId,
  agents = NO_AGENTS,
  faces = null,
}: {
  feeds: Feeds;
  /** the host's faces for a guest whose address this window knows (work/guests/faces.ts): Mail's lookup, under its own rules */
  faces?: HostFaces | null;
  /** the subagents at work on the item now, beside the people (work/watch/touches.ts) */
  agents?: readonly BarAgent[];
  /** the item's host: while its link is down the review's verdicts rest (`useLinkHeld`) */
  environmentId?: string;
  /**
   * The item will not fill the bar as it stands: a centred failure or a password ask in the body's place (`useShutsBar`),
   * or a quiet line that ends with History (an item he can only read). The hold lets go.
   */
  shut?: boolean;
  /** the time the save line beside the pane says (a Files tab): a written line at that minute does not say it again */
  savedAt?: number | null;
  tools?: ReactNode;
  /** what stands first in the bar, before the people: a second file's glyph, name and save line (SideFile), so its head and its bar are one row */
  lead?: ReactNode;
  /** what stands last, after the stepper: that file's close */
  end?: ReactNode;
  onHistory?: () => void;
  onDownload?: () => Promise<void>;
  /** Save to workspace: a copy in the workspace's folder; answers the name it took there. */
  onKeep?: () => Promise<{ name: string }>;
}) {
  const slot = useRef<HTMLDivElement | null>(null);
  const tight = useTight(slot, !!tools);
  const others = !!lead || !!end || agents.length > 0 || barShown(feeds, false, !!onHistory || !!onDownload || !!onKeep);
  const held = useHeld(slot, others, shut);
  const narrowOnly = useNarrowOnly(slot);
  const review = useLinkHeld(feeds.review && feeds.review.count > 0 ? feeds.review : null, environmentId);
  if (!others && !tools) return null;
  return (
    <TooltipProvider>
      <div data-canvas-bar-box className={BAR_BOX}>
        <div
          data-canvas-bar
          data-bar-held={held || undefined}
          className={`@container/bar flex h-8 min-w-0 shrink-0 items-center gap-2 overflow-hidden border-b border-border bg-background pr-2 pl-3 text-xs text-muted-foreground ${others || held ? "" : narrowOnly ? NARROW_GONE : BAR_TOOLS_ONLY}`}
        >
          {lead ? (
            <div data-canvas-bar-lead className="flex min-w-0 shrink-[2] items-center gap-2">
              {lead}
            </div>
          ) : null}
          <HostFacesScope value={faces}>
            <People people={feeds.presence} agents={agents} />
          </HostFacesScope>
          {feeds.mode ? <Mode mode={feeds.mode} /> : null}
          {/* The kind's tools take the free room, and are clipped to it: a tool given `ms-auto` sits at the end, before History and the stepper. */}
          {tools ? (
            <div ref={slot} data-canvas-tools data-tight={tight || undefined} className={`flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden ${TOOLS_NARROW}`}>
              {tools}
            </div>
          ) : null}
          {/* It gives up room only after the tools, and only through words: the group's name or a written line truncates; History, the count, Reject, Accept and Undo never shrink. */}
          <div className="ms-auto flex min-w-0 items-center gap-2 @max-[560px]/bar:gap-1">
            {onDownload ? <DownloadButton run={onDownload} /> : null}
            {onKeep ? <KeepButton run={onKeep} /> : null}
            {onHistory ? <HistoryButton onClick={onHistory} /> : null}
            {review ? <Stepper review={review} /> : feeds.written ? <Written line={feeds.written} savedAt={savedAt} /> : null}
            {end}
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
}

/**
 * A person as a 20px face (`Face`): their picture, else their initial. A guest whose address this window knows wears
 * the face Mail gives that address (LifeOS's picture, else the host's), never one their page sent.
 */
function Person({ person, lapped }: { person: Presence; lapped: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span data-person={person.id} className={`grid size-5 shrink-0 rounded-full ${lapped ? "-ms-1.5 shadow-[0_0_0_2px_var(--background)]" : ""}`} />}
      >
        <Face name={person.name} src={person.image} picture={person.picture} address={person.address} size="bar" />
      </TooltipTrigger>
      <TooltipContent>{person.name}</TooltipContent>
    </Tooltip>
  );
}

const NO_AGENTS: readonly BarAgent[] = [];

/**
 * A subagent at work on the item, as a person is drawn: Work's 20px face with its role's glyph in the initials' place,
 * ringed 1.5px in its hue (a hue rings, never fills), its thread's title in the tip, a press opening it.
 */
function Agent({ agent, lapped }: { agent: BarAgent; lapped: boolean }) {
  const Glyph = agent.glyph;
  const ring = `0 0 0 1.5px var(--presence-${agent.hue})${lapped ? ", 0 0 0 3.5px var(--background)" : ""}`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-agent={agent.id}
            aria-label={agent.name}
            onClick={agent.onOpen}
            style={{ boxShadow: ring }}
            // The house's focus outline, set outside the hue's ring so the ring never hides it.
            className={`grid size-5 shrink-0 rounded-full focus-visible:outline-offset-2 ${lapped ? "-ms-1.5" : ""}`}
          />
        }
      >
        <Avatar name={agent.name} size={20}>
          <Glyph className="size-2.5" />
        </Avatar>
      </TooltipTrigger>
      <TooltipContent>{agent.name}</TooltipContent>
    </Tooltip>
  );
}

/** How many faces the bar draws; the rest are counted. */
const BAR_FACES = 3;
/** The people whose faces the bar draws: the only ones a face is looked up for (work/guests/faces.ts). */
export const barPeople = <T,>(people: readonly T[]): readonly T[] => people.slice(0, BAR_FACES);

/** The people and the agents in the item, at most three faces in all; the rest are counted. */
function People({ people, agents }: { people: readonly Presence[]; agents: readonly BarAgent[] }) {
  const all = people.length + agents.length;
  if (all === 0) return null;
  const shown = Math.min(all, BAR_FACES);
  const persons = barPeople(people);
  const bots = agents.slice(0, shown - persons.length);
  return (
    <div role="group" aria-label={[...people, ...agents].map((one) => one.name).join(", ")} className={`flex shrink-0 items-center ${NARROW_HIDE}`}>
      {persons.map((person, index) => (
        <Person key={person.id} person={person} lapped={index > 0} />
      ))}
      {bots.map((agent, index) => (
        <Agent key={agent.id} agent={agent} lapped={persons.length + index > 0} />
      ))}
      {all > shown ? <span className="ms-1 tabular-nums">+{all - shown}</span> : null}
    </div>
  );
}

/** The mode's words: in full, or short in a narrow bar, where the full words stay for a screen reader. */
function ModeWords({ value }: { value: CanvasMode["value"] }) {
  return (
    <>
      <span className="@max-[560px]/bar:sr-only">{MODE_WORDS[value]}</span>
      <span aria-hidden className={NARROW_ONLY}>
        {MODE_SHORT[value]}
      </span>
    </>
  );
}

function Mode({ mode }: { mode: CanvasMode }) {
  const set = mode.set;
  // A fixed mode has no menu, so why it is fixed is its tip, a Tab stop for the keys as a quiet line's cut reason is.
  if (!set)
    return mode.note ? (
      <Tip label={mode.note}>
        <span tabIndex={0} data-canvas-mode className="focus-ring shrink-0 rounded-sm">
          <ModeWords value={mode.value} />
        </span>
      </Tip>
    ) : (
      <span data-canvas-mode className="shrink-0">
        <ModeWords value={mode.value} />
      </span>
    );
  const rows: MenuRow[] = [
    { kind: "item", id: "suggests", label: MODE_WORDS.suggests, checked: mode.value === "suggests" },
    { kind: "item", id: "writes", label: MODE_WORDS.writes, checked: mode.value === "writes" },
    ...(mode.note ? ([{ kind: "sep" }, { kind: "note", id: "why", content: <span className="text-xs text-muted-foreground">{mode.note}</span> }] satisfies MenuRow[]) : []),
  ];
  return (
    <RowsMenu
      label="What the agent does"
      align="start"
      rows={rows}
      onPick={(id) => {
        if (id === "suggests" || id === "writes") set(id);
      }}
      trigger={
        <Button variant="ghost" size="xs" aria-label={MODE_WORDS[mode.value]} className={`-ms-2 shrink-0 font-normal text-muted-foreground ${NARROW_TIGHT}`}>
          <ModeWords value={mode.value} />
          <ChevronDown />
        </Button>
      }
    />
  );
}

/** The one stepper: Previous, where the caret is among the changes, Next, then Reject and Accept for that change. */
function Stepper({ review }: { review: ReviewAdapter }) {
  const [pending, setPending] = useState<"accept" | "reject" | "all" | null>(null);
  const { index, count } = review;
  const none = index < 0;
  // The group the current change is in, named only when there is more than one to tell apart.
  let group: string | null = null;
  if (review.groups.length > 1 && !none) {
    let seen = 0;
    for (const g of review.groups) {
      seen += g.count;
      if (index < seen) {
        group = g.label;
        break;
      }
    }
  }
  const decide = (verb: "accept" | "reject"): void => {
    setPending(verb);
    review[verb](index)
      .catch((error: unknown) => sayError(error, verb === "accept" ? "Couldn't accept the change" : "Couldn't reject the change"))
      .finally(() => setPending(null));
  };
  // Accept all in the bar: the kind's own result line says how it went (MsFormCanvas), so a failure here is its sentence.
  const decideAll = (): void => {
    setPending("all");
    review
      .accept("all")
      .catch((error: unknown) => sayError(error, "Couldn't accept every change"))
      .finally(() => setPending(null));
  };
  const busy = pending !== null;
  // Held: still drawn, so the bar does not flicker, but nothing is decided until the kind lets go. Verdicts held: the same
  // for Reject and Accept alone.
  const off = busy || none || !!review.held || !!review.verdictsHeld;
  // Held, the steps rest too: the body draws no change to step to while his edits save. The count stays.
  const stepsOff = busy || !!review.held;
  const cannotEnter = none && review.enter === false;
  const all = !!review.allShown && count >= 2 && !review.acceptHeld;
  // One change, already the current one: there is nowhere to step, so only the verbs show.
  const steps = !(count === 1 && index === 0);
  return (
    <div role="toolbar" aria-label="Review changes" aria-busy={busy || undefined} className="flex min-w-0 items-center gap-1 @max-[560px]/bar:gap-0.5">
      {group ? <span className={`max-w-40 min-w-0 truncate pe-1 ${NARROW_HIDE}`}>{group}</span> : null}
      {steps ? (
        <>
          <Step label="Previous change" disabled={stepsOff || index <= 0} className={NARROW_HIDE} onClick={() => review.step(index - 1)}>
            <ChevronLeft />
          </Step>
          {/* With no change in hand, the count alone, never "0/3"; Next takes the first change unless the kind says it cannot show it from here. */}
          <span className="min-w-6 shrink-0 text-center text-foreground tabular-nums select-none">{none ? count : `${index + 1}/${count}`}</span>
          <Step label="Next change" disabled={stepsOff || cannotEnter || index >= count - 1} className={NARROW_HIDE} onClick={() => review.step(index + 1)}>
            <ChevronRight />
          </Step>
          {/* The narrow bar's one step: the next change, and from the last back to the first, so every change is reachable before any is decided. */}
          <Step label="Step to the next change" tip="Next change" disabled={stepsOff || cannotEnter} className={NARROW_STEP} onClick={() => review.step(index >= count - 1 ? 0 : index + 1)}>
            <ChevronRight />
          </Step>
        </>
      ) : null}
      <Button variant="ghost" size="xs" disabled={off} onClick={() => decide("reject")}>
        <BusyLabel busy={pending === "reject"} label="Reject" />
      </Button>
      {review.acceptHeld ? null : (
        <Button variant={all ? "ghost" : "secondary"} size="xs" disabled={off} onClick={() => decide("accept")}>
          <BusyLabel busy={pending === "accept"} label="Accept" />
        </Button>
      )}
      {/* Two or more waiting on a kind that takes them as one: Accept all is the bar's weight, Accept steps back to ghost. */}
      {all ? (
        <Button variant="secondary" size="xs" disabled={busy || !!review.held || !!review.verdictsHeld} onClick={decideAll}>
          <BusyLabel busy={pending === "all"} label="Accept all" />
        </Button>
      ) : null}
    </div>
  );
}

/**
 * A verb at the bar's end (History, Download): its glyph and word, or in a narrow bar its glyph alone, which then takes
 * the standard tip. A busy verb's glyph turns to the spinner.
 */
function EndButton({ label, icon: Icon, busy = false, onClick }: { label: string; icon: typeof History; busy?: boolean; onClick(): void }) {
  const button = useRef<HTMLButtonElement | null>(null);
  const word = useRef<HTMLSpanElement | null>(null);
  const [bare, setBare] = useState(false);
  // The container query decides whether the word shows; the button's size follows it, so the tip is right before the pointer arrives.
  const look = (): void => setBare(!!word.current && getComputedStyle(word.current).display === "none");
  useLayoutEffect(() => {
    const el = button.current;
    look();
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(look);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <Tip label={label} disabled={!bare}>
      <Button ref={button} variant="ghost" size="xs" aria-label={label} aria-busy={busy || undefined} disabled={busy} className="shrink-0 @max-[560px]/bar:px-1.5" onClick={onClick} onPointerEnter={look} onFocus={look}>
        {busy ? <BusyLabel busy label="" /> : <Icon />}
        <span ref={word} className={NARROW_HIDE}>
          {label}
        </span>
      </Button>
    </Tip>
  );
}

const HistoryButton = ({ onClick }: { onClick(): void }) => <EndButton label="History" icon={History} onClick={onClick} />;

/** Download, for an item that is a copy of someone else's file (a mail's attachment): saved into this computer's Downloads under its own name. */
function DownloadButton({ run }: { run(): Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const press = (): void => {
    setBusy(true);
    run()
      .then(
        () => loadToast().then((toast) => void toast("Saved to Downloads")),
        (error: unknown) => sayError(error, "Couldn't download the file"),
      )
      .finally(() => setBusy(false));
  };
  return <EndButton label="Download" icon={Download} busy={busy} onClick={press} />;
}

/** Save to workspace, for a mail's attachment: a copy in the workspace's folder under its own name. */
function KeepButton({ run }: { run(): Promise<{ name: string }> }) {
  const [busy, setBusy] = useState(false);
  const press = (): void => {
    setBusy(true);
    run()
      .then(
        ({ name }) => loadToast().then((toast) => void toast(`Saved ${name} to the workspace`)),
        (error: unknown) => sayError(error, "Couldn't save the file to the workspace"),
      )
      .finally(() => setBusy(false));
  };
  return <EndButton label="Save to workspace" icon={FolderOpen} busy={busy} onClick={press} />;
}

function Step({ label, tip = label, disabled = false, className, onClick, children }: { label: string; tip?: string; disabled?: boolean; className?: string; onClick(): void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label={label} disabled={disabled} className={className} onClick={onClick} />}>{children}</TooltipTrigger>
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  );
}

/** A written line as the bar says it: whole, or its words alone where the save line beside already says that minute. */
export function writtenWords(line: WrittenLine, savedAt: number | null): string {
  if (line.words === undefined || line.at === undefined || savedAt === null) return line.text;
  const minute = (at: number): number => Math.floor(at / 60_000);
  return minute(savedAt) === minute(line.at) ? line.words : line.text;
}

/** What the agent wrote directly, with its way back. */
function Written({ line, savedAt }: { line: WrittenLine; savedAt: number | null }) {
  const [undoing, setUndoing] = useState(false);
  const undo = line.undo;
  return (
    <div data-canvas-written className="flex min-w-0 items-center gap-2">
      <span className="min-w-0 truncate tabular-nums">{writtenWords(line, savedAt)}</span>
      {undo ? (
        <Button
          variant="ghost"
          size="xs"
          disabled={undoing}
          onClick={() => {
            setUndoing(true);
            undo()
              .catch((error: unknown) => sayError(error, "Couldn't undo"))
              .finally(() => setUndoing(false));
          }}
        >
          <BusyLabel busy={undoing} label="Undo" />
        </Button>
      ) : null}
    </div>
  );
}
