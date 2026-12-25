import { keyHint, modKey } from "../lib/keys";
import { useState, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import { Button } from "../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../components/ui/lazy-menus";
import { Kbd } from "../components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import { compactFirstHint, composerActionHint, composerActionLabel, type ComposerIntent } from "../lib/composerAction";
import { SwapIcon } from "../motion/IconSwap";
import { sessionStore } from "../lib/tcserver/store";
import type { HarnessId, RuntimeMode } from "../lib/session";
import { AccessPicker } from "./AccessPicker";
import { HeldTip } from "../components/heldTip";
import { ArrowUp, AtSign, CornerDownRight, ListPlus, PanelLeft, Paperclip, Pause, Plus, Slash, Terminal } from "./icons";
import { hadServers, useServerNames, type ServerName } from "../lib/serverNames";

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
 * control fits a 220px box. A session with no mode to pick (the sister) puts
 * fixed words in the mode's seat (`mode`), which give way as the label does, and first of all (under 25rem) while
 * Compact is in the row, her meter's percent staying down to 18rem (docs/DESIGN.md names the exception). The `+` menu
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
  mode,
}: {
  harness: HarnessId;
  /** The model button and its menu. */
  model: ReactNode;
  /** An Antigravity thread's Google account (GoogleAccountControl), after the model. */
  account?: ReactNode;
  /** The permission mode and its change; a bar without them (or with `mode`) draws no select. */
  runtimeMode?: RuntimeMode;
  onRuntimeModeChange?: (mode: RuntimeMode) => void;
  onClose?: () => void;
  /** The context meter, before the permission mode. */
  context?: ReactNode;
  /** Compact in one press (`CompactNow`), first of the right-hand controls so its arrival moves none of them. */
  compact?: ReactNode;
  /** The modes this window's key may give; null when it may set none (the select is not drawn). */
  accessModes?: readonly RuntimeMode[] | null;
  /** A thread's host away (D5): a pick would go to it, so the select is held, this its tooltip. */
  accessHeld?: string | null;
  /** What stands in the mode's seat instead of the select, last on the right (`ComposerBarWords`). */
  mode?: ReactNode;
}) {
  return (
    <div data-composer-bar className="@container/composer-bar mt-1 flex h-6 min-w-0 items-center gap-1 px-1.5">
      {model}
      {account}
      <div className="ms-auto flex shrink-0 items-center gap-1">
        {compact}
        {context}
        {mode ??
          (harness !== "fx" && accessModes !== null && runtimeMode && onRuntimeModeChange ? (
            <HeldTip held={accessHeld}>
              <AccessPicker quiet value={runtimeMode} onChange={onRuntimeModeChange} onClose={onClose} modes={accessModes} disabled={!!accessHeld} />
            </HeldTip>
          ) : null)}
      </div>
    </div>
  );
}

/**
 * Fixed words in the mode's seat, laid out as the permission mode's trigger: its icon, 4px, its words, which give
 * way to the icon under 20rem as the mode's label does, still read aloud; the tooltip says them. With Compact in the
 * row they give way under 25rem, where the meter's percent does: words that never change go before Compact's, which
 * say what a press does, and before the model's name is cut.
 */
export function ComposerBarWords({ icon, words }: { icon: ReactNode; words: string }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span data-bar-words className="flex h-6 shrink-0 items-center gap-1 ps-2 pe-1.5 text-xs text-muted-foreground [&>svg]:size-3.5" />}
      >
        {icon}
        <span className="@max-[20rem]/composer-bar:sr-only in-[[data-composer-bar]:has([data-compact-now])]:@max-[25rem]/composer-bar:sr-only">{words}</span>
      </TooltipTrigger>
      <TooltipContent>{words}</TooltipContent>
    </Tooltip>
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

/** Open a server: his servers by name, beside the thread at a press. Drawn once he has any; read as the menu opens. */
function ServersRow({ onPick }: { onPick: (server: ServerName) => void }) {
  const [had] = useState(hadServers);
  const names = useServerNames(had);
  if (!had || names?.length === 0) return null;
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <Terminal />
        Open a server
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-h-72 max-w-64 overflow-x-hidden overflow-y-auto" aria-label="Open a server">
        {names?.map((server) => (
          <DropdownMenuItem key={server.id} onClick={() => onPick(server)}>
            <Terminal />
            <span className="truncate">{server.name}</span>
          </DropdownMenuItem>
        )) ?? <DropdownMenuItem disabled>Loading…</DropdownMenuItem>}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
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
  onServer,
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
  /** One of his servers, picked: it opens beside the thread. */
  onServer?: (server: ServerName) => void;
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
        {onServer ? <ServersRow onPick={onServer} /> : null}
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
  onSubmit,
  onPause,
}: {
  intent: ComposerIntent;
  disabled: boolean;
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
  const label = composerActionLabel(intent);
  const hints = [command ? undefined : composerActionHint(intent), !command && intent !== "pause" && compactable ? compactFirstHint() : undefined].filter(
    (h): h is { keys: string; verb: string } => !!h,
  );
  const Glyph = GLYPH[intent];
  const glyph = <Glyph className="size-4" />;
  const onClick = (e: MouseEvent<HTMLButtonElement>) => {
    if (intent === "pause") onPause();
    else onSubmit(modKey(e));
  };
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-sm"
            rounded
            aria-label={label}
            data-intent={intent}
            disabled={disabled}
            onClick={onClick}
            className="transition-[opacity,color] duration-(--dur-fast)"
          />
        }
      >
        {/* The clip for the swap sits inside, so the raise's shadow is not clipped. */}
        <span className="flex size-full items-center justify-center overflow-hidden rounded-[inherit]">
          <SwapIcon swapped={side.swapped} from={glyph} to={glyph} />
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
