import { HostMarkIcon } from "../../../chrome/HostGlyph";
import { cloneElement, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import type { WinvmPoint, WinvmState } from "@server/shared/contract-work-winvm";
import { BusyLabel, Button } from "@renderer/components/ui/button";
import { Kbd } from "@renderer/components/ui/kbd";
import { loadToast } from "@renderer/components/ui/toaster";
import { Tooltip, TooltipContent, TooltipTrigger } from "@renderer/components/ui/tooltip";
import { Tip, TruncateTip } from "@renderer/components/tip";
import { HeldTip } from "@renderer/components/heldTip";
import { cn } from "@renderer/lib/cn";
import { confirmAction } from "../../../chrome/ConfirmDialog";
import { Desktop, Globe, Keyboard, Laptop, LogIn, Moon, MoreHorizontal, RefreshCw, RotateCcw, Settings, Square, X } from "../../../chrome/icons";
import { LazyPopover, RowsMenu, type MenuRow } from "../../../chrome/menuRows";
import { pressKeys } from "../../../lib/computerVideo";
import { canTakeOver, handBack, takeOver, type ComputerTile } from "../../../lib/computers";
import { useHostState } from "../../../lib/hostState";
import { clearPick, screenCannotShow, setScreenRefused, setScreenSharp, useScreenLocked } from "../../../lib/screens";
import { clearTakeOverState, formatTakeOverError, setTakeOverFailed, takeOverKey, takeOverStore, useTakeOverState } from "../../../lib/takeOver";
import { videoStreams } from "../../../lib/video/streams";
import { Toggle } from "@renderer/components/ui/toggle";
import { stopComputer } from "../../../lib/computerSessions";
import { registry } from "../../../lib/connection/registry";
import { useHostHeld } from "../../../lib/connection/degraded";
import { hostFailure } from "../../../lib/hostFailure";
import { nameInLine } from "../../../lib/hostWords";
import { keyHint } from "../../../lib/keys";
import { hostKind, useHostPlatform, type HostKind } from "../../../lib/hostPlatform";
import { useLinkMay } from "../../../lib/linkMayCore";
import { workErrorWords } from "../../../lib/workErrorWords";
import { LEAVE_CHORD } from "../../../lib/video/videoInput";
import { VM_SCREEN_PICKS, wakeVm, type VmDetail, type VmScreenPick, type VmState } from "../../../lib/winvmWake";
import { requestSettings } from "../../../lib/monaco/debugTab";
import { PointsDialog } from "../../settings/computers/Winvm";
import { signInOnVm } from "../../../work/winvm/signIn";
import { restartVm, setVmScreen, sleepVm } from "../../../work/winvm/vmPresses";

/**
 * The computer's bar (docs/DESIGN.md "Computers", "The bar"): one 40px row
 * that says whose computer it is and holds every press it has. On the
 * Computers page it is the page's header; in full screen it floats over the
 * top edge; in the pop-out it is the window's handle. In order: the glyph,
 * the title (a press goes to the thread that drives it) with one muted status
 * sentence under it on its edge, then the delay (a quiet number that opens),
 * Keys while he drives the Windows VM, the VM's menu, Take over or Hand back,
 * Stop, and the views (Pop out, Full screen). Under 640px the delay and Pop
 * out give way, whole; under 400px Full screen (a click on the picture opens
 * it). While the host's link is down past its grace every press that goes to
 * the host stays in place, disabled, the link's words its tip; a press this
 * window's key may not use is not drawn.
 */

/** What a computer says first: that he drives, a card's question, else the step's words. */
export const tileLine = (tile: ComputerTile): string | null => (tile.driving ? "You are driving" : (tile.entry.row.asking?.line ?? tile.doing));

/** Why the bar has no Take over on a VM that shows only its 4 fps picture. */
export const NO_LIVE_PICTURE = "No live picture to drive";

/**
 * The delay's numbers, as the stream measures them (a ping the relay answers, the worker's arrival to draw): each
 * left out until it is known. With no `delayMs` the delay is not drawn at all.
 */
export interface BarReading {
  delayMs?: number;
  fps?: number;
  picture?: { width: number; height: number; scale?: number };
  link?: "good" | "poor";
}

/** The VM's Size and Detail, as the bar's menu reads and sets them: the host's choice and the press that changes it. */
export interface VmScreenSeam {
  screen: VmScreenPick | null;
  detail: VmDetail | null;
  /** Windows takes a new size now (live resize); else the rows are off with `reason` as their line */
  canResize: boolean;
  onPick: (pick: { screen: VmScreenPick } | { detail: VmDetail }) => void;
}

/** The menu's Size rows. */
const SIZE_WORDS: Record<VmScreenPick, string> = { fit: "Fit to window", "1280x800": "1280 × 800", "1920x1200": "1920 × 1200", "2560x1600": "2560 × 1600" };
/** Why Size and Detail are off. */
export const NO_RESIZE = "Set Screen size to Fits my window in Settings, Windows VM";
export const THREAD_HOLDS = "A thread is using it";

/**
 * The glyph a computer wears: the Windows VM's screen, the box's page, and a window its machine's own glyph, as
 * `HostGlyph` draws that machine (a laptop for a Mac, the desktop for a PC, the same as the Windows VM's).
 */
export const glyphOf = (tile: Pick<ComputerTile, "computer" | "browser"> | null, machine?: HostKind): "screen" | "page" | "mac" | "pc" =>
  !tile || tile.computer.startsWith("vm:") ? "screen" : tile.browser ? "page" : machine === "pc" ? "pc" : "mac";
/** Each glyph's drawing: the bar's and Screens' list's (surfaces/computers/ScreenList.tsx), so a row and the bar it stages wear one. */
export const GLYPHS = { screen: Desktop, page: Globe, mac: Laptop, pc: Desktop } as const;
/** The glyph on the title's line: its box the line's height, so it sits on the title whether a sentence stands under it or not. */
function Glyph({ tile, small }: { tile: ComputerTile | null; small: boolean }) {
  // a window is on the machine that runs it: the Mac a box thread drives over the bridge, else the thread's host
  const machine = tile ? (tile.entry.row.macPeer ?? tile.entry.host) : undefined;
  const platform = useHostPlatform(machine);
  const kind = glyphOf(tile, hostKind(platform));
  const Icon = GLYPHS[kind];
  return (
    <span data-glyph={kind} className={cn("flex shrink-0 items-center text-muted-foreground", small ? "h-4" : "h-4.5")}>
      {/* A window wears its machine's mark, as a thread's row does (HostGlyph). */}
      {(kind === "mac" || kind === "pc") && machine ? (
        <HostMarkIcon environmentId={machine} kind={hostKind(platform)} className="size-3.5" />
      ) : (
        <Icon aria-hidden className="size-3.5" />
      )}
    </span>
  );
}

/**
 * A quiet icon button with a tip, for the bar's views (Pop out, Full screen, back, close). `fold`: it gives way under
 * 640px; `"last"`: under 400px, the press that goes last (Full screen, which a click on the picture also opens).
 */
export function ViewButton({ label, onClick, children, fold = false }: { label: string; onClick: (event: MouseEvent<HTMLButtonElement>) => void; children: ReactNode; fold?: boolean | "last" }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="icon-sm" className={cn("text-muted-foreground hover:text-foreground", fold === "last" ? FOLD_LAST : fold && FOLD)} aria-label={label} onClick={onClick} />}>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** What gives way first on a narrow bar: the delay and Pop out, whole. */
export const FOLD = "@max-[640px]/bar:hidden";
/** What gives way last, under 400px of bar: Full screen, so the title reads whole beside Take over and Stop. */
export const FOLD_LAST = "@max-[400px]/bar:hidden";

/** The press runner every control of the bar shares: one at a time, a failure as a toast naming the computer. */
function usePress(title: string) {
  const [busy, setBusy] = useState<string | null>(null);
  const pressing = useRef(false);
  const press = (which: string, run: () => Promise<unknown>, failed: string, said?: (why: string, err: unknown) => boolean): void => {
    if (pressing.current) return;
    pressing.current = true;
    setBusy(which);
    void run()
      // The toast's two lines, as every failed act's: what failed, then the computer and why in Work's words, never the
      // host's raw text (a path, a method, a stack), which leaves the computer's name alone. `said`: a place that says
      // the why itself (the bar's status line), which then needs no toast.
      .catch((err: unknown) => {
        const why = workErrorWords(err);
        if (said?.(why, err)) return;
        const prefix = new RegExp(`^${failed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[.:\\s]*`, "i");
        const detail = why ? why.replace(prefix, "").trim() : "";
        return loadToast().then((toast) => toast.error(failed, { description: detail ? `${title}: ${detail}` : title }));
      })
      .finally(() => {
        pressing.current = false;
        setBusy(null);
      });
  };
  return { busy, press };
}

/**
 * Take over (where the computer takes input from its picture) and Stop; while he drives, Hand back alone, the one
 * primary, with the chord that leaves the picture as a key cap (gone under 400px of bar). `onTookOver` runs as the press begins, so the picture
 * can take the keyboard as soon as it is his. `held`: the host's link is down past its grace, so each press stays
 * where it is, disabled, the link's words its tip (Stop with them: it is never taken away from someone who may stop).
 * A press this window's key may not use (`computer.drive`, `computer.stop`, a VM's wake) is not drawn.
 */
export function StageControls({ tile, onTookOver, onStopWatching, small = false, held = null }: { tile: ComputerTile; onTookOver?: () => void; onStopWatching?: () => void; small?: boolean; held?: string | null }) {
  const { busy, press } = usePress(tile.title);
  const host = tile.entry.host;
  const key = takeOverKey(tile);
  const takeState = useTakeOverState(key);
  const taking = busy === "take" || takeState.status === "taking";
  const mayDrive = useLinkMay(host, "computer.drive");
  const mayStop = useLinkMay(host, "computer.stop");
  // Take over on the Windows VM wakes it first
  const mayWake = useLinkMay(host, "work.winvm.wake");
  // a whole screen at its lock screen cannot be driven: nothing there unlocks from the picture
  const locked = useScreenLocked(tile.screen ? host : "");
  // nor one whose computer is offline, asleep or no longer lets this one in: its plate says which
  const away = screenCannotShow(useHostState(tile.screen ? host : null)?.link);
  // Keep the busy secondary Take over control until the drive stream is confirmed live (one predictable transition into Hand back).
  if (tile.driving && !taking)
    return !mayDrive ? null : (
      <HeldTip held={held}>
        <Button size={small ? "xs" : "sm"} data-hand-back disabled={!!busy || !!held} onClick={() => press("back", () => handBack(tile), "Couldn't hand it back")}>
          <BusyLabel busy={busy === "back"} label="Hand back" />
          {small ? null : (
            // Under 400px of bar the key cap goes first, so the computer's name reads beside Hand back.
            <Kbd size="sm" aria-hidden="true" className={cn("border-transparent bg-transparent text-primary-foreground", FOLD_LAST)}>
              {keyHint(LEAVE_CHORD)}
            </Kbd>
          )}
        </Button>
      </HeldTip>
    );
  if (tile.screen) return <ScreenControls tile={tile} sharp={tile.screen.sharp} take={mayDrive && !locked && !away} busy={taking ? "take" : busy} press={press} onTookOver={onTookOver} onStopWatching={onStopWatching} small={small} held={held} />;
  const stop = <Button variant="ghost" size="icon-sm" className="text-muted-foreground hover:text-foreground" aria-label={`Stop ${tile.title}`} disabled={!!busy || taking || !!held} onClick={() => press("stop", () => stopComputer(tile.entry), "Couldn't stop it")} />;
  const square = <Square className="size-2.5 fill-current" />;
  return (
    <>
      {canTakeOver(tile) && mayDrive && (!tile.vm || mayWake) ? (
        <HeldTip held={held}>
          <Button
            variant="secondary"
            size={small ? "xs" : "sm"}
            disabled={!!busy || taking || !!held}
            onClick={() =>
              press(
                "take",
                async () => {
                  clearTakeOverState(key);
                  onTookOver?.();
                  await takeOver(tile);
                },
                "Couldn't take over",
                small
                  ? undefined
                  : (_why, err) => {
                      // `runTakeOver` already worded and armed the 2-minute failure state via `workErrorWords` + `setKeyState`.
                      if (takeOverStore.getState().byKey[key]?.status !== "failed") {
                        void formatTakeOverError(err, tile).then((reason) => setTakeOverFailed(key, reason));
                      }
                      return true;
                    },
              )
            }
          >
            <BusyLabel busy={taking} label="Take over" />
          </Button>
        </HeldTip>
      ) : null}
      {/* an idle page has nothing running to stop; held, its tip is the link's words in place of "Stop" */}
      {tile.idle || !mayStop ? null : held ? (
        <HeldTip held={held}>{cloneElement(stop, {}, square)}</HeldTip>
      ) : (
        <Tooltip>
          <TooltipTrigger render={stop}>{square}</TooltipTrigger>
          <TooltipContent>Stop</TooltipContent>
        </Tooltip>
      )}
    </>
  );
}

/**
 * A whole screen's presses (docs/DESIGN.md "Computers", "The bar"): Sharper, which sends it at 2,560 in place of 1,920
 * and opens its stream again; Take over, which its computer judges (it refuses while he uses it there, unless he allowed
 * that there); and on Screens' stage Stop watching, which clears his pick: the stage says "Pick a computer" and the
 * stream closes. Nothing runs on it to stop. The pop-out and full screen have their own way out, so no Stop watching.
 */
function ScreenControls({ tile, sharp, take, busy, press, onTookOver, onStopWatching, small, held }: { tile: ComputerTile; sharp: boolean; take: boolean; busy: string | null; press: ReturnType<typeof usePress>["press"]; onTookOver?: () => void; onStopWatching?: () => void; small: boolean; held: string | null }) {
  const env = tile.entry.host;
  return (
    <>
      <Tip label="Send the screen at 2,560 pixels in place of 1,920">
        <Toggle
          size="sm"
          className={cn("px-2", FOLD)}
          pressed={sharp}
          onPressedChange={(on) => {
            setScreenSharp(env, on);
            videoStreams.reopen(env, tile.computer);
          }}
        >
          Sharper
        </Toggle>
      </Tip>
      {take ? (
        <HeldTip held={held}>
          <Button
            variant="secondary"
            size={small ? "xs" : "sm"}
            disabled={!!busy || !!held}
            onClick={() =>
              press(
                "take",
                async () => {
                  setScreenRefused(tile.entry.host, null);
                  clearTakeOverState(takeOverKey(tile));
                  onTookOver?.();
                  await takeOver(tile);
                },
                "Couldn't take over",
                // the computer's why stays on the bar's line where he looks; the pop-out has no line, so its toast says it
                small
                  ? undefined
                  : (_why, err) => {
                      // `runTakeOver` already worded and recorded the failure once in both `takeOverStore` and `screensStore.refused`.
                      const key = takeOverKey(tile);
                      if (takeOverStore.getState().byKey[key]?.status !== "failed") {
                        void formatTakeOverError(err, tile).then((line) => {
                          setScreenRefused(tile.entry.host, line);
                          setTakeOverFailed(key, line);
                        });
                      }
                      return true;
                    },
              )
            }
          >
            <BusyLabel busy={busy === "take"} label="Take over" />
          </Button>
        </HeldTip>
      ) : null}
      {onStopWatching ? (
        <ViewButton
          label="Stop watching"
          onClick={() => {
            clearPick();
            onStopWatching();
          }}
        >
          <X className="size-4" />
        </ViewButton>
      ) : null}
    </>
  );
}

/** The keys a person's own keyboard cannot send into the Windows VM from here, by HID usage code: pressed in order, let go in reverse. */
export const VM_KEYS: readonly { id: string; label: string; keys: readonly number[] }[] = [
  { id: "windows", label: "Windows key", keys: [227] },
  { id: "ctrl-alt-del", label: "Ctrl+Alt+Del", keys: [224, 226, 76] },
  { id: "alt-tab", label: "Alt+Tab", keys: [226, 43] },
];

/** The picture he drives nearest to an element of its bar: the stage's, full screen's, the pop-out's. */
export function pictureNear(el: Element | null): HTMLElement | null {
  for (let n = el?.parentElement ?? null; n; n = n.parentElement) {
    const picture = n.querySelector<HTMLElement>('[role="application"]');
    if (picture) return picture;
  }
  return null;
}

/**
 * While he drives the Windows VM: one quiet button with the keys his own keyboard would keep for itself. A pick gives
 * the keyboard back to the picture, so the next keys he types go to the VM (Start opened by the Windows key takes them).
 */
function KeysMenu({ tile, held, onOpenChange }: { tile: ComputerTile; held: string | null; onOpenChange?: (open: boolean) => void }) {
  const button = useRef<HTMLButtonElement>(null);
  const back = { get current() { return pictureNear(button.current) ?? button.current; } };
  if (held) return <HeldButton held={held} label="Keys" icon={Keyboard} />;
  return (
    <RowsMenu
      finalFocus={back}
      label="Keys"
      align="end"
      tip={{ label: "Keys" }}
      onOpenChange={onOpenChange}
      rows={VM_KEYS.map((k) => ({ kind: "item" as const, id: k.id, label: k.label }))}
      onPick={(id) => {
        const chord = VM_KEYS.find((k) => k.id === id);
        if (!chord || !tile.entry.previewHost || !tile.entry.previewKey) return;
        void pressKeys(tile.entry.previewHost, tile.entry.previewKey, chord.keys).then((sent) => {
          if (!sent) void loadToast().then((toast) => toast.error("Couldn't send the keys", { description: tile.title }));
        });
      }}
      trigger={
        <Button ref={button} variant="ghost" size="icon-sm" className="text-muted-foreground hover:text-foreground" aria-label="Keys">
          <Keyboard className="size-4" />
        </Button>
      }
    />
  );
}

/** The delay as the bar says it: the number, or "Link poor" in its place. */
export const delayWords = (reading: BarReading): string => (reading.link === "poor" ? "Link poor" : `${Math.round(reading.delayMs ?? 0)} ms`);

/**
 * The delay: a quiet number that opens to what it is made of. Drawn only once the stream has a number; on a poor link
 * the number gives way to "Link poor", and opened it says why and offers Faster where the computer has it and this
 * window's key may change it (the bar gives `onFaster` only then). `held`: the host's link is down past its grace, so
 * Use Faster stays, disabled, the link's words its tip.
 */
export function DelayButton({ reading, onFaster, held = null, onOpenChange }: { reading: BarReading; onFaster?: () => void; held?: string | null; onOpenChange?: (open: boolean) => void }) {
  const [open, setOpen] = useState(false);
  if (reading.delayMs === undefined) return null;
  const poor = reading.link === "poor";
  const rows: [string, string][] = [["Delay", `${Math.round(reading.delayMs)} ms`]];
  if (reading.fps !== undefined) rows.push(["Frames", `${Math.round(reading.fps)} a second`]);
  if (reading.picture) rows.push(["Picture", `${reading.picture.width} × ${reading.picture.height}${reading.picture.scale && reading.picture.scale !== 1 ? `, ${Math.round(reading.picture.scale * 100)}%` : ""}`]);
  if (reading.link === "good") rows.push(["Link", "Good"]);
  return (
    <LazyPopover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        onOpenChange?.(next);
      }}
      align="end"
      label="Delay"
      className="w-62 gap-0 p-3"
      trigger={
        <Button variant="ghost" size="sm" data-slot="computer-delay" aria-label={poor ? "Link poor, details" : `Delay ${Math.round(reading.delayMs)} ms, details`} className={cn("px-2 text-xs tabular-nums", poor ? "text-foreground" : "text-muted-foreground hover:text-foreground", FOLD)}>
          {delayWords(reading)}
        </Button>
      }
    >
      {poor ? (
        <div className="mb-2 flex flex-col gap-1">
          <span className="text-[13px] leading-5 font-medium">The link is slow</span>
          <span className="text-xs leading-4 text-muted-foreground">Frames reach this computer late.{onFaster ? " Faster reduces the picture size." : ""}</span>
        </div>
      ) : null}
      <dl className="m-0 flex flex-col text-[13px]">
        {rows.map(([name, value]) => (
          <div key={name} className="flex h-6 items-center justify-between gap-6">
            <dt className="text-muted-foreground">{name}</dt>
            <dd className="m-0 tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {poor && onFaster ? (
        <HeldTip held={held} className="mt-2 w-full">
          <Button
            variant="secondary"
            size="sm"
            className={held ? "w-full" : "mt-2 w-full"}
            disabled={!!held}
            onClick={() => {
              onFaster();
              setOpen(false);
            }}
          >
            Use Faster
          </Button>
        </HeldTip>
      ) : null}
    </LazyPopover>
  );
}

