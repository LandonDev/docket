import { keyHint } from "./keys";
import type { MidTurnDefault } from "./settings";
import type { HarnessId } from "./session";

/** What the composer's one button (and Enter) does right now; ⌥⏎ is
 *  "compact": compact first, then send the box as the turn after; "answer":
 *  his words answer the question card the turn waits on (it goes as a steer). */
export type ComposerIntent = "send" | "queue" | "steer" | "pause" | "compact" | "answer";

export type ComposerState = {
  /** A turn is running (or starting, or waiting on the user). */
  busy: boolean;
  /** The turn is paused: nothing drains until Continue. */
  paused: boolean;
  /** The box has text or attachments. */
  hasText: boolean;
  /** ⌘Enter / ⌘click: do the other mid-turn action. */
  invert: boolean;
  /** The box holds a command that runs between turns (/compact): mid-turn it waits its turn, never steers. */
  command?: boolean;
  /** ⌥Enter on a thread that can compact: compact, then send. */
  compactFirst?: boolean;
  /** The turn waits on his question card: his words answer it, Queue or Steer alike (sessions.ts answerByMessage). */
  answering?: boolean;
  midTurnDefault: MidTurnDefault;
};

/**
 * ⌥ with text on a thread that can compact → compact. Paused → queue (it
 * goes on resume). Running with text → the settings default, ⌘ inverts
 * it; a command such as /compact always queues, and with a question card
 * open any other words answer it. Running with an empty box → pause. Idle
 * → send.
 */
export function decideComposerAction(state: ComposerState): ComposerIntent {
  if (state.compactFirst && state.hasText) return "compact";
  if (state.paused) return "queue";
  if (!state.busy) return "send";
  if (!state.hasText) return "pause";
  if (state.command) return "queue";
  if (state.answering) return "answer";
  const queue = (state.midTurnDefault === "queue") !== state.invert;
  return queue ? "queue" : "steer";
}

export function composerActionLabel(intent: ComposerIntent): string {
  switch (intent) {
    case "send":
      return "Send";
    case "queue":
      return "Queue";
    case "steer":
      return "Steer";
    case "pause":
      return "Pause";
    case "compact":
      return "Compact, then send";
    case "answer":
      return "Answer";
  }
}

/** The second line of the button's tooltip while a turn runs: the other
 *  key and what it does ("⌘⏎ steers" while Enter queues, and back). */
export function composerActionHint(
  intent: ComposerIntent,
  mac?: boolean,
): { keys: string; verb: string } | undefined {
  if (intent === "queue") return { keys: keyHint("mod+enter", mac), verb: "steers" };
  if (intent === "steer") return { keys: keyHint("mod+enter", mac), verb: "queues" };
  return undefined;
}

/** The tooltip's line on a thread that can compact: ⌥⏎ compacts before it sends. */
export function compactFirstHint(mac?: boolean): { keys: string; verb: string } {
  return { keys: keyHint("alt+enter", mac), verb: "compacts first" };
}

/** The harnesses whose driver compacts at all (`compact` in src/main/server/drivers): the row's Compact is theirs alone. */
export const COMPACTABLE_HARNESSES: ReadonlySet<HarnessId> = new Set<HarnessId>(["claude", "codex", "muse", "antigravity"]);

/** The harnesses whose compaction runs as a turn the queue waits behind: ⌥⏎ is theirs alone (Muse's opens no turn;
 *  Antigravity's is agy's own /compact, a turn). */
export const COMPACTING_HARNESSES: ReadonlySet<HarnessId> = new Set<HarnessId>(["claude", "codex", "antigravity"]);
