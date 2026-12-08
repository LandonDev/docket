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

  it("is the desktop's status table: needs you and failed loud, the rest muted", () => {
    expect(rows).toEqual({
      waiting: { icon: "tcStatusNeedsYou", tint: "Tint.warning" },
      failed: { icon: "exclamationmarkCircle", tint: "Tint.destructive" },
      watching: { icon: "circle", tint: "Ink.muted" },
      paused: { icon: "pause", tint: "Ink.muted" },
      queued: { icon: "circleDashed", tint: "Ink.muted" },
      stopped: { icon: "square", tint: "Ink.muted" },
      done: { icon: "checkmark", tint: "Ink.muted" },
    });
    expect(mark).toMatch(/case \.working: dot\(Ink\.foreground\)/);
  });

  it("names only drawings the Icon enum has", () => {
    expect(Object.values(rows).map((row) => row.icon).filter((icon) => !icons.has(icon))).toEqual([]);
  });
});

describe("the notice line", () => {
  const steps = read("Thread/AgentSteps.swift");

  it("takes an icon, and keeps the symbol form as a shim until the Hold", () => {
    expect(steps).toMatch(/init\(icon: Icon\?, lead: String, details: \[String\] = \[\], tone: Tone = \.muted, wrap: Bool = false, inTable: Bool = false\)/);
    expect(steps).toMatch(/\/\/ shim: goes at the Hold\n\s+init\(symbol: String\?/);
  });
});

describe("a todo's mark on the board", () => {
  const glyph = block(read("Thread/BoardStyles.swift"), "struct TodoStatusGlyph");

  it("is the desktop's task mark in neutral inks, never the success tint", () => {
    expect(glyph).toMatch(/case \.pending:\s+Glyph\(\.circleDashed\)\s+\.foregroundStyle\(Ink\.muted\)/);
    expect(glyph).toMatch(/case \.completed:\s+Glyph\(\.checkmarkCircle\)\s+\.foregroundStyle\(Ink\.faint\)/);
    expect(glyph).not.toMatch(/Tint\.success/);
  });
});

describe("the diff's palette", () => {
  const palette = block(read("Thread/DiffStyles.swift"), "enum DiffPalette");

  it("washes a line in add-bg or del-bg and draws its sign in the readable ink", () => {
    expect(palette).toMatch(/case \.add: Wash\.add/);
    expect(palette).toMatch(/case \.del: Wash\.del/);
    expect(palette).toMatch(/case \.add: Tint\.successText/);
    expect(palette).toMatch(/case \.del: Tint\.destructiveText/);
    expect(palette).not.toMatch(/opacity/);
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

  it("draw no pass colour on the board", () => {
    expect(read("Thread/BoardStyles.swift")).not.toMatch(/enum PassTint/);
    expect(read("Thread/ImplementationBoardView.swift")).not.toMatch(/PassTint/);
  });
});

describe("taste round 1", () => {
  const board = read("Thread/ImplementationBoardView.swift");

  it("gives a pass one heading step with the page's other headings", () => {
    expect(block(board, "private struct PassHeader")).toMatch(/Text\("Pass \\\(round\.passNumber\)"\)\s+\.textStep\(\.heading\)/);
  });

  it("draws the board's changes as bare rows on the text edge, not cards", () => {
    const changes = block(board, "private struct ChangesSection");
    expect(changes).toMatch(/BoardChangeRow\(sessionId: sessionId, card: card\)/);
    expect(changes).not.toMatch(/EditRow\(/);
    expect(block(board, "private struct BoardChangeRow")).toMatch(/\.padding\(\.horizontal, Layout\.textEdge\)/);
  });

  it("drops the type word a master row's glyph already says", () => {
    expect(read("Thread/Master/BoardRows.swift")).not.toMatch(/MasterBoard\.typeWord/);
  });

  it("lets the needs-you ring carry the state: a waiting agent's line reads muted", () => {
    expect(block(read("Thread/FleetStyles.swift"), "struct ActivityLine")).toMatch(/case \.warning, \.muted: Ink\.muted/);
  });

  it("sets the plan page on the 16 pt edge and its code at the code step", () => {
    const styles = read("Thread/PlanStyles.swift");
    expect(styles).toMatch(/static let inset: CGFloat = Layout\.textEdge/);
    expect(styles).toMatch(/static let code = TranscriptType\.code/);
  });
});

describe("taste round 2", () => {
  it("draws the progress line as the done share alone, the stamp's own fraction", () => {
    const line = block(read("Thread/BoardStyles.swift"), "struct ProgressLine");
    expect(line).not.toMatch(/workingFraction/);
    expect(line).toMatch(/progress\.fraction/);
  });

  it("puts the progress line under its own pass once passes show", () => {
    const board = read("Thread/ImplementationBoardView.swift");
    expect(board).toMatch(/progress: board\.showsPasses \? nil : board\.progress/);
    expect(board).toMatch(/PassHeader\(round: round, showsRequest: roundIndex > 0, showsCount: progress == nil\)/);
  });

  it("shows a board's summary only when it adds to the title", () => {
    const summary = block(read("Thread/BoardStyles.swift"), "enum BoardSummary");
    expect(summary).toMatch(/caseInsensitiveCompare/);
    expect(read("Thread/FleetView.swift")).toMatch(/BoardSummary\.line\(goal, title: session\?\.title\)/);
  });

  it("wraps the plan's table inside the page with 12 pt cells, and pads code by 12", () => {
    const styles = read("Thread/PlanStyles.swift");
    expect(styles).toMatch(/static let cellPadding: CGFloat = 12/);
    expect(styles).toMatch(/static let codePadding: CGFloat = 12/);
    const table = block(read("Thread/PlanView.swift"), "private struct PlanTableView");
    expect(table).not.toMatch(/ScrollView\(\.horizontal/);
  });

  it("keeps amber for him alone: a waiting orchestrator's line and a full context read muted", () => {
    expect(block(read("Thread/FleetView.swift"), "private struct FleetGoal")).not.toMatch(/Tint\.warning/);
    expect(block(read("Thread/FleetStyles.swift"), "struct AgentStatsLine")).not.toMatch(/Tint\.warning/);
  });

  it("draws research sources as bare rows with no rules", () => {
    expect(block(read("Thread/SourcesView.swift"), "private struct SourceRowView")).not.toMatch(/Hairline/);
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

  it("never repeats a failure's state word beside its mark", () => {
    const fleet = read("Thread/FleetStyles.swift");
    expect(fleet).toMatch(/static func restates\(_ line: Fleet\.Line\) -> Bool/);
    expect(block(fleet, "struct ActivityLine")).toMatch(/if Self\.restates\(line\) \{ return "" \}/);
    expect(read("Thread/FleetView.swift")).toMatch(/if line != AgentStatusMark\.word\(status\)/);
  });

  it("gives a failed review the failure mark and a red reason", () => {
    const review = block(read("Thread/BoardOutcomes.swift"), "struct ReviewRow");
    expect(review).toMatch(/case \.failed: \.exclamationmarkCircle/);
    expect(review).toMatch(/review\.outcome == \.failed \? Tint\.destructiveText/);
  });

  it("sizes a plan table's short leading columns to their words and gives the last the rest", () => {
    const table = read("Thread/PlanView.swift");
    expect(block(table, "enum PlanTableColumns")).toMatch(/guard column < count - 1 else \{ return false \}/);
    expect(block(table, "private struct PlanCell")).toMatch(/\.frame\(maxWidth: last \? \.infinity : nil/);
  });

  it("draws a notice's details in muted ink, tabular, with no nested hierarchical style", () => {
    const words = block(read("Thread/AgentSteps.swift"), "private func words");
    expect(words).not.toMatch(/AnyShapeStyle\(\.|foregroundStyle\(\.(secondary|primary)/);
    expect(words).toMatch(/monospacedDigit\(\)\.foregroundStyle\(Ink\.muted\)/);
  });

  it("lets a focused field show the accent edge", () => {
    expect(read("Thread/Master/AddThreadSheet.swift")).toMatch(/\.tcField\(focused: focused\)/);
    expect((read("Thread/Master/RulesSheet.swift").match(/\.tcField\(focused: field == \.\w+\)/g) ?? []).length).toBe(4);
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

  it("marks an unseen update by weight and ink alone: no dot, no bar, no count", () => {
    expect(row("update")).toContain("weight: unseen ? .medium : .regular, tint: unseen ? Ink.foreground : Ink.muted");
    expect(row("update")).not.toMatch(/StatusDot|Circle\(\)|Capsule\(\)|CountText/);
  });
});


describe("New thread choices", () => {
  const sheet = read("Shell/ThreadSheets.swift");

  it("uses the title's baseline for both marks and reserves the check's space", () => {
    const row = block(sheet, "struct ThreadTypeRow");
    expect(row).toMatch(/HStack\(alignment: \.firstTextBaseline, spacing: Layout\.rowGap\)/);
    expect(row).toMatch(/Glyph\(pick\.icon/);
    expect(row).toMatch(/Glyph\(\.checkmark\)\s+\.foregroundStyle\(Ink\.foreground\)\s+\.opacity\(checked \? 1 : 0\)/);
  });

  it("updates the choice and uses it for the check and selected trait", () => {
    const list = block(sheet, "private struct ThreadTypeList");
    expect(list).toMatch(/let chosen = candidate == pick/);
    expect(list).toMatch(/Button \{\s+pick = candidate/);
    expect(list).toMatch(/ThreadTypeRow\(pick: candidate, checked: chosen\)/);
    expect(list).toMatch(/\.accessibilityAddTraits\(chosen \? \.isSelected : \[\]\)/);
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
  it("has no menu of its own: tap replies, a swipe and the accessibility action dismiss (R1-S3)", () => {
    const need = block(read("Thread/Master/BoardRows.swift"), "struct BoardNeedRow");
    expect(need).not.toMatch(/\.contextMenu\b|threadRowActions/);
    expect(need).toMatch(/\.swipeActions\(edge: \.trailing\)/);
    expect(need).toMatch(/\.accessibilityAction\(named: "Dismiss", onDismiss\)/);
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
  expect(read("Thread/Master/BoardRows.swift")).toContain('Button { onUnqueue(meta.id) } label: { Label("Remove from queue"');
  expect(read("Thread/Master/MasterView.swift")).toContain("onUnqueue: { id in act { try await client.unqueue(id) } }");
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

describe("grounded text on the board and Masters (R3c)", () => {
  it("puts an iPad row's model name with its mark on the trailing column's last line, never beside the finish", () => {
    const finish = block(read("Thread/Master/BoardRows.swift"), "private func finish(alignment:");
    expect(finish).toContain("if alignment == .trailing, !modelNamed { model }");
    expect(finish).toMatch(/if modelNamed \{ model \}\s+\}\s+\.fixedSize/);
  });

  it("stands a master's workspace on the trailing edge over its age, in the age's step", () => {
    const lines = block(read("Shell/MastersScreen.swift"), "private struct MasterLines");
    expect(lines).toMatch(/if !large \{ Spacer\(minLength: 0\) \}\s+Text\(workspace\)\s+\.textStep\(large \? \.title : \.stamp, tint: Ink\.muted\)/);
  });
});

describe("the board's columns (R4-S6, R4-S7)", () => {
  it("stands Working's sort presses on their figures' edges, a named group at an accessibility size", () => {
    const rows = block(read("Thread/Master/BoardRows.swift"), "struct WorkingSortRow");
    expect(rows).toMatch(/Lead\(\)\s+SortPress\(by: \.percent[\s\S]*Spacer\(minLength: Layout\.rowGap\)\s+SortPress\(by: \.finish/);
    expect(rows).toContain("Text(MasterBoard.sortByWords)");
    expect(read("Thread/Master/MasterView.swift")).toContain("WorkingSortRow(sort: feed.sort)");
  });

  it("ends every Updates time on its column's right edge at the usual sizes", () => {
    const rows = read("Thread/Master/AccountRows.swift");
    expect(rows).toContain("VStack(alignment: large ? .leading : .trailing, spacing: MasterLayout.lineGap)");
    expect(rows).toContain(".frame(width: large ? nil : timeColumn, alignment: large ? .leading : .trailing)");
  });
});