/** The Windows VM's Size and Detail as the host says them, and the press that sets them (`work.winvm.settings`). */
export function vmScreenSeam(host: string, vm: VmState | undefined): VmScreenSeam | null {
  const display = vm?.display;
  if (!display) return null;
  return {
    screen: display.screen,
    detail: display.detail,
    canResize: display.canResize,
    onPick: (pick) =>
      void setVmScreen(host, pick).catch((err: unknown) => loadToast().then((toast) => toast.error(hostFailure(host, err, "did not change the Windows VM's screen", true)))),
  };
}

export interface VmMenuProps {
  host: string;
  /** the machine's state: awake, asleep… */
  state: VmState["state"];
  /** a thread holds it now: Size, Detail and Restart wait for it */
  held: boolean;
  /** Size and Detail; null where the host does not say them */
  screen: VmScreenSeam | null;
  /** the host's link is down past its grace: the menu's button stays, disabled, these words its tip */
  linkHeld?: string | null;
  onOpenChange?: (open: boolean) => void;
}

/** A menu's icon button while its host's link is down: in its place, disabled, the link's words its tip (`HeldTip`). */
function HeldButton({ held, label, icon: Icon }: { held: string; label: string; icon: typeof Keyboard }) {
  return (
    <HeldTip held={held}>
      <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={label} disabled>
        <Icon className="size-4" />
      </Button>
    </HeldTip>
  );
}

