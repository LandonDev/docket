// @vitest-environment jsdom
/**
 * A draft's rounds in its head, the same in Mail → Drafts and beside a chat (docs/agents/work-mail.md "Rounds"):
 * the menu lists every agent write newest first, a pick shows its changes, reading changes nothing, and Restore,
 * Take and Leave are his presses alone.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Round } from "./rounds";

const lifeos = vi.hoisted(() => ({
  rounds: [] as Round[] | Error,
  proposed: null as { at: number } | null,
  mutation: null as unknown as ReturnType<typeof vi.fn>,
  doc: null as unknown,
}));
vi.mock("convex/react", async () => {
  const { getFunctionName } = await import("convex/server");
  lifeos.mutation = vi.fn(async () => 1);
  // One client, as a provider gives: a new one each render would watch again each render.
  const client = {
      mutation: (...args: unknown[]) => lifeos.mutation(...args),
      watchQuery: (ref: Parameters<typeof getFunctionName>[0]) => {
        const name = getFunctionName(ref);
        return {
          localQueryResult: () => {
            if (name === "compose:get") return { row: { message: lifeos.doc, ...(lifeos.proposed ? { proposed: lifeos.proposed } : {}) } };
            if (lifeos.rounds instanceof Error) throw lifeos.rounds;
            return lifeos.rounds;
          },
          onUpdate: () => () => {},
        };
      },
  };
  return { useConvex: () => client };
});
vi.mock("work-kit/mail", async (original) => ({ ...(await original<object>()), useMailKit: () => ({ originLabel: () => ({ label: "Drafted in", name: "Status mail" }) }) }));

const { DraftRounds } = await import("./DraftRounds");

const dana = { name: "Dana Lee", address: "dana@x.test" };
const round = (n: number, text: string, extra: Partial<Round> = {}): Round => ({ n, by: "agent:box:t1", at: Date.now() - (4 - n) * 60_000, kind: "write", subject: "Re: tables", to: [dana], cc: [], text, ...extra });
const live = (text: string) => ({ subject: "Re: tables", to: [dana], cc: [], text });

afterEach(() => {
  cleanup();
  lifeos.proposed = null;
  lifeos.mutation.mockClear();
});

const openMenu = async () => {
  const trigger = screen.getByRole("button", { name: /Round/ });
  fireEvent.click(trigger);
  return screen.findAllByRole("menuitem");
};

describe("a draft's rounds menu", () => {
  it("draws nothing with one round he has not changed, nor when LifeOS keeps no rounds yet", () => {
    lifeos.rounds = [round(1, "Two tables will do.")];
    lifeos.doc = live("Two tables will do.");
    const { container, rerender } = render(<DraftRounds id="d1" />);
    expect(container.textContent).toBe("");
    lifeos.rounds = new Error("Could not find public function for 'compose:rounds'");
    rerender(<DraftRounds id="d2" />);
    expect(container.textContent).toBe("");
  });

  it("lists the rounds newest first with who wrote each, and a pick shows what it changed; Restore is his press", async () => {
    lifeos.rounds = [round(3, "Three long tables will do."), round(2, "Three tables will do."), round(1, "Two tables will do.")];
    lifeos.doc = live("Three long tables will do.");
    render(<DraftRounds id="d1" />);
    expect(screen.getByRole("button", { name: /Round 3/ })).toBeTruthy();
    const items = await openMenu();
    expect(items.map((i) => i.textContent?.replace(/\d+:\d+.*$/, "").trim())).toEqual(["Round 3 · Status mail", "Round 2 · Status mail", "Round 1 · Status mail", "Compare with the first draft"]);
    fireEvent.click(items[1]!);
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Round 2");
    expect(dialog.querySelector(".line-through")?.textContent).toContain("Two");
    expect(lifeos.mutation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Restore this round" }));
    await waitFor(() => expect(lifeos.mutation).toHaveBeenCalledWith(expect.anything(), { id: "d1", n: 2 }));
  });

  it("offers no Restore on the round the draft already says, and compares the first draft with the draft as it is now", async () => {
    lifeos.rounds = [round(2, "Three tables will do."), round(1, "Two tables will do.")];
    lifeos.doc = live("Three tables will do.");
    render(<DraftRounds id="d1" />);
    fireEvent.click((await openMenu())[0]!);
    await screen.findByRole("dialog");
    expect(screen.queryByRole("button", { name: "Restore this round" })).toBeNull();
    cleanup();
    render(<DraftRounds id="d1" />);
    fireEvent.click((await openMenu()).at(-1)!);
    expect((await screen.findByRole("dialog")).textContent).toContain("Since the first draft");
  });

  it("names a rewrite that waits, and takes or leaves it from its round", async () => {
    const waiting = round(2, "Three tables will do.", { kind: "proposal" });
    lifeos.rounds = [waiting, round(1, "Two tables will do.")];
    lifeos.proposed = { at: waiting.at };
    lifeos.doc = live("Two tables will do.");
    render(<DraftRounds id="d1" />);
    const items = await openMenu();
    expect(items[0]!.textContent).toContain("Waiting for you");
    fireEvent.click(items[0]!);
    await screen.findByRole("dialog");
    expect(screen.queryByRole("button", { name: "Restore this round" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Take rewrite" }));
    await waitFor(() => expect(lifeos.mutation).toHaveBeenCalledWith(expect.anything(), { id: "d1", take: true }));
  });
});
