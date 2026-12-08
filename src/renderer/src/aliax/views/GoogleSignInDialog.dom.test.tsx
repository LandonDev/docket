// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AntigravityAccountView, AntigravityCodeResult } from "@shared/contract-antigravity";
import { expectModalShape } from "@renderer/chrome/modalShape.testkit";
import { GoogleSignInDialog } from "./GoogleSignInDialog";

afterEach(cleanup);

const LINK = "https://accounts.google.com/o/oauth2/auth?client_id=x&response_type=code&state=s";
const ACCOUNT: AntigravityAccountView = { name: "g1@env_box", slot: "g1", label: "Work", email: "me@example.com", signedIn: true };

/** One computer's agy: each start hands out a new login, each code answers from `codes`. */
function agy(codes: AntigravityCodeResult[] = []) {
  let n = 0;
  const calls: [string, unknown][] = [];
  const request = vi.fn(async (method: string, params: unknown): Promise<unknown> => {
    calls.push([method, params]);
    if (method === "antigravity.signIn.start") return { loginId: `login-${++n}`, url: LINK };
    if (method === "antigravity.signIn.code") return codes.shift() ?? { ok: true, account: ACCOUNT };
    return null;
  });
  return { request: request as unknown as <T>(method: string, params: unknown) => Promise<T>, calls };
}

async function setup(request: <T>(method: string, params: unknown) => Promise<T>, account?: { slot: string; label: string }) {
  const onOpenChange = vi.fn();
  const onSignedIn = vi.fn();
  const view = render(<GoogleSignInDialog open onOpenChange={onOpenChange} request={request} account={account} suggestedLabel="Google 2" onSignedIn={onSignedIn} />);
  await act(async () => {});
  const dialog = screen.getByRole("dialog");
  return { view, dialog, onOpenChange, onSignedIn };
}

const code = (dialog: HTMLElement) => within(dialog).getByLabelText("Code") as HTMLInputElement;
const button = (dialog: HTMLElement, name: string) => within(dialog).getByRole("button", { name }) as HTMLButtonElement;