/** The menu's rows, pure: what the machine itself can do, with what this window's key may not left out. */
export function vmMenuRows({ state, held, screen, may }: Pick<VmMenuProps, "state" | "held" | "screen"> & { may: { admin: boolean; operate: boolean } }): MenuRow[] {
  const rows: MenuRow[] = [];
  if (screen && may.admin) {
    const off = !screen.canResize ? NO_RESIZE : held ? THREAD_HOLDS : null;
    rows.push({ kind: "label", label: "Size" });
    for (const pick of VM_SCREEN_PICKS) rows.push({ kind: "item", id: `screen:${pick}`, label: SIZE_WORDS[pick], checked: screen.screen === pick, ...(off ? { disabled: true, reason: off } : {}) });
    rows.push({ kind: "sep" }, { kind: "label", label: "Detail" });
    for (const detail of ["sharp", "faster"] as const) rows.push({ kind: "item", id: `detail:${detail}`, label: detail === "sharp" ? "Sharp" : "Faster", checked: screen.detail === detail, ...(off ? { disabled: true, reason: off } : {}) });
    // Off for want of live resize: the one press that turns it on, Screen size on the Windows VM's page.
    if (!screen.canResize) rows.push({ kind: "item", id: "screen-settings", label: "Open Settings", icon: Settings });
    rows.push({ kind: "sep" });
  }
  if (may.operate) {
    if (state === "awake") rows.push({ kind: "item", id: "sleep", label: "Sleep", icon: Moon }, { kind: "item", id: "restart", label: "Restart Windows…", icon: RefreshCw, ...(held ? { disabled: true, reason: THREAD_HOLDS } : {}) });
    rows.push({ kind: "item", id: "sign-in", label: "Sign in to Office and OneDrive…", icon: LogIn });
  }
  rows.push({ kind: "item", id: "points", label: "Restore points…", icon: RotateCcw });
  return rows;
}

