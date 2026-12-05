// @vitest-environment jsdom
/**
 * A thread's addon_key card: its first press reads Enter key… and opens one password field; Save writes the value
 * into the add-on's grant on the thread's host, and only then does the card allow. The value never rides the
 * decision. Deny and Cancel save nothing. The dialog is in the dialogs chunk, so it mounts a tick after the press.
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
import { ApprovalCard } from "./ApprovalCard";

const SECRET = "xoxp-not-a-real-value";
const ask = { addonId: "ad_1", addon: "fake", name: "FAKE_TOKEN" };
const block: Block = { id: "a", role: "tool", text: "Enter FAKE_TOKEN for fake", tool: { name: "addon_key" }, approval: { requestId: 7, key: ask } };
let request: ReturnType<typeof vi.fn>;

// The first import of the dialogs barrel takes longer than a find waits.
beforeAll(() => dialogsChunk.load(), 30_000);
beforeEach(() => {
  request = vi.fn(async () => ({ ok: true }));
  vi.spyOn(sessionStore, "environmentOf").mockReturnValue("env_box");
  vi.spyOn(registry, "environment").mockReturnValue({ id: "env_box", name: "The box", routes: [], credentialRef: null });
  vi.spyOn(registry, "statusOf").mockReturnValue({ ...IDLE_STATUS, transport: "open" });
  vi.spyOn(registry, "statuses").mockReturnValue(new Map([["env_box", { ...IDLE_STATUS, transport: "open" }]]));
  vi.spyOn(registry, "link").mockReturnValue({ request } as never);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const draw = (onApproval: (id: string | number, decision: string) => void) =>
  render(
    <TranscriptSessionContext.Provider value="s1">
      <ApprovalCard block={block} onApproval={onApproval} />
    </TranscriptSessionContext.Provider>,
  );

describe("an addon_key card", () => {
  it("saves the value into the grant on the thread's host, then allows", async () => {
    const decisions: unknown[][] = [];
    draw((...args) => void decisions.push(args));
    fireEvent.click(screen.getByRole("button", { name: "Enter key…" }));
    expect(decisions).toEqual([]);
    const field = (await screen.findByLabelText("FAKE_TOKEN")) as HTMLInputElement;
    expect(field.type).toBe("password");
    fireEvent.change(field, { target: { value: SECRET } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(decisions).toEqual([[7, "allow"]]));
    expect(registry.link).toHaveBeenCalledWith("env_box");
    expect(request).toHaveBeenCalledWith("addons.grant.setFields", { id: "ad_1", fields: { FAKE_TOKEN: SECRET } });
    expect(JSON.stringify(decisions)).not.toContain(SECRET);
  });

  it("allows nothing when the save is refused, and says why", async () => {
    request.mockRejectedValueOnce(new Error("refused: the box is out of reach"));
    const decisions: unknown[][] = [];
    draw((...args) => void decisions.push(args));
    fireEvent.click(screen.getByRole("button", { name: "Enter key…" }));
    fireEvent.change(await screen.findByLabelText("FAKE_TOKEN"), { target: { value: SECRET } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("The box is out of reach");
    expect(decisions).toEqual([]);
  });

  it("denies without a dialog, and Cancel saves nothing", async () => {
    const decisions: unknown[][] = [];
    draw((...args) => void decisions.push(args));
    fireEvent.click(screen.getByRole("button", { name: "Enter key…" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    expect(decisions).toEqual([[7, "deny"]]);
  });
});

describe("the key ask on the block", () => {
  it("comes from an addon_key approval's input and from no other tool's", () => {
    const input = { addon: "fake", key: "FAKE_TOKEN", where: "every workspace", addonId: "ad_1" };
    const [keyed] = attachApprovalBlock([], "/", { requestId: 1, title: "Enter FAKE_TOKEN for fake", name: "addon_key", input });
    expect(keyed!.approval).toEqual({ requestId: 1, key: ask });
    const [other] = attachApprovalBlock([], "/", { requestId: 2, title: "Run", name: "Bash", input });
    expect(other!.approval).toEqual({ requestId: 2 });
  });
});
