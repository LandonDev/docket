// @vitest-environment jsdom
/**
 * A computer code card (shared/computer/codeCard.ts): its first press reads Enter code… and opens the window's picture
 * and one field; Enter sends the code to the thread's host (`computer.code`), which types it into the field and
 * settles the card. The code never rides a decision. Deny sends nothing; a card that stopped waiting says so.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Block } from "../../lib/session";
import { registry } from "../../lib/connection";
import { IDLE_STATUS } from "../../lib/connection/types";
import { sessionStore } from "../../lib/tcserver/store";
import { attachApprovalBlock } from "../../lib/harness/toolBlock";
import { TranscriptSessionContext } from "../transcriptSession";
import { dialogsChunk } from "../chunks";
import { ApprovalCard, decidedLine } from "./ApprovalCard";

vi.mock("../../lib/fs", async (original) => ({
  ...(await original<typeof import("../../lib/fs")>()),
  fileMedia: vi.fn(async () => ({ kind: "image", url: "blob:window" })),
}));

const CODE = "482913";
const ask = { app: "Safari", site: "Cloudflare", field: 'text field "Code"', picture: { path: "/att/computer/0004.jpg", width: 1280, height: 800 } };
const block: Block = { id: "c", role: "tool", text: "Type into Code", tool: { name: "mcp__app__computer_act" }, approval: { requestId: "a-1", code: ask } };
let request: ReturnType<typeof vi.fn>;

beforeAll(() => dialogsChunk.load(), 30_000);
beforeEach(() => {
  request = vi.fn(async () => ({ taken: true }));
  vi.spyOn(sessionStore, "environmentOf").mockReturnValue("env_mac");
  vi.spyOn(registry, "environment").mockReturnValue({ id: "env_mac", name: "This Mac", routes: [], credentialRef: null });
  vi.spyOn(registry, "statusOf").mockReturnValue({ ...IDLE_STATUS, transport: "open" });
  vi.spyOn(registry, "statuses").mockReturnValue(new Map([["env_mac", { ...IDLE_STATUS, transport: "open" }]]));
  vi.spyOn(registry, "link").mockReturnValue({ request } as never);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const draw = (onApproval: (id: string | number, decision: string) => void, b: Block = block) =>
  render(
    <TranscriptSessionContext.Provider value="s1">
      <ApprovalCard block={b} onApproval={onApproval} />
    </TranscriptSessionContext.Provider>,
  );

describe("a code card", () => {
  it("shows the window and what asks, sends the code to the thread's host alone, then says it went in", async () => {
    const decisions: unknown[][] = [];
    draw((...args) => void decisions.push(args));
    fireEvent.click(screen.getByRole("button", { name: "Enter code…" }));
    expect(await screen.findByText("Enter the code")).toBeTruthy();
    expect(screen.getByText("Cloudflare in Safari")).toBeTruthy();
    await waitFor(() => expect(document.querySelector('img[src*="window"]')).toBeTruthy());
    const field = screen.getByLabelText("Code") as HTMLInputElement;
    expect(field.autocomplete).toBe("one-time-code");
    expect(screen.getByRole("button", { name: "Enter" }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(field, { target: { value: ` ${CODE} ` } });
    fireEvent.click(screen.getByRole("button", { name: "Enter" }));
    await screen.findByText("Code entered");
    expect(registry.link).toHaveBeenCalledWith("env_mac");
    expect(request).toHaveBeenCalledWith("computer.code", { sessionId: "s1", requestId: "a-1", code: CODE });
    // the card's answer is the host's row: no decision carries the code, or goes at all
    expect(decisions).toEqual([]);
  });

  it("says so when the card stopped waiting, and keeps the dialog", async () => {
    request.mockResolvedValueOnce({ taken: false });
    draw(() => undefined);
    fireEvent.click(screen.getByRole("button", { name: "Enter code…" }));
    fireEvent.change(await screen.findByLabelText("Code"), { target: { value: CODE } });
    fireEvent.click(screen.getByRole("button", { name: "Enter" }));
    expect(await screen.findByText("This card is no longer waiting")).toBeTruthy();
    expect(screen.queryByText("Code entered")).toBeNull();
  });

  it("denies without a dialog, and Cancel sends nothing", async () => {
    const decisions: unknown[][] = [];
    draw((...args) => void decisions.push(args));
    fireEvent.click(screen.getByRole("button", { name: "Enter code…" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    expect(decisions).toEqual([["a-1", "deny"]]);
  });

  it("reads Code entered, Denied, or No longer waiting once settled", () => {
    expect(decidedLine({ requestId: 1, code: ask, decided: "allow" })).toBe("Code entered");
    expect(decidedLine({ requestId: 1, code: ask, decided: "deny" })).toBe("Denied");
    expect(decidedLine({ requestId: 1, code: ask, decided: "deny", auto: true })).toBe("No longer waiting");
  });
});

describe("the code ask on the block", () => {
  it("comes from a computer_code approval's input and from no other tool's", () => {
    const [coded] = attachApprovalBlock([], "/", { requestId: 1, title: "Enter the code for Cloudflare", name: "computer_code", input: ask });
    expect(coded!.approval).toEqual({ requestId: 1, code: ask });
    const [other] = attachApprovalBlock([], "/", { requestId: 2, title: "Run", name: "Bash", input: ask });
    expect(other!.approval).toEqual({ requestId: 2 });
  });
});