/** One menu for what the Windows VM itself can do: Size, Detail, Sleep or Wake, Restart, the sign-in and the restore points. */
export function VmMenu({ host, state, held, screen, linkHeld = null, onOpenChange }: VmMenuProps) {
  const admin = useLinkMay(host, "work.winvm.settings");
  const operate = useLinkMay(host, "work.winvm.wake");
  const [points, setPoints] = useState(false);
  const rows = vmMenuRows({ state, held, screen, may: { admin, operate } });
  const fail = (act: string) => (err: unknown) => void loadToast().then((toast) => toast.error(hostFailure(host, err, act, true)));
  return (
    <>
      {linkHeld ? (
        <HeldButton held={linkHeld} label="Windows VM" icon={MoreHorizontal} />
      ) : (
      <RowsMenu
        label="Windows VM"
        align="end"
        tip={{ label: "Size, sleep and more" }}
        onOpenChange={onOpenChange}
        rows={rows}
        onPick={(id) => {
          if (id === "screen-settings") return requestSettings("winvm", "winvm.screen");
          if (id.startsWith("screen:")) return screen?.onPick({ screen: id.slice(7) as VmScreenPick });
          if (id.startsWith("detail:")) return screen?.onPick({ detail: id.slice(7) as VmDetail });
          if (id === "sleep") return void sleepVm(host).catch(fail("did not put the Windows VM to sleep"));
          if (id === "restart")
            return void confirmAction({ title: "Restart Windows?", body: "Save your work in it first. Sign-ins stay.", action: "Restart" }).then(
              (ok) => ok && restartVm(host).catch(fail("did not restart Windows")),
            );
          if (id === "sign-in") return void signInOnVm(host).catch(fail("did not bring up the sign-in"));
          if (id === "points") setPoints(true);
        }}
        trigger={
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground hover:text-foreground" aria-label="Windows VM">
            <MoreHorizontal className="size-4" />
          </Button>
        }
      />
      )}
      {points ? <VmPoints host={host} onClose={() => setPoints(false)} /> : null}
    </>
  );
}

