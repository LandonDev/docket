// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SEED_BOOK, withDefault, type ReviewBook } from "@server/shared/reviewBook";

const link = vi.hoisted(() => ({
  book: null as unknown,
  mayChange: true,
  reads: 0,
  set: vi.fn(async (_params: unknown): Promise<unknown> => null),
}));
const keyRights = vi.hoisted(() => ({ write: true }));
const catalog = vi.hoisted(() => ({ missing: null as string | null }));
vi.mock("../../../lib/linkMay", async (original) => ({ ...(await original<typeof import("../../../lib/linkMay")>()), useLinkMay: () => keyRights.write }));
vi.mock("../../../lib/settings/computerName", async (original) => {
  const real = await original<typeof import("../../../lib/settings/computerName")>();
  const own = { name: "MacBook Pro", own: true };
  return { ...real, useComputerName: () => own, useComputerNames: () => () => own, useReadFailWords: () => (error: string) => error };
});
vi.mock("../../../components/choice-select", async () => await import("../../../components/choice-select-body"));
vi.mock("../../../components/choice-combobox", async () => await import("../../../components/choice-combobox-body"));
vi.mock("../../../lib/tcserver/workspaces", () => ({
  useWorkspaceCatalog: () => ({
    workspaces: [{ id: "w1", name: "temp-code", environmentId: "local", linkId: "wl_temp" }],
    projects: [{ id: "p1", name: "settings-2", environmentId: "local", workspaceId: "w1", linkId: "pl_set" }],
  }),
}));
vi.mock("../../../lib/connection", () => ({
  registry: {
    primary: () => ({ environmentId: "local" }),
    linkOf: () => ({
      connected: true,
      onOpen: () => () => {},
      request: (method: string, params: unknown) => (method === "reviewRecipes.get" ? (link.reads++, Promise.resolve({ book: link.book, overridden: true, mayChange: link.mayChange })) : link.set(params)),
    }),
  },
}));
vi.mock("../../../lib/sounds", () => ({ playCue: () => {} }));
vi.mock("../../../lib/tcserver/rules", () => ({ useRulesScope: () => ({ scope: undefined, catalog: null }) }));
vi.mock("../../../lib/reviewScope", async (original) => ({
  ...(await original<typeof import("../../../lib/reviewScope")>()),
  // This computer's catalog: four of the five reviewers; Gemini is not on it.
  reviewerModel: (s: { provider: string; model: string }) => {
    const names: Record<string, string> = { "claude-opus-5-6": "Opus 5.6", "gpt-6.3-astra": "GPT-6.3 Astra", "muse-wonder-full-1.0": "Muse Wonder Full", "claude-fable-5-2": "Fable 5.2", "gemini-4-neon": "Gemini 4 Neon" };
    return names[s.model] && !(catalog.missing && s.model === catalog.missing) ? { id: s.model, nativeId: s.model, name: names[s.model], harness: s.provider } : null;
  },
  reviewerModelOptions: (provider: string) => (provider === "claude" ? [{ value: "claude-opus-5-6", label: "Opus 5.6" }, { value: "claude-fable-5-2", label: "Fable 5.2" }] : []),
}));
// One account for Gemini, out of room until a known time: its seat says so in muted words.
const RESET = new Date(2026, 11, 19, 18, 10).getTime();
vi.mock("../../../stores/accounts", () => ({ useAccounts: () => ({ snapshot: { providers: {} } }) }));
vi.mock("../../../lib/reviewBook", async (original) => {
  const real = await original<typeof import("../../../lib/reviewBook")>();
  return { ...real, limitedUntil: (seat: { model: string }) => (seat.model === "gemini-4-neon" ? { until: RESET } : null) };
});

const { ReviewKinds } = await import("./ReviewKinds");

const saved = (): ReviewBook => (link.set.mock.calls.at(-1)?.[0] as { book: ReviewBook }).book;

async function draw(opts: { readOnly?: boolean } = {}) {
  render(<ReviewKinds environmentId="local" blocked={false} readOnly={opts.readOnly ?? false} />);
  await act(async () => {});
}

/** A select's choice, pressed as a mouse does: Base UI picks on the pointer's down and up. */
async function pick(name: string) {
  const option = await screen.findByRole("option", { name });
  await act(async () => {
    fireEvent.pointerDown(option, { pointerType: "mouse" });
    fireEvent.click(option);
  });
}

async function openKind(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
  await act(async () => {});
  return screen.getByRole("dialog");
}

beforeEach(() => {
  link.book = SEED_BOOK;
  link.mayChange = true;
  link.set.mockReset();
  link.set.mockImplementation(async () => null);
  keyRights.write = true;
  catalog.missing = null;
});
afterEach(cleanup);