describe("GoogleSignInDialog", () => {
  it("waits for the link with the open button busy and Sign in held", async () => {
    const request = vi.fn(() => new Promise(() => {})) as unknown as <T>(method: string, params: unknown) => Promise<T>;
    const { dialog } = await setup(request);
    expect(within(dialog).getByText("Add Google account")).toBeTruthy();
    expect(button(dialog, "Getting a link…").disabled).toBe(true);
    expect(within(dialog).queryByRole("button", { name: "Copy link" })).toBeNull();
    expect(button(dialog, "Sign in").disabled).toBe(true);
  });

  it("is the one dialog shape", async () => {
    const { dialog } = await setup(agy().request);
    expectModalShape(dialog);
  });

  it("starts a new account with no slot, shows the link, and sends the code with its name", async () => {
    const { request, calls } = agy();
    const { dialog, onOpenChange, onSignedIn } = await setup(request);
    expect(calls[0]).toEqual(["antigravity.signIn.start", {}]);
    expect(button(dialog, "Open sign-in page").disabled).toBe(false);
    expect(button(dialog, "Copy link")).toBeTruthy();
    expect((within(dialog).getByLabelText("Name") as HTMLInputElement).value).toBe("Google 2");
    fireEvent.change(code(dialog), { target: { value: "4/0Abc" } });
    await act(async () => fireEvent.click(button(dialog, "Sign in")));
    expect(calls[1]).toEqual(["antigravity.signIn.code", { loginId: "login-1", code: "4/0Abc", label: "Google 2" }]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onSignedIn).toHaveBeenCalledWith(ACCOUNT);
  });

  it("signs an account in again by its slot, with no Name field and no label sent", async () => {
    const { request, calls } = agy();
    const { dialog } = await setup(request, { slot: "g1", label: "Work" });
    expect(within(dialog).getByText("Sign in to Work")).toBeTruthy();
    expect(within(dialog).queryByLabelText("Name")).toBeNull();
    expect(calls[0]).toEqual(["antigravity.signIn.start", { slot: "g1" }]);
    fireEvent.change(code(dialog), { target: { value: "4/0Abc" } });
    await act(async () => fireEvent.keyDown(code(dialog), { key: "Enter" }));
    expect(calls[1]).toEqual(["antigravity.signIn.code", { loginId: "login-1", code: "4/0Abc" }]);
  });

  it("puts a name agy's store refused under Name and keeps the login", async () => {
    const { request, calls } = agy([{ ok: false, error: "That name is taken.", field: "label", ended: false }]);
    const { dialog } = await setup(request);
    fireEvent.change(code(dialog), { target: { value: "4/0Abc" } });
    await act(async () => fireEvent.click(button(dialog, "Sign in")));
    expect(within(dialog).getByText("That name is taken.")).toBeTruthy();
    expect(button(dialog, "Sign in")).toBeTruthy();
    expect(calls.filter(([m]) => m === "antigravity.signIn.cancel")).toEqual([]);
  });

  it("offers a new link once agy refused the code, and that starts a new login", async () => {
    const { request, calls } = agy([{ ok: false, error: "Google refused that code.", field: "code", ended: true }]);
    const { dialog } = await setup(request);
    fireEvent.change(code(dialog), { target: { value: "wrong" } });
    await act(async () => fireEvent.click(button(dialog, "Sign in")));
    expect(within(dialog).getByText("Google refused that code.")).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Copy link" })).toBeNull();
    await act(async () => fireEvent.click(button(dialog, "Get a new link")));
    expect(calls.filter(([m]) => m === "antigravity.signIn.start")).toHaveLength(2);
    expect(code(dialog).value).toBe("");
    expect(button(dialog, "Copy link")).toBeTruthy();
  });

  it("says a start that failed and tries again on the confirm", async () => {
    let fail = true;
    const request = vi.fn(async (method: string) => {
      if (method !== "antigravity.signIn.start") return null;
      if (fail) throw new Error("Antigravity is not installed on this computer.");
      return { loginId: "login-2", url: LINK };
    }) as unknown as <T>(method: string, params: unknown) => Promise<T>;
    const { dialog } = await setup(request);
    expect(within(dialog).getByText("Antigravity is not installed on this computer.")).toBeTruthy();
    fail = false;
    await act(async () => fireEvent.click(button(dialog, "Try again")));
    expect(button(dialog, "Copy link")).toBeTruthy();
  });

  it("closes at once when agy was signed in already", async () => {
    const request = vi.fn(async () => ({ loginId: "login-1", url: null, account: ACCOUNT })) as unknown as <T>(method: string, params: unknown) => Promise<T>;
    const { onOpenChange, onSignedIn } = await setup(request);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onSignedIn).toHaveBeenCalledWith(ACCOUNT);
  });

  it("cancels the open login when it closes, and when it goes away", async () => {
    const closed = agy();
    const first = await setup(closed.request);
    first.view.rerender(<GoogleSignInDialog open={false} onOpenChange={vi.fn()} request={closed.request} onSignedIn={vi.fn()} />);
    await act(async () => {});
    expect(closed.calls.at(-1)).toEqual(["antigravity.signIn.cancel", { loginId: "login-1" }]);
    cleanup();

    const gone = agy();
    const second = await setup(gone.request);
    second.view.unmount();
    expect(gone.calls.at(-1)).toEqual(["antigravity.signIn.cancel", { loginId: "login-1" }]);
  });

  it("cancels nothing once the code signed in", async () => {
    const { request, calls } = agy();
    const { dialog, view } = await setup(request);
    fireEvent.change(code(dialog), { target: { value: "4/0Abc" } });
    await act(async () => fireEvent.click(button(dialog, "Sign in")));
    view.unmount();
    expect(calls.some(([m]) => m === "antigravity.signIn.cancel")).toBe(false);
  });
});
