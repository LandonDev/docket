// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nextGoogleLabel, type GoogleHost } from "@aliax/lib/googleAccounts";
import { GoogleSection } from "./GoogleSection";

afterEach(cleanup);

const box: GoogleHost = {
  environmentId: "env_box",
  name: "The box",
  may: true,
  accounts: [
    { name: "g1@env_box", slot: "g1", label: "Google", email: "me@example.com", signedIn: true },
    { name: "g2@env_box", slot: "g2", label: "Work", signedIn: false },
  ],
};

describe("GoogleSection", () => {
  it("draws nothing where agy is installed on no computer", () => {
    const { container } = render(<GoogleSection hosts={[]} onSignIn={vi.fn()} onSignOut={vi.fn()} onEdit={vi.fn()} />);
    expect(container.innerHTML).toBe("");
  });

  it("lists each account, offers Sign in only on a signed-out one, and adds on the one computer", () => {
    const onSignIn = vi.fn();
    render(<GoogleSection hosts={[box]} onSignIn={onSignIn} onSignOut={vi.fn()} onEdit={vi.fn()} />);
    expect(screen.getByText("Antigravity")).toBeTruthy();
    expect(screen.getByText("me@example.com")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Sign in" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(onSignIn).toHaveBeenCalledWith("env_box", box.accounts[1]);
    fireEvent.click(screen.getByRole("button", { name: "Add account" }));
    expect(onSignIn).toHaveBeenLastCalledWith("env_box");
  });

  it("says the computer on each row when there are several", () => {
    render(<GoogleSection hosts={[box, { environmentId: "local", name: "MacBook", may: true, accounts: [{ name: "g1@env_mac", slot: "g1", label: "Personal", signedIn: true }] }]} onSignIn={vi.fn()} onSignOut={vi.fn()} onEdit={vi.fn()} />);
    expect(screen.getByText("me@example.com on The box")).toBeTruthy();
    expect(screen.getByText("On MacBook")).toBeTruthy();
  });

  it("shows a key that may not sign in no controls at all", () => {
    render(<GoogleSection hosts={[{ ...box, may: false }]} onSignIn={vi.fn()} onSignOut={vi.fn()} onEdit={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Add account" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    expect(screen.queryByRole("button", { name: /More actions/ })).toBeNull();
  });

  it("draws a row's usage from its computer's report, 5h first, waits for one not come, and gives a signed-out row no meters", () => {
    const host: GoogleHost = {
      ...box,
      accounts: [box.accounts[0], { name: "g3@env_box", slot: "g3", label: "Google 2", signedIn: true }, box.accounts[1]],
      reports: [
        { profileName: "g1@env_box", windows: [{ label: "Weekly", usedPercent: 54 }, { label: "5h", usedPercent: 38 }] },
        { profileName: "g2@env_box", windows: [{ label: "5h", usedPercent: 10 }] },
      ],
    };
    render(<GoogleSection hosts={[host]} onSignIn={vi.fn()} onSignOut={vi.fn()} onEdit={vi.fn()} />);
    const row = (label: string) => screen.getByText(label).closest<HTMLElement>('[data-slot="page-row"]')!;
    expect(within(row("Google")).getByRole("button", { name: "Usage details for Google" }).textContent).toMatch(/5h.*62% left.*Week.*46% left/);
    expect(row("Google 2").querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(row("Work").querySelector('[data-slot="usage-cells"], [aria-busy]')).toBeNull();
  });

  it("paints each row in its own colour, the palette's first where it has none, and Edit… asks for that account on its computer", async () => {
    const onEdit = vi.fn();
    const host: GoogleHost = { ...box, accounts: [{ ...box.accounts[0], color: "#a78bfa" }, box.accounts[1]] };
    render(<GoogleSection hosts={[host]} onSignIn={vi.fn()} onSignOut={vi.fn()} onEdit={onEdit} />);
    const dot = (label: string) => screen.getByText(label).closest<HTMLElement>('[data-slot="page-row"]')!.querySelector<HTMLElement>("span[aria-hidden].rounded-full")!;
    expect(dot("Google").style.backgroundColor).toBe("rgb(167, 139, 250)");
    expect(dot("Work").style.backgroundColor).toBe("rgb(52, 211, 153)");
    fireEvent.click(screen.getByRole("button", { name: "More actions for Google" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Edit…" }));
    expect(onEdit).toHaveBeenCalledWith("env_box", host.accounts[0]);
  });

  it("names an empty computer's list plainly", () => {
    render(<GoogleSection hosts={[{ ...box, accounts: [] }]} onSignIn={vi.fn()} onSignOut={vi.fn()} onEdit={vi.fn()} />);
    expect(within(document.body).getByText("No accounts saved")).toBeTruthy();
  });
});

describe("nextGoogleLabel", () => {
  it("takes Google, then the first free number, whatever the case", () => {
    expect(nextGoogleLabel([])).toBe("Google");
    expect(nextGoogleLabel(["google "])).toBe("Google 2");
    expect(nextGoogleLabel(["Google", "Google 2", "GOOGLE 3"])).toBe("Google 4");
  });
});
