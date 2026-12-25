// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Block } from "../../lib/session";
import { ApprovalCard, heldOf } from "./ApprovalCard";
import { shellStore } from "../../stores/shell";
import { TranscriptSessionContext } from "../transcriptSession";
import { sessionStore } from "../../lib/tcserver/store";
import { wantedOutbox, wantOutbox } from "../../lib/outboxWant";

const approval = (name: string, input: unknown, decided?: "allow" | "deny", auto?: boolean): Block => ({
  id: "a",
  role: "approval",
  text: "",
  tool: { name, input, kind: name === "Bash" ? "execute" : "edit" },
  approval: { requestId: 7, decided, auto },
});

afterEach(cleanup);

describe("ApprovalCard", () => {
  it("carries its actions and the amber glyph, not the strip's word", () => {
    const { container } = render(<ApprovalCard block={approval("Bash", { command: "rm -rf build" })} />);
    expect(container.textContent).toBe("AllowDeny");
    expect(container.querySelector('[data-state="waiting"]')?.getAttribute("aria-label")).toBe("Needs you");
    expect(container.querySelector('[data-state="waiting"]')).not.toBeNull();
    expect(container.textContent).not.toContain("build");
    expect(container.querySelector("pre, code")).toBeNull();
  });

  it("a click draws the decision at once, before the host answers, and a second click sends nothing", () => {
    const onApproval = vi.fn(() => new Promise<void>(() => {}));
    const { container } = render(<ApprovalCard block={approval("Bash", { command: "ls" })} onApproval={onApproval} />);
    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(container.textContent).toBe("Allowed");
    expect(screen.queryByRole("button")).toBeNull();
    expect(onApproval).toHaveBeenCalledTimes(1);
  });

  it("a decision the host never took puts the buttons back and says so", async () => {
    const toasted = vi.hoisted(() => ({ error: [] as string[] }));
    vi.doMock("../../components/ui/toaster", async (original) => ({
      ...(await original<typeof import("../../components/ui/toaster")>()),
      loadToast: () => Promise.resolve(Object.assign(() => {}, { error: (m: string) => toasted.error.push(m) })),
    }));
    vi.resetModules();
    const { ApprovalCard: Card } = await import("./ApprovalCard");
    const onApproval = vi.fn(() => Promise.reject(new Error("link down")));
    const { container } = render(<Card block={approval("Bash", { command: "ls" })} onApproval={onApproval} />);
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    expect(container.textContent).toBe("Denied");
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Deny" })).toBeTruthy());
    await vi.waitFor(() => expect(toasted.error).toEqual(["Couldn't send the decision"]));
    vi.doUnmock("../../components/ui/toaster");
  });

  it("a decided approval is one line with no buttons", () => {
    for (const [decided, auto, line] of [
      ["allow", false, "Allowed"],
      ["deny", false, "Denied"],
      ["deny", true, "Denied automatically"],
    ] as const) {
      const { container, unmount } = render(<ApprovalCard block={approval("Bash", { command: "ls" }, decided, auto)} />);
      expect(container.textContent).toBe(line);
      expect(container.querySelector("button")).toBeNull();
      unmount();
    }
  });

  it("a verdict that mounts decided just shows, with no fade to replay", () => {
    const { container } = render(<ApprovalCard block={approval("Bash", { command: "ls" }, "deny")} />);
    const decided = container.querySelector<HTMLElement>('[data-slot="approval"]')!;
    expect(decided.className).toContain("min-h-7");
    expect(decided.className).not.toContain("animate-in");
  });

  it("a computer step waiting for the Mac reads Run now and Skip, which answer allow and deny", () => {
    const runSkip = (decided?: "allow" | "deny", auto?: boolean): Block => ({
      ...approval("computer_session", { app: "TextEdit" }, decided, auto),
      approval: { requestId: 7, decided, auto, choices: "run-skip" },
    });
    const onApproval = vi.fn();
    const { container } = render(<ApprovalCard block={runSkip()} onApproval={onApproval} />);
    expect(container.textContent).toBe("Run nowSkip");
    expect(container.querySelector('[data-state="waiting"]')).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Run now" }));
    expect(container.textContent).toBe("Ran now");
    cleanup();
    render(<ApprovalCard block={runSkip()} onApproval={onApproval} />);
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    expect(onApproval.mock.calls).toEqual([
      [7, "allow"],
      [7, "deny"],
    ]);
    cleanup();
    for (const [decided, auto, line] of [
      ["allow", false, "Ran now"],
      ["deny", false, "Skipped"],
      ["deny", true, "Skipped automatically"],
    ] as const) {
      const { container: decidedRow, unmount } = render(<ApprovalCard block={runSkip(decided, auto)} />);
      expect(decidedRow.textContent).toBe(line);
      expect(decidedRow.querySelector("button")).toBeNull();
      unmount();
    }
  });

});

describe("the held line", () => {
  const held = (detail: string): Block => ({ id: "h", role: "tool", text: "", tool: { name: "mcp__slack__post", detail, status: "completed" } }) as Block;
  const line = "Held as item 12: Send to Dana Lee: Re: budget. It waits for the owner's press. This is a finished step, not a failure.";

  it("reads the act out of the host's answer, and nothing out of any other", () => {
    expect(heldOf(held(line))).toEqual({ n: 12, act: "Send to Dana Lee: Re: budget" });
    expect(heldOf(held(JSON.stringify([{ type: "text", text: line }])))).toEqual({ n: 12, act: "Send to Dana Lee: Re: budget" });
    expect(heldOf(held("posted"))).toBeNull();
    // a shell echoing the words draws nothing
    expect(heldOf({ tool: { name: "Bash", detail: line } } as Block)).toBeNull();
  });

  it("says Held then the act, muted, never amber, and opens the Outbox", () => {
    const { container } = render(<ApprovalCard block={held(line)} />);
    expect(container.textContent).toBe("Held Send to Dana Lee: Re: budget");
    expect(container.querySelector('[data-state="waiting"]')).toBeNull();
    // The one Button, never a raw button: a line that lifts, no fill on hover or press.
    const row = screen.getByRole("button");
    expect(row.getAttribute("data-slot")).toBe("held");
    expect(row.className).toContain("group/button");
    for (const c of ["hover:bg-transparent", "active:bg-transparent", "text-muted-foreground", "font-normal"]) expect(row.className.split(" ")).toContain(c);
    fireEvent.click(screen.getByRole("button"));
    expect(shellStore.getState().outboxViewOpen).toBe(true);
  });

  it("opens the Outbox on its own item: the host's number on the thread's host", () => {
    const host = vi.spyOn(sessionStore, "environmentOf").mockReturnValue("box");
    try {
      render(
        <TranscriptSessionContext.Provider value="s1">
          <ApprovalCard block={held(line)} />
        </TranscriptSessionContext.Provider>,
      );
      fireEvent.click(screen.getByRole("button"));
      expect(wantedOutbox()).toEqual({ environmentId: "box", n: 12 });
    } finally {
      host.mockRestore();
      wantOutbox(null);
    }
  });
});
