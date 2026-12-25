// @vitest-environment jsdom
/**
 * "Your ways": the list by part with what differs under each line, the menu's moves, Remove with its Undo, the line's
 * dialog, Lowest effort, what a new master reads with its size and the cut, an offered line added or dismissed in one
 * press, the page read alone under a key that may not write, its wait and its failure.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlaybookLine, PlaybookPage } from "@shared/playbook/page";
import type { HostRead } from "../../../lib/connection/hostRead";

const h = vi.hoisted(() => ({ titles: {} as Record<string, string>, wanted: [] as unknown[], toasts: [] as { line: string; undo?: () => void }[] }));
vi.mock("../../../components/choice-select", async () => await import("../../../components/choice-select-body"));
vi.mock("../../../lib/sounds", () => ({ playCue: () => {} }));
vi.mock("../../../lib/tcserver/store", () => ({ useWanted: (ids: unknown[]) => void h.wanted.push(...ids), useSessionMetaValue: (id: string | undefined) => (id ? h.titles[id] : undefined) }));
vi.mock("../../../components/ui/toaster", () => ({
  loadToast: async () => Object.assign((line: string, options?: { action?: { onClick: () => void } }) => void h.toasts.push({ line, undo: options?.action?.onClick }), { error: () => {} }),
}));

import type { LearnedHere, Offered } from "./learnedPort";
import type { Ways } from "./useWays";
import { EVERYWHERE, type Level, type Pages } from "./ways";
import { WaysPage } from "./WaysPage";

const line = (id: string, text: string, extra: Partial<PlaybookLine> = {}): PlaybookLine => ({ id, text, reach: "batch", addedAt: 1, ...extra });
const ALL: Level = { id: EVERYWHERE, title: "Everywhere", environmentId: "box", workspaceId: null, work: false };
const TRAIL: Level = { id: "code:wl_1", title: "Trail guide", environmentId: "box", workspaceId: "w1", work: false };
const read = <T,>(value: T | undefined, error: string | null = null): HostRead<T> => ({ value, error, retry: vi.fn(async () => {}), set: vi.fn() });

let pages: Pages;
let writes: { level: string; page: PlaybookPage | null }[];
let decided: { text: string; decision: string; workspaceId: string }[];
let refuse: string | null;

function ways(over: Partial<Ways> = {}): Ways {
  return {
    levels: [ALL, TRAIL],
    pages: read(pages),
    learned: read<LearnedHere>({ facts: [], offered: [] }),
    mayWrite: true,
    now: () => pages,
    write: async (level, page) => {
      if (refuse) throw new Error(refuse);
      writes.push({ level: level.id, page });
      pages = { ...pages, [level.id]: page };
    },
    add: vi.fn(async () => {}),
    decide: async (one, decision) => void decided.push({ text: one.text, decision, workspaceId: one.workspaceId }),
    ...over,
  };
}
const show = (over: Partial<Ways> = {}, adding = false) => render(<WaysPage ways={ways(over)} adding={adding} onAdded={() => {}} computer="Box" onOpenMessage={() => {}} />);
const section = (name: string): HTMLElement => screen.getByRole("heading", { name }).closest("section")!;
const rowOf = (text: string): HTMLElement => screen.getByText(text).closest<HTMLElement>("[data-slot=page-row]")!;
async function pick(text: string, item: string) {
  await act(async () => {
    fireEvent.click(within(rowOf(text)).getByRole("button", { name: "Line actions" }));
  });
  await act(async () => {
    fireEvent.click(await screen.findByRole("menuitem", { name: item }));
  });
}

beforeEach(() => {
  pages = {
    [EVERYWHERE]: { lines: [line("a", "Show me the run plan first."), line("b", "Ask me nothing while I am away.", { reach: "master" })] },
    [TRAIL.id]: { lines: [line("c", "Maps are proven on real trail data.", { from: { sessionId: "s1", seq: 3, at: 5 } })] },
  };
  writes = [];
  decided = [];
  refuse = null;
  h.titles = { s1: "Redraw the maps" };
  h.toasts = [];
});
afterEach(cleanup);

describe("the list", () => {
  it("shows each part's lines in his order, and under a line only who reads it and the thread it came from", () => {
    show();
    expect(within(section("Everywhere")).getAllByRole("button", { name: /^Edit “/ }).map((b) => b.getAttribute("aria-label"))).toEqual(["Edit “Show me the run plan first.”", "Edit “Ask me nothing while I am away.”"]);
    expect(rowOf("Show me the run plan first.").querySelector("[data-slot=item-description]")).toBeNull();
    expect(rowOf("Ask me nothing while I am away.").textContent).toContain("Masters only");
    expect(rowOf("Maps are proven on real trail data.").textContent).toContain("From Redraw the maps");
    // The thread a line was kept from is asked for, since most are archived by now.
    expect(h.wanted.filter(Boolean)).toEqual(expect.arrayContaining(Object.keys(h.titles)));
  });

  it("says a part is empty in one line", () => {
    pages = { [EVERYWHERE]: null, [TRAIL.id]: null };
    show();
    expect(within(section("Everywhere")).getByText("No lines yet")).toBeTruthy();
    expect(within(section("Trail guide")).getByText("No lines yet")).toBeTruthy();
    expect(within(section("A new master reads")).getByText("Nothing of yours yet")).toBeTruthy();
  });

  it("moves a line up and down from its menu, and offers no move past an end", async () => {
    show();
    await act(async () => {
      fireEvent.click(within(rowOf("Show me the run plan first.")).getByRole("button", { name: "Line actions" }));
    });
    expect((await screen.findByRole("menuitem", { name: "Move up" })).getAttribute("aria-disabled")).toBe("true");
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Move down" }));
    });
    expect(writes).toEqual([{ level: EVERYWHERE, page: { lines: [pages[EVERYWHERE]!.lines[0], pages[EVERYWHERE]!.lines[1]] } }]);
    expect(writes[0].page!.lines.map((l) => l.id)).toEqual(["b", "a"]);
  });

  it("moves a line to another part: written there first, then taken from here", async () => {
    show();
    await pick("Show me the run plan first.", "Move to Trail guide");
    expect(writes.map((w) => [w.level, w.page!.lines.map((l) => l.id)])).toEqual([
      [TRAIL.id, ["c", "a"]],
      [EVERYWHERE, ["b"]],
    ]);
  });

  it("removes a line at once and puts it back where it stood on Undo", async () => {
    show();
    await pick("Show me the run plan first.", "Remove");
    expect(writes.at(-1)!.page!.lines.map((l) => l.id)).toEqual(["b"]);
    expect(h.toasts.map((t) => t.line)).toEqual(["Line removed"]);
    await act(async () => h.toasts[0].undo!());
    expect(writes.at(-1)!.page!.lines.map((l) => l.id)).toEqual(["a", "b"]);
  });

  it("says why under the part when the computer refuses a change", async () => {
    refuse = "refused: his playbook lives on box; it is offline";
    show();
    await pick("Show me the run plan first.", "Remove");
    expect(within(section("Everywhere")).getByRole("alert").textContent).toBe("His playbook lives on box; it is offline");
    expect(h.toasts).toEqual([]);
  });

  it("opens a line in its dialog on a press, and a new one from the title line's verb", () => {
    const { unmount } = show();
    fireEvent.click(screen.getByRole("button", { name: "Edit “Ask me nothing while I am away.”" }));
    const dialog = screen.getByRole("dialog", { name: "Edit line" });
    expect((within(dialog).getByRole("textbox") as HTMLTextAreaElement).value).toBe("Ask me nothing while I am away.");
    unmount();
    show({}, true);
    expect(screen.getByRole("dialog", { name: "New line" })).toBeTruthy();
  });
});

describe("Lowest effort", () => {
  it("reads High until he sets it, and writes his choice to the everywhere part with its lines kept", async () => {
    show();
    const select = screen.getByRole("combobox", { name: "Lowest effort" });
    expect(select.textContent).toContain("High");
    await act(async () => {
      fireEvent.click(select);
    });
    const option = await screen.findByRole("option", { name: "Extra high" });
    await act(async () => {
      fireEvent.pointerDown(option, { pointerType: "mouse" });
      fireEvent.click(option);
    });
    expect(writes).toEqual([{ level: EVERYWHERE, page: { lines: writes[0].page!.lines, floor: "xhigh" } }]);
    expect(writes[0].page!.lines.map((l) => l.id)).toEqual(["a", "b"]);
  });
});

describe("what a new master reads", () => {
  it("gives each workspace part its lines and size against the share, and opens the block itself", () => {
    show();
    const row = within(section("A new master reads")).getByRole("button", { name: "What a new master reads in Trail guide" }).closest<HTMLElement>("[data-slot=page-row]")!;
    expect(row.textContent).toMatch(/3 lines, \d+ of 2,048 bytes/);
    fireEvent.click(within(row).getByRole("button"));
    const dialog = screen.getByRole("dialog", { name: "What a new master reads" });
    expect(dialog.textContent).toContain("## His playbook");
    expect(dialog.textContent).toContain("- Maps are proven on real trail data.");
  });

  it("draws the cut where it falls once the page passes the share", () => {
    const long = (id: string) => line(id, `${id} ${"word ".repeat(60)}`.trim());
    pages = { [EVERYWHERE]: { lines: ["a", "b", "c"].map(long) }, [TRAIL.id]: { lines: ["d", "e", "f", "g", "h"].map(long) } };
    show();
    expect(section("Everywhere").querySelector("[data-cut]")).toBeNull();
    const cut = section("Trail guide").querySelector<HTMLElement>("[data-cut]")!;
    expect(cut.textContent).toBe("A new master reads the lines below as a count");
    expect(cut.previousElementSibling).not.toBeNull();
    expect(section("A new master reads").textContent).toMatch(/\d of 8 lines whole/);
  });
});

describe("what the app noticed", () => {
  const offered: Offered[] = [
    { id: "a", text: "Start all that can start.", why: "In 5 masters here", reach: "batch", workspaceId: "w1" },
    { id: "b", text: "Batches here end: land as they finish, gate.", why: "The last 3 batches here ended this way", reach: "master", workspaceId: "w1" },
  ];
  const facts = [{ id: "reviews" as const, text: "142 reviewed jobs took a median 2 rounds.", cases: 142, days: 60 }, { id: "now" as const, text: "Fable is limited.", cases: 0, days: 0 }];

  it("offers each line with the count that earned it; Add and Dismiss are one press each, for the part it was offered for", async () => {
    show({ learned: read<LearnedHere>({ facts, offered }) });
    const first = screen.getByText("Start all that can start.").closest<HTMLElement>("[data-slot=page-row]")!;
    expect(first.textContent).toContain("In 5 masters here");
    await act(async () => {
      fireEvent.click(within(first).getByRole("button", { name: "Add" }));
    });
    const second = screen.getByText("Batches here end: land as they finish, gate.").closest<HTMLElement>("[data-slot=page-row]")!;
    await act(async () => {
      fireEvent.click(within(second).getByRole("button", { name: "Dismiss" }));
    });
    expect(decided).toEqual([
      { text: "Start all that can start.", decision: "add", workspaceId: "w1" },
      { text: "Batches here end: land as they finish, gate.", decision: "dismiss", workspaceId: "w1" },
    ]);
  });

  it("names the part a line is for once the workspace has several, and not with one", () => {
    const job: Level = { id: "job:trail", title: "Trail", environmentId: "box", workspaceId: "j1", work: true };
    const { unmount } = show({ levels: [ALL, job, TRAIL], learned: read<LearnedHere>({ facts, offered: [{ ...offered[0], workspaceId: "j1" }, offered[1]] }) });
    expect(screen.getByText("In 5 masters here, for Trail")).toBeTruthy();
    expect(screen.getByText("The last 3 batches here ended this way, for Trail guide")).toBeTruthy();
    unmount();
    show({ learned: read<LearnedHere>({ facts, offered }) });
    expect(screen.getByText("In 5 masters here")).toBeTruthy();
  });

  it("shows the counted facts with their window and computer, never the Now lines, and says when there are none", () => {
    const { unmount } = show({ learned: read<LearnedHere>({ facts, offered: [] }) });
    expect(within(section("Before here")).getByText("142 reviewed jobs took a median 2 rounds.")).toBeTruthy();
    expect(section("Before here").textContent).toContain("The last 60 days on Box");
    expect(screen.queryByText("Fable is limited.")).toBeNull();
    expect(within(section("Noticed here")).getByText("Nothing yet")).toBeTruthy();
    unmount();
    show();
    expect(within(section("Before here")).getByText("Facts show once eight threads have run here")).toBeTruthy();
  });

  it("has neither section outside a workspace", () => {
    show({ levels: [ALL], learned: null });
    expect(screen.queryByRole("heading", { name: "Noticed here" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Before here" })).toBeNull();
    expect(within(section("A new master reads")).getByRole("button", { name: "What a new master reads in Everywhere" })).toBeTruthy();
  });
});

describe("a window that may not write, a wait and a failure", () => {
  it("reads the page alone: no menu, no open row, the setting as a word, no Add or Dismiss", () => {
    show({ mayWrite: false, learned: read<LearnedHere>({ facts: [], offered: [{ id: "a", text: "Start all that can start.", why: "In 5 masters here", reach: "batch", workspaceId: "w1" }] }) });
    expect(screen.queryByRole("button", { name: "Line actions" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Edit “/ })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Lowest effort" })).toBeNull();
    expect(rowOf("Lowest effort").textContent).toContain("High");
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
    expect(screen.getByText("Start all that can start.")).toBeTruthy();
  });

  it("waits in bones, with no row of its own yet", () => {
    show({ pages: read<Pages>(undefined), learned: read<LearnedHere>(undefined) });
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Line actions" })).toBeNull();
    // The headings stand while their rows load, so nothing moves when the rows land.
    expect(screen.getByRole("heading", { name: "Everywhere" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "A new master reads" })).toBeTruthy();
    expect(screen.queryByText("No lines yet")).toBeNull();
  });

  it("says the computer did not answer, with Retry", () => {
    const failed = read<Pages>(undefined, "The host did not answer");
    show({ pages: failed });
    expect(screen.getByRole("alert").textContent).toBe("The host did not answer");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(failed.retry).toHaveBeenCalledTimes(1);
  });
});
