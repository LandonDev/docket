// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SignInRow } from "./Computer";

afterEach(() => {
  cleanup();
  delete (window as { tcBrowser?: unknown }).tcBrowser;
});

const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await act(async () => void (await new Promise((done) => setTimeout(done, 0))));
};

describe("Sign in with 1Password, in Settings › Computer use", () => {
  it("is off by default, says in one line what it needs, and turns on from this window", async () => {
    let on = false;
    const setSignInSetting = vi.fn(async (next: boolean) => ((on = next), { on, available: true }));
    window.tcBrowser = { signInSetting: async () => ({ on, available: true }), setSignInSetting } as never;
    render(<SignInRow />);
    await settle();
    const sw = screen.getByRole("switch", { name: "Sign in with 1Password" });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText("Needs 1Password and Touch ID on this Mac.")).toBeTruthy();
    await act(async () => void fireEvent.click(sw));
    await settle();
    expect(setSignInSetting).toHaveBeenCalledWith(true);
  });

  it("is not drawn where this computer cannot have it, or with no browser bridge", async () => {
    window.tcBrowser = { signInSetting: async () => ({ on: false, available: false }), setSignInSetting: async () => null } as never;
    const view = render(<SignInRow />);
    await settle();
    expect(view.container.querySelector('[data-setting="computer.signIn"]')).toBeNull();
    cleanup();
    delete (window as { tcBrowser?: unknown }).tcBrowser;
    expect(render(<SignInRow />).container.querySelector('[data-setting="computer.signIn"]')).toBeNull();
  });
});
