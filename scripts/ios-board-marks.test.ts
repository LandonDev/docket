import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/* The thread's boards and sheets draw the desktop's marks (docs/IOS-DESIGN.md
 * "Visual system", rules 1 and 8): a step's state from the status table,
 * where only needs you and failed are loud; a todo's mark in the desktop's
 * neutral inks; the diff on the `add-bg` and `del-bg` washes with its signs in
 * the readable inks; and no needs-you wash behind a row. The app has no unit
 * test target on the box, so this reads the Swift. Each glyph named must
 * exist in the generated Icon enum. */
const SOURCES = resolve(__dirname, "../ios/TempCode/Sources");
const read = (file: string) => readFileSync(resolve(SOURCES, file), "utf8");
const icons = new Set([...read("Design/Icon.swift").matchAll(/^\s+case (\w+) = "/gm)].map((match) => match[1]));

function block(text: string, start: string): string {
  const from = text.indexOf(start);
  expect(from, `${start} is in the file`).toBeGreaterThanOrEqual(0);
  return text.slice(from, text.indexOf("\n}\n", from));
}

describe("a step's still mark", () => {
  const mark = block(read("Thread/AgentSteps.swift"), "struct StepStateMark");
  const rows = Object.fromEntries(
    [...mark.matchAll(/case \.(\w+): mark\(\.(\w+), ([\w.]+)\)/g)].map(([, state, icon, tint]) => [state, { icon, tint }]),
  );

  it("names only drawings the Icon enum has", () => {
    expect(Object.values(rows).map((row) => row.icon).filter((icon) => !icons.has(icon))).toEqual([]);
  });
});

describe("the boards and sheets", () => {
  const files = [
    "Thread/ImplementationBoardView.swift",
    "Thread/BoardOutcomes.swift",
    "Thread/FleetStyles.swift",
    "Thread/Master/MasterView.swift",
    "Thread/Master/BoardRows.swift",
    "Thread/Master/BoardHead.swift",
    "Thread/Master/AccountRows.swift",
  ];

  it("put no needs-you wash behind a row: the mark is the one loud thing", () => {
    expect(files.filter((file) => /Surface\.needsYou|Tint\.warning\.opacity/.test(read(file)))).toEqual([]);
  });

});

describe("taste round 2", () => {
  it("keeps amber for him alone: a waiting orchestrator's line and a full context read muted", () => {
    expect(block(read("Thread/FleetView.swift"), "private struct FleetGoal")).not.toMatch(/Tint\.warning/);
    expect(block(read("Thread/FleetStyles.swift"), "struct AgentStatsLine")).not.toMatch(/Tint\.warning/);
  });

});

describe("council round 1", () => {
  it("puts every footer of the boards' sheets on the column's ground", () => {
    for (const file of ["Thread/Master/RulesSheet.swift", "Thread/Master/AddThreadSheet.swift", "Thread/Master/AdoptThreadSheet.swift", "Thread/ProjectPlanView.swift"]) {
      const text = read(file);
      const footers = (text.match(/\} footer: \{/g) ?? []).length;
      expect((text.match(/\.tcFooter\(\)/g) ?? []).length, file).toBeGreaterThanOrEqual(footers);
    }
  });

  it("draws a notice's details in muted ink, tabular, with no nested hierarchical style", () => {
    const words = block(read("Thread/AgentSteps.swift"), "private func words");
    expect(words).not.toMatch(/AnyShapeStyle\(\.|foregroundStyle\(\.(secondary|primary)/);
    expect(words).toMatch(/monospacedDigit\(\)\.foregroundStyle\(Ink\.muted\)/);
  });

});

describe("the master's account", () => {
  const rows = read("Thread/Master/AccountRows.swift");

  const row = (kind: string) => {
    const start = rows.indexOf(`case .${kind}(`);
    return rows.slice(start, rows.indexOf("        case .", start + 1));
  };

  it("lets updates, thread lines and messages wrap without cutting their accessibility text", () => {
    // The master's own words are whole in three lines; a thread's line and his message are two at most.
    expect(row("update")).toContain(".lineLimit(typeSize.isAccessibilitySize ? nil : MasterLayout.updateLines)");
    expect(row("said")).toContain(".lineLimit(typeSize.isAccessibilitySize ? nil : 2)");
    expect(row("you")).toContain(".lineLimit(typeSize.isAccessibilitySize ? nil : 2)");
  });

});

describe("selecting on a master's own board page", () => {
  const posed = block(read("Thread/ThreadScreen.swift"), "private func posed(");

  it("hides the mounted dock and leaves the bottom fade to the select foot", () => {
    expect(posed).toMatch(/let hidesDock = boardSelecting && segment == \.board && mode != \.twoPane/);
    expect(posed).toMatch(/dock\(session: session[^\n]+\)\s+\.frame\(height: hidesDock \? 0 : nil, alignment: \.top\)\s+\.opacity\(hidesDock \? 0 : 1\)/);
    expect(posed).toMatch(/\.scrollEdgeEffectHidden\(hidesDock, for: \.bottom\)/);
  });

  it("clears the field's focus only when the dock disappears", () => {
    expect(posed).toMatch(/\.onChange\(of: hidesDock\) \{ _, hidden in if hidden \{ composerFocused = false \}/);
  });
});

describe("a Needs you row", () => {
  it("has no menu of its own: tap replies, its cross, a swipe and the accessibility action clear it (R1-S3)", () => {
    const need = block(read("Thread/Master/BoardRows.swift"), "struct BoardNeedRow");
    expect(need).not.toMatch(/\.contextMenu\b|threadRowActions/);
    expect(need).toMatch(/\.swipeActions\(edge: \.trailing\)/);
    expect(need).toMatch(/ClearPress\(action: onDismiss\)/);
    expect(need).toMatch(/\.accessibilityAction\(named: NeedCleared\.clearWords, onDismiss\)/);
  });
});

describe("the largest text sizes (R1-S5, R1-O11)", () => {
  it("wrap the Masters page's name and status, and the command's working line, whole", () => {
    const masters = read("Shell/MastersScreen.swift");
    expect(masters).toMatch(/let lines: Int\? = typeSize\.isAccessibilitySize \? nil : 1/);
    expect(masters).toMatch(/\.lineLimit\(lines == nil \? nil : MastersLook\.statusLines\)/);
    expect(read("Thread/WorkingLine.swift")).toMatch(/MorphText\(key: look\.key, value: LineWords\(look: look\), lines: typeSize\.isAccessibilitySize \? nil : 1\)/);
    expect(read("Design/MorphText.swift")).toMatch(/\.lineLimit\(lines\)/);
  });

});

describe("a thread row's menu on the board (R2-S3)", () => {
  it("tells the board when it opens and when it has gone, so the visit rests under it; the verbs stay", () => {
    const actions = read("Design/ThreadRowActions.swift");
    const menu = block(actions, "private struct RowMenu");
    expect(menu).toMatch(/content\.contextMenu \{\s+items\(\)\s+\} preview: \{/);
    expect(menu).toMatch(/\.onAppear \{ onMenu\(true\) \}\s+\.onDisappear \{ onMenu\(false\) \}/);
    const rows = read("Thread/Master/BoardRows.swift");
    expect(rows).toMatch(/\.threadRowActions\(client: client, meta: meta, onMenu: \{ board\?\.menu\(\$0\) \}\)/);
    for (const verb of ["Start now", "Remove from queue", "Pause", "Stop", "Resume", "End review and land"]) expect(rows).toContain(`"${verb}"`);
    // The board's visit rests while any menu is up.
    expect(read("Thread/Master/MasterView.swift")).toMatch(/&& !feed\.menuOpen/);
  });
});

it("shows Remove from queue failures on the board after the row moves", () => {
  expect(read("Thread/Master/BoardRows.swift")).toContain('Button { onUnqueue(client, meta.id) } label: { Label("Remove from queue"');
  expect(read("Thread/Master/MasterView.swift")).toContain("onUnqueue: { host, id in act { try await host.unqueue(id) } }");
});

describe("a board order on the phone (R3-S1)", () => {
  it("knows the host's question refusal word for word, so it opens the master", async () => {
    const { ORDER_WAITS_ON_QUESTION } = await import("../src/shared/batchWords");
    const receipts = readFileSync(resolve(__dirname, "../ios/TempCodeClient/Sources/TempCodeClient/Rendering/OrderReceipts.swift"), "utf8");
    expect(receipts).toContain(`public static let waitsOnQuestion = "${ORDER_WAITS_ON_QUESTION}"`);
  });

  it("sends an order only to a host whose hello names the feature the host lists, in the host's words when it does not (R4-S2)", async () => {
    const { ORDER_NEEDS_UPDATE } = await import("../src/shared/batchWords");
    const { HOST_FEATURES } = await import("../src/shared/capabilities");
    const gate = readFileSync(resolve(__dirname, "../ios/TempCodeClient/Sources/TempCodeClient/Rendering/OrderGate.swift"), "utf8");
    const feature = gate.match(/public static let feature = "([^"]+)"/)?.[1];
    expect(HOST_FEATURES as readonly string[]).toContain(feature);
    expect(gate).toContain(`public static let needsUpdate = "${ORDER_NEEDS_UPDATE}"`);
    // Every press that words the master is an order: Ask for a status too (R4-S1), never a plain queue.
    const board = read("Thread/Master/MasterView.swift");
    expect(board).toContain("pressOrder(.status, MasterBoard.askStatus)");
    expect(board).not.toMatch(/client\.queue\(sessionId/);
  });
});
