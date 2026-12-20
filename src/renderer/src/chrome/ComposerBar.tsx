import { keyHint, modKey } from "../lib/keys";
import { useState, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import { BusyLabel, Button } from "../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "../components/ui/lazy-menus";
import { Kbd } from "../components/ui/kbd";
import { Spinner } from "../components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import { compactFirstHint, composerActionHint, composerActionLabel, type ComposerIntent } from "../lib/composerAction";
import { SwapIcon } from "../motion/IconSwap";
import { sessionStore } from "../lib/tcserver/store";
import type { HarnessId, RuntimeMode } from "../lib/session";
import { AccessPicker } from "./AccessPicker";
import { HeldTip } from "../components/heldTip";
import { ArrowUp, AtSign, CornerDownRight, ListPlus, PanelLeft, Paperclip, Pause, Plus, Slash } from "./icons";

/**
 * The quiet row under the composer's box, 4px below it and 24px tall
 * (docs/DESIGN.md "The transcript"): the model button on the left, the
 * context meter (an existing thread with a reading) and the permission mode
 * (absent for fx, which has none) on the right, ghost controls in 12px muted
 * text. It is always there, so nothing moves on focus; its edges are the
 * box's. It is the `composer-bar` size container, so a narrow box gives way
 * in order: the free space, then the meter's percent (under 25rem, down to
 * its ring), then the model's effort word and a Google account (under 23rem), then the mode's
 * label (under 20rem, down to its icon), then the model's name (under 9rem,
 * down to its harness icon), then Compact's word, down to its glyph (under 16rem). Every
 * control fits a 220px box. The `+` menu
 * and Send sit in the box, on the field's bottom line. The Composer's one
 * TooltipProvider spans the box and this row.
 */
export function ComposerBar({
  harness,
  model,
  account,
  runtimeMode,
  onRuntimeModeChange,
  onClose,
  context,
  compact,
  accessModes,
  accessHeld = null,
}: {
  harness: HarnessId;
  /** The model button and its menu. */
  model: ReactNode;
  /** An Antigravity thread's Google account (GoogleAccountControl), after the model. */
  account?: ReactNode;
  runtimeMode: RuntimeMode;
  onRuntimeModeChange: (mode: RuntimeMode) => void;
  onClose: () => void;
  /** The context meter, before the permission mode. */
  context?: ReactNode;
  /** Compact in one press (`CompactNow`), first of the right-hand controls so its arrival moves none of them. */
  compact?: ReactNode;
  /** The modes this window's key may give; null when it may set none (the select is not drawn). */
  accessModes?: readonly RuntimeMode[] | null;
  /** A thread's host away (D5): a pick would go to it, so the select is held, this its tooltip. */
  accessHeld?: string | null;
}) {
  return (
    <div data-composer-bar className="@container/composer-bar mt-1 flex h-6 min-w-0 items-center gap-1 px-1.5">
      {model}
      {account}
      <div className="ms-auto flex shrink-0 items-center gap-1">
        {compact}
        {context}
        {harness !== "fx" && accessModes !== null ? (
          <HeldTip held={accessHeld}>
            <AccessPicker quiet value={runtimeMode} onChange={onRuntimeModeChange} onClose={onClose} modes={accessModes} disabled={!!accessHeld} />
          </HeldTip>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Open beside chat…, first in the `+` menu: drawn only for a composer inside a thread's own seat (CanvasSeat marks it
 * `data-beside-seat`), so a chat docked beside a file or a mail, whose pane is that file's, has no row that opens
 * nowhere to be seen. Read as the menu opens: the content mounts then.
 */
function BesideRow({ fieldOf, onOpen }: { fieldOf: () => HTMLElement | null; onOpen: () => void }) {
  if (!fieldOf()?.closest("[data-beside-seat]")) return null;
  return (
    <DropdownMenuItem onClick={onOpen}>
      <PanelLeft />
      Open beside chat…
      <DropdownMenuShortcut aria-hidden>
        <Kbd size="sm">{keyHint("alt+mod+O")}</Kbd>
      </DropdownMenuShortcut>
    </DropdownMenuItem>
  );
}

/** The box's `+` (28px, at the field's bottom-left): attach, mention and the
 *  skills list, the three ways to add to a message; in a master's composer,
 *  Also send to, which adds the threads it goes to. */
export function AddMenu({
  attachable,
  onAttach,
  onInsert,
  fieldOf,
  work = false,
  onOpenBeside,
  also,
}: {
  /** A master's Also send to (chrome/AlsoSend.tsx), last in the menu. */
  also?: ReactNode;
  attachable: boolean;
  onAttach: () => void;
  onInsert: (mark: "@" | "/") => void;
  fieldOf: () => HTMLElement | null;
  /** A Work thread's `@` finds Work's things first: the row names them. */
  work?: boolean;
  /** An existing Work thread's Open beside chat… (lib/besidePort.ts): a row only where its pane is beside this composer. */
  onOpenBeside?: () => void;
}) {
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              render={<Button variant="ghost" size="icon-sm" aria-label="Add" className="text-muted-foreground hover:text-foreground aria-expanded:text-foreground" />}
            />
          }
        >
          <Plus className="size-4" />
        </TooltipTrigger>
        <TooltipContent>Add</TooltipContent>
      </Tooltip>
      {/* Each row one 28px line: the popup takes its longest row's width, never wraps a label to two lines. */}
      <DropdownMenuContent side="top" align="start" finalFocus={() => fieldOf()} data-add-menu className="whitespace-nowrap" aria-label="Add">
        {onOpenBeside ? <BesideRow fieldOf={fieldOf} onOpen={onOpenBeside} /> : null}
        {/* A harness that takes no files has no row for them: never a dead one. */}
        {attachable ? (
          <DropdownMenuItem onClick={onAttach}>
            <Paperclip />
            Attach files
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onClick={() => onInsert("@")}>
          <AtSign />
          {work ? "Mention a task, mail, file or thread" : "Mention a file or thread"}
          {/* The key that opens the same list from the field, so the placeholder need not say it. */}
          <DropdownMenuShortcut aria-hidden>
            <Kbd size="sm">@</Kbd>
          </DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onInsert("/")}>
          <Slash />
          Skills and commands
          <DropdownMenuShortcut aria-hidden>
            <Kbd size="sm">/</Kbd>
          </DropdownMenuShortcut>
        </DropdownMenuItem>
        {also}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The composer's surface: the box's fill and hairline, shared by the
 *  checkpoint strip that sits on its top edge (chrome/SessionReview.tsx). */
export const COMPOSER_SURFACE = "border border-border bg-card";

/** Whether the draft's controls under the box (project, host, type) show: on
 *  the shell's new-thread screen and on a thread with no message yet. After
 *  the first message the branch stays there alone; the type is the thread
 *  menu's Type submenu. */
export function useDraftRow(sessionId: string | undefined, shell = false): boolean {
  return useSyncExternalStore(
    sessionStore.subscribe,
    // A subagent is never a draft, rows or none: its parent started it with its task.
    () => shell || !sessionId || (!sessionStore.metaOf(sessionId)?.parentId && (sessionStore.get(sessionId)?.blocks.length ?? 0) === 0),
  );
}

const GLYPH = { send: ArrowUp, queue: ListPlus, steer: CornerDownRight, pause: Pause, compact: ArrowUp, answer: ArrowUp } as const;

/**
 * The composer's one primary: its glyph is what Enter would do (send,
 * queue, steer, or pause when the box is empty mid-turn), swapping through
 * `SwapIcon` on a change; disabled and enabled ease their opacity. Its
 * tooltip names the intent and, mid-turn, the other key; on a thread that
 * can compact, ⌥⏎ too.
 */
export function SendButton({
  intent,
  disabled,
  compactable = false,
  command = false,
  words = null,
  busy = false,
  onSubmit,
  onPause,
}: {
  intent: ComposerIntent;
  disabled: boolean;
  /** What this send does beyond sending, as the button's name and tip ("Send and start the plan"); null for the intent's own. */
  words?: string | null;
  /** The send waits for the host's answer: a spinner in the glyph's place. */
  busy?: boolean;
  /** The thread can compact: the tooltip names ⌥⏎ (Compact, then send). */
  compactable?: boolean;
  /** The box holds /compact: both Enters queue it, so no other key is named. */
  command?: boolean;
  /** Send, queue or steer with what is in the box; `invert` is ⌘click. */
  onSubmit: (invert: boolean) => void;
  onPause: () => void;
}) {
  // SwapIcon swaps two sides; flipping the side on every change of intent
  // keys each glyph apart, so four intents swap the same way two would.
  const [side, setSide] = useState({ intent, swapped: false });
  if (side.intent !== intent) setSide({ intent, swapped: !side.swapped });
  const label = words ?? composerActionLabel(intent);
  const hints = [command ? undefined : composerActionHint(intent), !command && intent !== "pause" && compactable ? compactFirstHint() : undefined].filter(
    (h): h is { keys: string; verb: string } => !!h,
  );
  const Glyph = GLYPH[intent];
  const glyph = <Glyph className="size-4" />;
  const onClick = (e: MouseEvent<HTMLButtonElement>) => {
    if (intent === "pause") onPause();
    else onSubmit(modKey(e));
  };
  // A send that does more than send says so in words on the button itself, never only in a tip: he sees what Enter does.
  if (words)
    return (
      <Button size="sm" rounded aria-busy={busy || undefined} data-intent={intent} data-send-words disabled={disabled} onClick={onClick}>
        <BusyLabel busy={busy} label={words} />
      </Button>
    );
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-sm"
            rounded
            aria-label={label}
            aria-busy={busy || undefined}
            data-intent={intent}
            disabled={disabled}
            onClick={onClick}
            className="transition-[opacity,color] duration-(--dur-fast)"
          />
        }
      >
        {/* The clip for the swap sits inside, so the raise's shadow is not clipped. */}
        <span className="flex size-full items-center justify-center overflow-hidden rounded-[inherit]">
          {busy ? <Spinner className="size-3.5" /> : <SwapIcon swapped={side.swapped} from={glyph} to={glyph} />}
        </span>
      </TooltipTrigger>
      <TooltipContent className="flex-col items-start gap-0.5">
        <span>{label}</span>
        {hints.map((hint) => (
          <span key={hint.verb} className="flex items-center gap-1 font-normal text-background/60">
            <Kbd>{hint.keys}</Kbd>
            {hint.verb}
          </span>
        ))}
      </TooltipContent>
    </Tooltip>
  );
}