/** The restore points' dialog from the bar: Settings' own, over the points read from the host and kept current. */
function VmPoints({ host, onClose }: { host: string; onClose: () => void }) {
  const link = useMemo(() => registry.linkOf(host), [host]);
  const admin = useLinkMay(host, "work.winvm.settings");
  const [state, setState] = useState<WinvmState | null>(null);
  const [points, setPoints] = useState<WinvmPoint[]>([]);
  useEffect(() => {
    void link.request<WinvmState>("work.winvm.state", {}).then(setState, () => onClose());
    void link.request<{ points: WinvmPoint[] }>("work.winvm.points", {}).then((p) => setPoints(p.points), () => undefined);
    return link.onPush((push) => {
      if (push.push === "work.winvm") setState(push.state as WinvmState);
      if (push.push === "work.winvm.points") setPoints(push.points as WinvmPoint[]);
    });
  }, [link, onClose]);
  return state ? <PointsDialog env={host} state={state} points={points} admin={admin} onClose={onClose} /> : null;
}

/**
 * The status sentence's facts, in order: the step's own words (or "You are driving", or a card's question), "No live
 * picture to drive" on a VM with only its 4 fps picture, then where it runs, lower case in the middle of the line
 * (`nameInLine`). A card's question goes without the place: a question mark and a comma do not meet, and the strip and
 * the thread say where.
 */
