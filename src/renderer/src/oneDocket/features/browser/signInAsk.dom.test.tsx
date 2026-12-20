// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BrowserPage } from "@server/shared/browserPane";
import type { KeyAsk } from "@server/shared/keys";
import { TooltipProvider } from "../../../components/ui/tooltip";
import type { Session } from "../../../lib/session";
import { BrowserSeat } from "./BrowserSeat";
import { SignInAsk } from "./SignInAsk";
import { browserStore } from "./store";

const ASK: KeyAsk = { id: "k1", threadId: "t1", threadTitle: "Check coupons", pageId: "p1", itemId: "i1", itemTitle: "Fernhill Admin", username: "admin@fernhill.example", site: "https://admin.fernhill.example", raisedAt: 0 };
const page = (more: Partial<BrowserPage> = {}): BrowserPage => ({ id: "p1", threadId: "t1", url: "https://admin.fernhill.example/login", title: "Sign in", port: null, state: "live", driver: "agent", ...more });

afterEach(() => {
  cleanup();
  browserStore.setAsks([]);
});

describe("the sign-in card", () => {
  it("names the site whole and the item with its username, and sends the press he made", async () => {
    const onAnswer = vi.fn(async () => null);
    render(<SignInAsk ask={{ ...ASK, site: "https://admin.eu-west-staging.operations.fernhill.example" }} onAnswer={onAnswer} />);
    const site = screen.getByText("Sign in to admin.eu-west-staging.operations.fernhill.example");
    // the site is never cut: its end tells a true site from a look-alike
    expect(site.className).not.toMatch(/truncate/);
    expect(screen.getByText("Fernhill Admin")).toBeTruthy();
    expect(screen.getByText("· admin@fernhill.example")).toBeTruthy();
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "For an hour" })));
    expect(onAnswer).toHaveBeenCalledWith("hour");
    // one press only: the rest wait for main's push to take the card away
    for (const name of ["Allow once", "For an hour", "Not now"]) expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("puts the presses back when main refused the answer", async () => {
    const onAnswer = vi.fn(async () => "forbidden: the window was not in front");
    render(<SignInAsk ask={ASK} onAnswer={onAnswer} />);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Allow once" })));
    expect(onAnswer).toHaveBeenCalledWith("once");
    expect((screen.getByRole("button", { name: "Allow once" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("puts the presses back with no words when he cancels Touch ID", async () => {
    const onAnswer = vi.fn(async () => "cancelled");
    render(<SignInAsk ask={ASK} onAnswer={onAnswer} />);
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "For an hour" })));
    expect((screen.getByRole("button", { name: "For an hour" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("says Signing in with the spinner once allowed, then how it went, with no presses", () => {
    const view = render(<SignInAsk ask={{ ...ASK, state: "signing" }} onAnswer={vi.fn()} />);
    expect(screen.getByText("Signing in to admin.fernhill.example…")).toBeTruthy();
    expect(view.container.querySelector('[data-slot="spinner"]')).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    view.rerender(<SignInAsk ask={{ ...ASK, state: "failed", outcome: "Couldn't sign in. The site didn't take it." }} onAnswer={vi.fn()} />);
    expect(screen.getByText("Couldn't sign in. The site didn't take it.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("cuts the item's title before the username", () => {
    render(<SignInAsk ask={{ ...ASK, itemTitle: "Fernhill Admin (staging, the shared operations login)" }} onAnswer={vi.fn()} />);
    expect(screen.getByText("Fernhill Admin (staging, the shared operations login)").className).toMatch(/truncate/);
    expect(screen.getByText("· admin@fernhill.example").className).toMatch(/shrink-0/);
  });

  it("stands under the bar of the page it is for, and on no other page", async () => {
    const answerSignIn = vi.fn(async () => null);
    window.tcBrowser = { state: async () => ({ refusal: null, pages: [page()], servers: [] }), show: async () => {}, hide: async () => {}, freeze: async () => null, answerSignIn } as never;
    browserStore.setPages("t1", [page(), page({ id: "p2", title: "Other" })]);
    browserStore.seat("t1", { open: true, float: false, page: "p1" });
    browserStore.setAsks([ASK]);
    const view = render(
      <TooltipProvider>
        <BrowserSeat session={{ id: "t1" } as Session} narrow={false}>
          <div />
        </BrowserSeat>
      </TooltipProvider>,
    );
    const band = view.container.querySelector('[data-slot="browser-sign-in"]');
    expect(band).toBeTruthy();
    // under the bar, above the page
    expect(band?.previousElementSibling?.getAttribute("data-slot")).toBe("browser-bar");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Not now" })));
    expect(answerSignIn).toHaveBeenCalledWith("k1", "notNow");
    act(() => browserStore.seat("t1", { page: "p2" }));
    expect(view.container.querySelector('[data-slot="browser-sign-in"]')).toBeNull();
  });
});
