import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { MENU_TREE, commandsOf, type MenuCommand } from "../src/shared/menuTree";
import { tabCommand, type TabCommand } from "../src/renderer/src/lib/tabKeys";

/* The iPad's keys are one table, the client package's DeskKeys.swift (docs/IOS-DESIGN.md "Keyboard"). This
 * reads its `rows` from source and holds a named subset equal to the desktop's: the menu's accelerators
 * (src/shared/menuTree.ts) and the tab keys (src/renderer/src/lib/tabKeys.ts). A change on either side fails
 * here, naming the act and both keys. The differences the iPad keeps on purpose are named and asserted too. */
const ROOT = resolve(__dirname, "..");
const swift = readFileSync(resolve(ROOT, "ios/TempCodeClient/Sources/TempCodeClient/Shell/DeskKeys.swift"), "utf8");

type DeskRow = { id: string; menu: string | null; title: string; key: string | null; second: string | null };

export function deskRows(text: string): DeskRow[] {
  const body = text.match(/public static let rows: \[DeskKey\] = \[([\s\S]*?)\n {4}\]/);
  if (!body) throw new Error("DeskKeys.swift has no rows table");
  const out: DeskRow[] = [];
  for (const m of body[1].matchAll(/DeskKey\(\.(\w+), (?:\.(\w+)|nil), "([^"]*)"(?:, "([^"]*)")?(?:, second: "([^"]*)")?/g)) {
    out.push({ id: m[1], menu: m[2] ?? null, title: m[3], key: m[4] ?? null, second: m[5] ?? null });
  }
  return out;
}

/** The Flags defaults the spike may change: `settingsKey` and `returnSends`. */
export function deskFlags(text: string): Record<string, boolean> {
  const m = text.match(/public init\(settingsKey: Bool = (true|false), returnSends: Bool = (true|false)\)/);
  if (!m) throw new Error("DeskKeys.swift has no Flags defaults");
  return { settingsKey: m[1] === "true", returnSends: m[2] === "true" };
}

type Combo = { ctrl: boolean; alt: boolean; shift: boolean; cmd: boolean; key: string };

/** A key as the Swift table writes it: ⌃⌥⇧⌘, then the key ("⇧⌘]", "⌃Tab"). */
export function fromSwift(text: string): Combo {
  const combo: Combo = { ctrl: false, alt: false, shift: false, cmd: false, key: "" };
  let rest = text;
  const mods: Record<string, keyof Omit<Combo, "key">> = { "⌃": "ctrl", "⌥": "alt", "⇧": "shift", "⌘": "cmd" };
  while (rest && mods[rest[0]]) {
    combo[mods[rest[0]]] = true;
    rest = rest.slice(1);
  }
  combo.key = rest.toLowerCase();
  return combo;
}

/** An Electron accelerator ("CmdOrCtrl+Shift+]"). */
export function fromAccelerator(accelerator: string): Combo {
  const parts = accelerator.split("+");
  const key = parts.pop()!.toLowerCase();
  const has = (...names: string[]) => parts.some((p) => names.includes(p));
  return { ctrl: has("Ctrl", "Control"), alt: has("Alt", "Option"), shift: has("Shift"), cmd: has("CmdOrCtrl", "Cmd", "Command"), key };
}

function spell(c: Combo | null): string {
  if (!c) return "no key";
  return `${c.ctrl ? "⌃" : ""}${c.alt ? "⌥" : ""}${c.shift ? "⇧" : ""}${c.cmd ? "⌘" : ""}${c.key}`;
}

/** The key event a combo sends, as tabKeys.test.ts fakes one. */
function event(c: Combo): KeyboardEvent {
  const key = c.key === "tab" ? "Tab" : c.key;
  return { isComposing: false, metaKey: c.cmd, ctrlKey: c.ctrl, altKey: c.alt, shiftKey: c.shift, key, code: "", target: null } as unknown as KeyboardEvent;
}

const rows = deskRows(swift);
const flags = deskFlags(swift);
const desk = (id: string): DeskRow => {
  const row = rows.find((r) => r.id === id);
  if (!row) throw new Error(`DeskKeys.swift has no row ${id}`);
  return row;
};
const deskKey = (id: string): Combo | null => (desk(id).key ? fromSwift(desk(id).key!) : null);

const desktopCommands: MenuCommand[] = MENU_TREE.flatMap((section) => commandsOf(section.items));
const desktop = (id: string): MenuCommand => {
  const command = desktopCommands.find((c) => c.id === id);
  if (!command) throw new Error(`menuTree.ts has no command ${id}`);
  return command;
};
const desktopKey = (id: string): Combo | null => (desktop(id).accelerator ? fromAccelerator(desktop(id).accelerator!) : null);

