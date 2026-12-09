// @vitest-environment jsdom
/**
 * A draft's rounds in its head, the same in Mail → Drafts and beside a chat (docs/agents/work-mail.md "Rounds"):
 * the menu lists every round newest first, a pick shows its changes, reading changes nothing, and Restore is his
 * press alone; no round is taken or left.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Round } from "./rounds";

const lifeos = vi.hoisted(() => ({
  rounds: [] as Round[] | Error,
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
            if (name === "compose:get") return { row: { message: lifeos.doc } };
            if (lifeos.rounds instanceof Error) throw lifeos.rounds;
            return lifeos.rounds;
          },
          onUpdate: () => () => {},
        };
      },
  };
  return { useConvex: () => client };
});
const toasts = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("../../components/ui/toaster", async (original) => ({ ...(await original<object>()), loadToast: async () => ({ error: toasts.error }) }));
vi.mock("work-kit/mail", async (original) => ({ ...(await original<object>()), useMailKit: () => ({ originLabel: () => ({ label: "Drafted in", name: "Status mail" }) }) }));

const { DraftRounds } = await import("./DraftRounds");

const dana = { name: "Dana Lee", address: "dana@x.test" };
// Today at noon, so no round falls on yesterday (a weekday before its time) when the suite runs just after midnight.
const NOON = new Date().setHours(12, 0, 0, 0);
const round = (n: number, text: string, extra: Partial<Round> = {}): Round => ({ n, by: "agent:box:t1", at: NOON - (4 - n) * 60_000, kind: "write", subject: "Re: tables", to: [dana], cc: [], text, ...extra });
const live = (text: string) => ({ subject: "Re: tables", to: [dana], cc: [], text });

afterEach(() => {
  cleanup();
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
    expect(items.map((i) => i.textContent?.replace(/\d+:\d+.*$/, "").trim())).toEqual(["Round 3, Status mail", "Round 2, Status mail", "Round 1, Status mail", "Compare with the first draft"]);
    fireEvent.click(items[1]!);
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Round 2");
    // Its author and time as one comma sentence under the title, never a middle dot.
    expect(dialog.textContent).toMatch(/Status mail, \d+:\d+/);
    expect(dialog.textContent).not.toContain("·");
    expect(dialog.querySelector(".line-through")?.textContent).toContain("Two");
    expect(lifeos.mutation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Restore this round" }));
    await waitFor(() => expect(lifeos.mutation).toHaveBeenCalledWith(expect.anything(), { id: "d1", n: 2 }));
  });

  it("words a failed restore once: LifeOS's own refusal is said, a raw one is not", async () => {
    lifeos.rounds = [round(2, "Three tables will do."), round(1, "Two tables will do.")];
    lifeos.doc = live("Three tables will do.");
    for (const [message, said] of [
      ["[CONVEX M(compose:restoreRound)] Uncaught ConvexError: That round is gone", "That round is gone"],
      ["[CONVEX M(compose:restoreRound)] Server Error\n    at restore (/srv/lifeos/convex/compose.ts:40:3)", undefined],
    ] as const) {
      toasts.error.mockClear();
      lifeos.mutation.mockImplementationOnce(async () => {
        throw new Error(message);
      });
      render(<DraftRounds id="d1" />);
      fireEvent.click((await openMenu())[1]!);
      await screen.findByRole("dialog");
      fireEvent.click(screen.getByRole("button", { name: "Restore this round" }));
      await waitFor(() => expect(toasts.error).toHaveBeenCalledWith("The round could not be restored", { description: said }));
      cleanup();
    }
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

  it("offers no Take or Leave on any round: an agent's edit is already in the draft; files and Bcc changes are named", async () => {
    const plan = { name: "Floor plan.pdf", size: 2048 };
    lifeos.rounds = [
      round(3, "Three tables will do.", { kind: "write", bcc: [{ address: "books@x.test" }], files: [plan] }),
      round(2, "Two tables will do.", { kind: "mine", by: "owner", bcc: [], files: [] }),
      round(1, "Two tables.", { bcc: [], files: [] }),
    ];
    lifeos.doc = { ...live("Three tables will do."), bcc: [{ address: "books@x.test" }], attachments: [plan] };
    render(<DraftRounds id="d1" />);
    const items = await openMenu();
    expect(items[1]!.textContent).toContain("Round 2, You");
    expect(document.body.textContent).not.toMatch(/Waiting for you/);
    fireEvent.click(items[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Bcc");
    expect(dialog.textContent).toContain("books@x.test");
    expect(dialog.textContent).toContain("Files");
    expect(dialog.textContent).toContain("Floor plan.pdf");
    for (const name of ["Take rewrite", "Leave it", "Take", "Leave", "Accept", "Reject"]) expect(screen.queryByRole("button", { name })).toBeNull();
  });
});
