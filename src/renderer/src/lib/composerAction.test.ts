import { describe, expect, it } from "vitest";
import { COMPACTABLE_HARNESSES, COMPACTING_HARNESSES, compactFirstHint, composerActionHint, composerActionLabel, decideComposerAction } from "./composerAction";

const base = { busy: false, paused: false, hasText: true, invert: false, midTurnDefault: "queue" as const };

describe("decideComposerAction", () => {
  it("idle sends", () => {
    expect(decideComposerAction(base)).toBe("send");
    expect(decideComposerAction({ ...base, invert: true })).toBe("send");
  });

  it("running with text follows the default; ⌘ inverts", () => {
    expect(decideComposerAction({ ...base, busy: true })).toBe("queue");
    expect(decideComposerAction({ ...base, busy: true, invert: true })).toBe("steer");
    expect(decideComposerAction({ ...base, busy: true, midTurnDefault: "steer" })).toBe("steer");
    expect(decideComposerAction({ ...base, busy: true, midTurnDefault: "steer", invert: true })).toBe("queue");
  });

  it("running with an empty box pauses", () => {
    expect(decideComposerAction({ ...base, busy: true, hasText: false })).toBe("pause");
    expect(decideComposerAction({ ...base, busy: true, hasText: false, invert: true })).toBe("pause");
  });

  it("with a question card open, his words answer it whichever key; a command, a pause and an empty box stay as they are", () => {
    const waiting = { ...base, busy: true, answering: true };
    expect(decideComposerAction(waiting)).toBe("answer");
    expect(decideComposerAction({ ...waiting, invert: true })).toBe("answer");
    expect(decideComposerAction({ ...waiting, midTurnDefault: "steer" })).toBe("answer");
    expect(composerActionLabel("answer")).toBe("Answer");
    expect(composerActionHint("answer", true)).toBeUndefined();
    expect(decideComposerAction({ ...waiting, command: true })).toBe("queue");
    expect(decideComposerAction({ ...waiting, hasText: false })).toBe("pause");
    expect(decideComposerAction({ ...waiting, paused: true })).toBe("queue");
  });

  it("paused always queues", () => {
    expect(decideComposerAction({ ...base, paused: true })).toBe("queue");
    expect(decideComposerAction({ ...base, paused: true, busy: true, invert: true })).toBe("queue");
    expect(decideComposerAction({ ...base, paused: true, hasText: false })).toBe("queue");
  });

  it("mid-turn, the hint names the other key and what it does", () => {
    expect(composerActionHint("send", true)).toBeUndefined();
    expect(composerActionHint("pause", true)).toBeUndefined();
    expect(composerActionHint("queue", true)).toEqual({ keys: "⌘⏎", verb: "steers" });
    expect(composerActionHint("steer", false)).toEqual({ keys: "Ctrl+Enter", verb: "queues" });
  });

  it("/compact typed mid-turn waits its turn, whatever the default or ⌘", () => {
    const command = { ...base, busy: true, command: true };
    expect(decideComposerAction({ ...command, midTurnDefault: "steer" })).toBe("queue");
    expect(decideComposerAction({ ...command, midTurnDefault: "queue", invert: true })).toBe("queue");
    expect(decideComposerAction({ ...base, command: true })).toBe("send");
  });

  it("⌥⏎ compacts, then sends, idle or mid-turn; never with an empty box", () => {
    expect(decideComposerAction({ ...base, compactFirst: true })).toBe("compact");
    expect(decideComposerAction({ ...base, busy: true, compactFirst: true })).toBe("compact");
    expect(decideComposerAction({ ...base, busy: true, hasText: false, compactFirst: true })).toBe("pause");
    expect(compactFirstHint(true)).toEqual({ keys: "⌥⏎", verb: "compacts first" });
    expect(compactFirstHint(false)).toEqual({ keys: "Alt+Enter", verb: "compacts first" });
  });
});

describe("the harnesses that compact", () => {
  it("Antigravity compacts as agy's own /compact, a turn: Compact, Queue compact and ⌥⏎ are its own; Muse's opens no turn", () => {
    expect([...COMPACTABLE_HARNESSES].sort()).toEqual(["antigravity", "claude", "codex", "muse"]);
    expect([...COMPACTING_HARNESSES].sort()).toEqual(["antigravity", "claude", "codex"]);
  });
});