describe("Settings → Reviews: his kinds of review", () => {
  it("lists Council first with its reviewers and their scores, then Screens", async () => {
    await draw();
    const rows = [...document.querySelectorAll("[data-recipe]")].map((r) => r.textContent);
    expect(rows[0]).toContain("Council");
    expect(rows[0]).toContain("Opus 9, Astra 8, Muse 8, Gemini 8");
    expect(rows[1]).toContain("Screens");
    expect(rows[1]).toContain("Opus 9");
  });

  it("gives a kind of work another kind at once, the rest of the book kept", async () => {
    await draw();
    fireEvent.click(screen.getByRole("combobox", { name: "Docs" }));
    await pick("Screens");
    await act(async () => {});
    expect(saved().defaults).toEqual({ ...SEED_BOOK.defaults, docs: "screens" });
    expect(saved().recipes).toEqual(SEED_BOOK.recipes);
  });

  it("edits a kind's reviewers in a press each, and saves only on Save", async () => {
    await draw();
    const dialog = await openKind("Council");
    // Gemini is limited: muted words in its own row, not a warning.
    expect(within(dialog).getByText("Limited until 6:10 PM, skipped until then")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("switch", { name: "Gemini 4 Neon reviews" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove GPT-6.3 Astra" }));
    // Muse moves first with the keyboard.
    const muse = dialog.querySelector('[data-seat="muse:muse-wonder-full-1.0"]') as HTMLElement;
    fireEvent.keyDown(muse, { key: "ArrowUp", altKey: true });
    fireEvent.keyDown(dialog.querySelector('[data-seat="muse:muse-wonder-full-1.0"]') as HTMLElement, { key: "ArrowUp", altKey: true });
    // Fable joins from the add menu.
    fireEvent.click(within(dialog).getByRole("button", { name: "Add a reviewer" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Fable 5.2" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "All pass" }));
    // A reviewer that falls silent is skipped only once he says after how long.
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Skip a silent reviewer after" }));
    await pick("20 min");
    expect(link.set).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await act(async () => {});
    const council = saved().recipes[0]!;
    expect(council.seats.map((s) => [s.model, !!s.off])).toEqual([
      ["muse-wonder-full-1.0", false],
      ["claude-opus-5-6", false],
      ["gemini-4-neon", true],
      ["claude-fable-5-2", false],
    ]);
    expect(council.all).toBe(true);
    expect(council.seatMinutes).toBe(20);
  });

  it("will not save a kind with no reviewer on, and says why", async () => {
    await draw();
    const dialog = await openKind("Screens");
    fireEvent.click(within(dialog).getByRole("switch", { name: "Opus 5.6 reviews" }));
    expect(within(dialog).getByText("Screens needs a reviewer that is on")).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps a refusal in the dialog", async () => {
    link.set.mockImplementation(async () => {
      throw new Error("refused: Kinds of review change only from your own window.");
    });
    await draw();
    const dialog = await openKind("Screens");
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove Opus 5.6" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Add a reviewer" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Fable 5.2" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await act(async () => {});
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(within(screen.getByRole("dialog")).getByText("Kinds of review change only from your own window.")).toBeTruthy();
  });

  it("makes a new kind from the first, saved under his name", async () => {
    await draw();
    fireEvent.click(screen.getByRole("button", { name: "New kind…" }));
    await act(async () => {});
    const dialog = screen.getByRole("dialog", { name: "New kind of review" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), { target: { value: "Security" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await act(async () => {});
    expect(saved().recipes.map((r) => r.name)).toEqual(["Council", "Screens", "Security"]);
  });

  it("names the places that differ and sets one for a project", async () => {
    link.book = withDefault(SEED_BOOK, { scope: "workspace", linkId: "wl_temp" }, "docs", "screens");
    await draw();
    expect(document.querySelector('[data-setting="reviews.places"]')?.textContent).toContain("Different in temp-code");
    fireEvent.click(screen.getByRole("button", { name: "Workspaces and projects" }));
    await act(async () => {});
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Place" }));
    await pick("settings-2");
    // A project follows its workspace: docs reads Screens above it.
    expect(within(dialog).getByRole("combobox", { name: "settings-2: Docs" }).textContent).toContain("Same as temp-code (Screens)");
    fireEvent.click(within(dialog).getByRole("combobox", { name: "settings-2: Plumbing" }));
    await pick("Screens");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await act(async () => {});
    expect(saved().projects).toEqual({ pl_set: { plumbing: "screens" } });
    expect(saved().workspaces).toEqual({ wl_temp: { docs: "screens" } });
  });

  it("shows a key that may not write the kinds as they stand, with no way to change them", async () => {
    keyRights.write = false;
    await draw();
    expect(screen.queryByRole("button", { name: "New kind…" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Docs" })).toBeNull();
    const dialog = await openKind("Council");
    expect(within(dialog).queryByRole("button", { name: "Save" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /^Remove/ })).toBeNull();
  });
});

describe("Settings → Reviews: a window that may not change the kinds", () => {
  it("opens them to read with one plain line, before any edit", async () => {
    link.mayChange = false;
    await draw();
    expect(screen.getByText("These change only from your own window.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "New kind…" })).toBeNull();
    const dialog = await openKind("Council");
    expect(within(dialog).queryByRole("button", { name: "Save" })).toBeNull();
    // The kind as words, with why under its title: no control he cannot use.
    expect(within(dialog).getByText("Kinds of review change only from your own window.")).toBeTruthy();
    expect(within(dialog).queryAllByRole("combobox")).toHaveLength(0);
    expect(within(dialog).queryAllByRole("switch")).toHaveLength(0);
    expect(within(dialog).getByText("Any that ran pass")).toBeTruthy();
    expect(dialog.querySelector('[data-seat="claude:claude-opus-5-6"]')!.textContent).toContain("High");
  });

  it("says a refused save in his words, with no code in front", async () => {
    link.set.mockImplementation(async () => {
      throw new Error("refused: Kinds of review are kept on The box, which is offline.");
    });
    await draw();
    const dialog = await openKind("Screens");
    fireEvent.click(within(dialog).getByRole("button", { name: "All pass" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await act(async () => {});
    expect(within(screen.getByRole("dialog")).getByText("Kinds of review are kept on The box, which is offline.")).toBeTruthy();
  });
});

describe("Settings → Reviews: a kind's dialog by keyboard and by eye", () => {
  it("names a reviewer that will not read, and why", async () => {
    catalog.missing = "muse-wonder-full-1.0";
    await draw();
    const dialog = await openKind("Council");
    expect(dialog.querySelector('[data-seat="muse:muse-wonder-full-1.0"]')!.textContent).toMatch(/Not on this (Mac|PC|computer), skipped there/);
    expect(within(dialog).getByText("Limited until 6:10 PM, skipped until then")).toBeTruthy();
    // A reviewer that reads has no line under its name.
    expect(dialog.querySelector('[data-seat="claude:claude-opus-5-6"]')!.textContent).not.toMatch(/skipped|Limited|Not on/);
  });

  it("keeps the keyboard in the list after Remove, says what moved, and sets a reviewer's effort", async () => {
    await draw();
    const dialog = await openKind("Council");
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove GPT-6.3 Astra" }));
    await act(async () => {});
    expect(document.activeElement?.getAttribute("data-seat")).toBe("muse:muse-wonder-full-1.0");
    expect(dialog.querySelector("[aria-live=polite]")!.textContent).toBe("GPT-6.3 Astra removed");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp", altKey: true });
    await act(async () => {});
    expect(dialog.querySelector("[aria-live=polite]")!.textContent).toBe("Muse Wonder Full, 1 of 3");
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Opus 5.6 effort" }));
    await pick("Max");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await act(async () => {});
    expect(saved().recipes[0]!.seats.map((s) => [s.model, s.effort])).toEqual([
      ["muse-wonder-full-1.0", "high"],
      ["claude-opus-5-6", "max"],
      ["gemini-4-neon", "high"],
    ]);
  });

  it("opens a new kind with its name chosen, to type over", async () => {
    await draw();
    fireEvent.click(screen.getByRole("button", { name: "New kind…" }));
    await act(async () => {});
    const name = within(screen.getByRole("dialog")).getByRole("textbox", { name: "Name" }) as HTMLInputElement;
    expect([name.selectionStart, name.selectionEnd]).toEqual([0, "New kind".length]);
  });
});

describe("Settings → Reviews: another computer's change", () => {
  it("is never written over: the stale save is refused in his words and the page reads the book again", async () => {
    link.set.mockImplementation(async () => {
      throw new Error("refused: Kinds of review changed on another computer since you opened them. They show as they stand now.");
    });
    await draw();
    const before = link.reads;
    const dialog = await openKind("Screens");
    fireEvent.click(within(dialog).getByRole("button", { name: "All pass" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await act(async () => {});
    expect(within(screen.getByRole("dialog")).getByText("Kinds of review changed on another computer since you opened them. They show as they stand now.")).toBeTruthy();
    expect(link.reads).toBeGreaterThan(before);
  });

  it("sends the revision it read, and reads the book again when the window comes forward", async () => {
    link.book = { ...SEED_BOOK, rev: 7 };
    await draw();
    fireEvent.click(screen.getByRole("combobox", { name: "Docs" }));
    await pick("Screens");
    expect(saved().rev).toBe(7);
    const before = link.reads;
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(link.reads).toBeGreaterThan(before);
  });
});