/** Each desk act and the desktop menu command it mirrors: the one table of the named subset. */
const MENU_PAIRS: [desk: string, desktop: string][] = [
  ["newThread", "new_tab"],
  ["search", "open_search"],
  ["searchWork", "search_work"],
  ["toggleSidebar", "toggle_sidebar"],
  ["togglePanel", "toggle_panel"],
  ["back", "back_tab"],
  ["previousThread", "prev_tab"],
  ["nextThread", "next_tab"],
  ["today", "open_today"],
  ["goInbox", "open_inbox"],
];

/** Desk keys and what tabKeys.ts answers for the same event. */
const TAB_PAIRS: [desk: string, which: "key" | "second", command: TabCommand][] = [
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n): [string, "key", TabCommand] => [`thread${n}`, "key", { activate: n - 1 }]),
  ["lastThread", "key", { activate: -1 }],
  ["nextThread", "second", "next"],
  ["previousThread", "second", "prev"],
  ["nextThread", "key", "next"],
  ["previousThread", "key", "prev"],
  ["back", "key", "back"],
];

describe("the iPad's keys", () => {
  it("are read from DeskKeys.swift", () => {
    expect(rows.length).toBeGreaterThan(20);
    expect(deskRows('    public static let rows: [DeskKey] = [\n        DeskKey(.nextThread, .thread, "Next Thread", "⇧⌘]", second: "⌃Tab"),\n        DeskKey(.listUp, nil, "Previous Row", "↑", handler: .list),\n    ]')).toEqual([
      { id: "nextThread", menu: "thread", title: "Next Thread", key: "⇧⌘]", second: "⌃Tab" },
      { id: "listUp", menu: null, title: "Previous Row", key: "↑", second: null },
    ]);
    expect(fromAccelerator("CmdOrCtrl+Shift+]")).toEqual(fromSwift("⇧⌘]"));
  });

  it.each(MENU_PAIRS)("%s takes the desktop's %s key", (deskId, desktopId) => {
    const ours = deskKey(deskId);
    const theirs = desktopKey(desktopId);
    expect(spell(ours), `${deskId} is ${spell(ours)} on the iPad, ${desktopId} is ${spell(theirs)} on the desktop`).toBe(spell(theirs));
  });

  it("keeps ⇧⌘L for Computers on iPad and Screens on desktop", () => {
    expect(spell(deskKey("computers"))).toBe("⇧⌘l");
    expect(desktopKey("open_screens")).toEqual(deskKey("computers"));
    expect(desktopKey("open_computers")).toBeNull();
  });

  it("Inbox has no key on either side", () => {
    expect(deskKey("goInbox")).toBeNull();
    expect(desktopKey("open_inbox")).toBeNull();
  });

  it("Settings takes the desktop's ⌘, while the spike's flag says so, else sits in Go with none", () => {
    const theirs = desktopKey("open_settings");
    if (flags.settingsKey) {
      expect(spell(deskKey("settings")), `settings is ${spell(deskKey("settings"))} on the iPad, open_settings is ${spell(theirs)} on the desktop`).toBe(spell(theirs));
    } else {
      // The table writes the flag's on form; DeskKeys.table drops the key when the flag is off.
      expect(spell(deskKey("settings"))).toBe(spell(theirs));
    }
  });

  it.each(TAB_PAIRS)("%s's %s does what tabKeys.ts does with it", (deskId, which, command) => {
    const text = desk(deskId)[which];
    expect(text, `${deskId} has no ${which} key on the iPad`).not.toBeNull();
    const answer = tabCommand(event(fromSwift(text!)));
    expect(answer, `${deskId} is ${text} on the iPad; tabKeys.ts answers ${JSON.stringify(answer)} for it, not ${JSON.stringify(command)}`).toEqual(command);
  });

  describe("and the differences it keeps", () => {
    const deskKeys = rows.flatMap((r) => [r.key, r.second]).filter((k): k is string => k !== null).map((k) => spell(fromSwift(k)));

    it("has no Forward: the iPad's Back is the navigation stack's, with nothing ahead", () => {
      expect(rows.some((r) => /forward/i.test(r.id))).toBe(false);
      expect(deskKeys).not.toContain(spell(desktopKey("forward_tab")));
    });

    it("has no Find", () => {
      expect(rows.some((r) => /find/i.test(r.id))).toBe(false);
      expect(deskKeys).not.toContain(spell(desktopKey("find")));
    });

    it("has no ⌘W row: the system closes the window with it", () => {
      expect(spell(desktopKey("close_tab"))).toBe("⌘w");
      expect(deskKeys).not.toContain("⌘w");
    });
  });
});