export function barSentence(tile: ComputerTile | null, where?: string | null, failed?: string | null): string[] {
  if (!tile) return [];
  // a refused or failed Take over says why in place of the line: the computer's name is the title above it
  const refused = tile.screen?.refused ?? failed;
  if (refused && !tile.driving) return [refused];
  const line = tileLine(tile);
  const asking = !!tile.entry.row.asking && !tile.driving;
  const place = asking ? null : where === undefined ? tile.where : where;
  const lead = [line, tile.pictureOnly && !tile.driving ? NO_LIVE_PICTURE : null].filter((w): w is string => !!w);
  return place ? [...lead, lead.length ? nameInLine(place) : place] : lead;
}

/**
 * The sentence on one 16px line: only the first fact cuts, at its end; a fact that does not fit after it drops whole to
 * a second line the box hides, its comma with it (the comma leads each later fact, so none is left hanging). Whatever
 * gave way reads in the line's tip. It stands 2px under the title, on the title's edge.
 */
export function BarSentence({ parts, words }: { parts: ReactNode[]; words: string[] }) {
  const [el, ref] = useState<HTMLElement | null>(null);
  const [cut, setCut] = useState(false);
  const whole = words.join(", ");
  useLayoutEffect(() => {
    if (!el) return;
    const first = el.firstElementChild as HTMLElement | null;
    const measure = () => setCut(el.scrollHeight > el.clientHeight + 1 || (!!first && first.scrollWidth > first.clientWidth));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [el, whole]);
  if (!parts.length) return null;
  const line = (
    <span ref={ref} data-slot="facts" data-bar-sentence className="flex h-4 min-w-0 flex-wrap overflow-hidden text-xs leading-4 whitespace-nowrap text-muted-foreground tabular-nums">
      {parts.map((part, i) => (
        <span key={`${i}:${words[i]}`} className={i === 0 ? "min-w-0 truncate" : "shrink-0 before:me-1 before:content-[',']"}>
          {part}
        </span>
      ))}
    </span>
  );
  return cut ? <Tip label={whole}>{line}</Tip> : line;
}

export interface ComputerBarProps {
  /** null: the computer left (full screen and the pop-out keep their bar for the way out) */
  tile: ComputerTile | null;
  /**
   * The host's link words while it is down past its grace (`useHostHeld`), which the bar reads for itself; given, a
   * fixture's, it stands in for the registry's. Every press that goes to the host is held while it is set.
   */
  held?: string | null;
  /** the name to show with no tile */
  name?: string;
  /** a press on the title: the thread */
  onOpenSession?: (threadId: string, host: string) => void;
  onTookOver?: () => void;
  /** Screens' stage alone: a whole screen's Stop watching, after its pick is cleared */
  onStopWatching?: () => void;
  /** where it runs, or null where the picture already names the machine */
  where?: string | null;
  /** the delay's numbers, as far as they are known */
  reading?: BarReading | null;
  /** Faster, offered from a poor link's delay */
  onFaster?: () => void;
  /** the VM's state on its host: its menu; none for a computer that is not the Windows VM, or in the pop-out */
  vm?: VmState | null;
  screen?: VmScreenSeam | null;
  /** in place of Take over: the press a computer that is not set up has */
  action?: ReactNode;
  /** the views at its end: Pop out and Full screen, Leave full screen, Back to the page and Close */
  views?: ReactNode;
  /** a menu or the delay opened or closed: a floating bar stays while one is open */
  onMenuOpen?: (open: boolean) => void;
  /** the pop-out's smaller controls */
  small?: boolean;
  /** it gives way by its own width (the page, the pop-out); afloat it is narrow by design and keeps every part */
  fold?: boolean;
  className?: string;
}

/**
 * The bar. Its title leads (13px medium on an 18px line) with the status sentence 2px under it on its edge (12px muted on
 * 16px, the driving words and a card's question in foreground), 36px in the 40px row; every press sits at its end,
 * always shown. The pop-out keeps its one 12px title line.
 */
export function ComputerBar({ tile, held: given, name, onOpenSession, onTookOver, onStopWatching, where, reading, onFaster, vm, screen = null, action, views, onMenuOpen, small = false, fold = true, className }: ComputerBarProps) {
  const linkHeld = useHostHeld(tile?.entry.host);
  const held = given === undefined ? linkHeld : given;
  // Use Faster sets the VM's Detail (`work.winvm.settings`, admin), as the VM menu's Size and Detail do
  const mayResize = useLinkMay(tile?.entry.host ?? "", "work.winvm.settings");
  const takeState = useTakeOverState(tile ? takeOverKey(tile) : null);
  const taking = takeState.status === "taking";
  // Keep the bar's previous status line until Take over confirms control is real (no premature "You are driving").
  const confirmedDriving = !!tile?.driving && !taking;
  const shownTile = tile && tile.driving && taking ? { ...tile, driving: false } : tile;
  const line = shownTile ? tileLine(shownTile) : null;
  const asking = !!shownTile?.entry.row.asking && !confirmedDriving;
  // the Windows VM and a whole screen are no thread's: their names are no link
  const thread = tile && !tile.entry.row.threadId.startsWith("vm:") && !tile.screen ? tile.entry.row.threadId : null;
  const title = tile?.title ?? name ?? "";
  const vmHere = !!tile?.computer.startsWith("vm:");
  const state = vm?.state ?? (vmHere ? "awake" : null);
  const failed = !confirmedDriving && takeState.status === "failed" ? takeState.reason : null;
  const words = barSentence(shownTile, where, failed);
  const loud = (w: string) => (line && w === line && (confirmedDriving || asking)) || w === shownTile?.screen?.refused || (failed !== null && w === failed);
  const parts: ReactNode[] = words.map((w, i) => (i === 0 && loud(w) ? <span className="text-foreground">{w}</span> : w));
  const titleLine = small ? "h-4 text-xs leading-4" : "h-4.5 text-[13px] leading-4.5";
  return (
    <div data-slot="computer-bar" className={cn(fold && "@container/bar", "flex h-10 min-w-0 flex-1 items-center gap-1 ps-3 pe-2", className)}>
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <Glyph tile={tile} small={small} />
        <div data-slot="computer-bar-words" className="flex min-w-0 flex-1 flex-col gap-0.5">
          <TruncateTip text={title}>
            {thread && onOpenSession ? (
              <Button variant="link" size="xs" className={cn("max-w-full justify-start self-start p-0 font-medium text-foreground after:absolute after:inset-x-0 after:-inset-y-1 after:content-['']", titleLine)} onClick={() => onOpenSession(thread, tile!.entry.host)}>
                <span className="truncate">{title}</span>
              </Button>
            ) : (
              <span className={cn("truncate font-medium", titleLine)}>{title}</span>
            )}
          </TruncateTip>
          {small ? null : <BarSentence parts={parts} words={words} />}
        </div>
      </div>
      <span data-slot="computer-reads" className="flex shrink-0 items-center gap-0.5">
        {reading ? <DelayButton reading={reading} onFaster={mayResize ? onFaster : undefined} held={held} onOpenChange={onMenuOpen} /> : null}
        {confirmedDriving && vmHere ? <KeysMenu tile={tile!} held={held} onOpenChange={onMenuOpen} /> : null}
        {vm && tile && state && state !== "none" && state !== "setting-up" && !small ? (
          <VmMenu host={tile.entry.host} state={state} held={!!thread && !confirmedDriving} screen={screen} linkHeld={held} onOpenChange={onMenuOpen} />
        ) : null}
      </span>
      {tile && (action || vm?.state !== "none") ? (
        <span data-slot="computer-controls" className="ms-2 flex shrink-0 items-center gap-1">
          {action ?? <StageControls tile={tile} onTookOver={onTookOver} onStopWatching={onStopWatching} small={small} held={held} />}
        </span>
      ) : null}
      {views ? <span className="ms-2 flex shrink-0 items-center gap-0.5">{views}</span> : null}
    </div>
  );
}

/**
 * Wake, for a VM he put to sleep himself: the page waits for this press rather than waking it. Held in place while the
 * host's link is down past its grace; not drawn for a key that may not wake it.
 */
export function WakeButton({ host, held: given }: { host: string; held?: string | null }) {
  const { busy, press } = usePress("Windows VM");
  const linkHeld = useHostHeld(host);
  const held = given === undefined ? linkHeld : given;
  const may = useLinkMay(host, "work.winvm.wake");
  if (!may) return null;
  return (
    <HeldTip held={held}>
      <Button variant="secondary" size="sm" disabled={!!busy || !!held} onClick={() => press("wake", () => wakeVm(host), "Couldn't wake the Windows VM")}>
        <BusyLabel busy={!!busy} label="Wake" />
      </Button>
    </HeldTip>
  );
}

/** Settings, Windows VM, where a VM that is not set up is set up: the bar's one press for it. */
export function OpenSettingsButton() {
  return (
    <Button variant="secondary" size="sm" onClick={() => requestSettings("winvm")}>
      Open Settings
    </Button>
  );
}
