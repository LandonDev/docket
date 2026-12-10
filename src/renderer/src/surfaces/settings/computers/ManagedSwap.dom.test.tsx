// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MANAGED_LOSES } from "@server/shared/computerKind";
import type { RekeyOutcome, RekeyPreview, RekeyStart } from "@server/shared/contract-devices";
import { ManagedSwapDialog } from "./ManagedSwap";

/** "Change to a managed computer…": the keys that end and what it loses before the press, the narrower key's switch. */

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const jobs = [{ sector: "purdue", name: "Purdue" }];
const preview = (over: Partial<RekeyPreview> = {}) => async (): Promise<RekeyPreview> => ({
  envId: "env_pc",
  name: "Purdue laptop",
  keys: [
    { id: "k1", name: "Purdue laptop" },
    { id: "k2", name: "Made at Purdue" },
  ],
  refusal: null,
  ...over,
});

afterEach(cleanup);

describe("Change to a managed computer", () => {
  it("lists the keys that end and what it loses, then sends his choice with the narrower key when switched on", async () => {
    const sent: RekeyStart[] = [];
    let closed = 0;
    render(
      <ManagedSwapDialog
        envId="env_pc"
        name="ESS-ICA28JSWTVQ"
        jobs={jobs}
        onClose={() => void closed++}
        preview={preview()}
        start={async (p): Promise<RekeyOutcome> => (sent.push(p), { state: "done" })}
      />,
    );
    await flush();
    expect(screen.getByText("Change ESS-ICA28JSWTVQ to a managed computer")).toBeTruthy();
    expect(screen.getByText("Made at Purdue")).toBeTruthy();
    for (const line of MANAGED_LOSES) expect(screen.getByText(line)).toBeTruthy();
    // Managed by is filled from the one Work job; its switch is off until he turns it on.
    expect((screen.getByPlaceholderText("Purdue") as HTMLInputElement).value).toBe("Purdue");
    fireEvent.click(screen.getByRole("switch"));
    fireEvent.click(screen.getByText("Change"));
    await flush();
    expect(sent).toEqual([{ envId: "env_pc", by: "Purdue", sector: "purdue", narrow: true }]);
    await act(async () => void (await new Promise((r) => setTimeout(r, 400))));
    expect(closed).toBe(1);
  });

  it("says why it cannot run now, and offers no Change", async () => {
    render(<ManagedSwapDialog envId="env_pc" name="PC" jobs={jobs} onClose={() => {}} preview={preview({ refusal: "it is not linked now; switch it on and try again", keys: [] })} />);
    await flush();
    expect(screen.getByText("Not now: it is not linked now; switch it on and try again.")).toBeTruthy();
    expect((screen.getByText("Change").closest("button") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText(MANAGED_LOSES[0])).toBeNull();
  });

  it("says when the PC has until, if it has not finished in the minute, and when it ended", async () => {
    render(<ManagedSwapDialog envId="env_pc" name="PC" jobs={jobs} onClose={() => {}} preview={preview()} start={async () => ({ state: "waiting", expiresAt: Date.UTC(2026, 11, 10, 22, 15) })} />);
    await flush();
    fireEvent.click(screen.getByText("Change"));
    await flush();
    expect(screen.getByText(/to finish\. Until then its key is unchanged\./)).toBeTruthy();
    expect(screen.getByText("Done")).toBeTruthy();
    cleanup();
    render(<ManagedSwapDialog envId="env_pc" name="PC" jobs={jobs} onClose={() => {}} preview={preview()} start={async () => ({ state: "ended", why: "The PC did not finish within 15 minutes. Its key is unchanged." })} />);
    await flush();
    fireEvent.click(screen.getByText("Change"));
    await flush();
    expect(screen.getByText("The PC did not finish within 15 minutes. Its key is unchanged.")).toBeTruthy();
  });
});
