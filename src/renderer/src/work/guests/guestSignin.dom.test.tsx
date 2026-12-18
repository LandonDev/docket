// @vitest-environment jsdom
/**
 * Settings → Files, Guest sign-in: the row that says which ways are on, drawn only where a computer can offer one,
 * and its dialog: the redirect address to copy, a client ID and a secret a way, the secret never read back.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GuestSigninSettings } from "@shared/work/guestSignin";

if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => [];
window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;

const REDIRECT = "https://share.landonhale.com/g/auth/callback";
const OFF: GuestSigninSettings = { redirect: REDIRECT, google: { clientId: "", secretSet: false }, microsoft: { clientId: "", secretSet: false } };
const GOOGLE_ID = "482193004417-docket.apps.googleusercontent.com";
const host = vi.hoisted(() => ({
  calls: [] as { env: string; method: string; params: Record<string, unknown> }[],
  /** what each computer answers `signin.get`: its settings, or an error's words */
  get: {} as Record<string, unknown>,
  refuse: null as string | null,
  /** the ways whose `signin.set` is refused (all, when `refuse` is set and this is empty) */
  refuseWays: [] as string[],
  gate: null as Promise<void> | null,
  pushes: [] as ((push: { push: string }) => void)[],
}));
vi.mock("../../lib/connection", async (original) => {
  const linkOf = (env: string) => ({
    environmentId: env,
    connected: true,
    onPush: (heard: (push: { push: string }) => void) => (host.pushes.push(heard), () => undefined),
    request: async (method: string, params: Record<string, unknown> = {}) => {
      host.calls.push({ env, method, params });
      if (method === "work.guests.signin.get") {
        const got = host.get[env];
        if (typeof got === "string" || got === undefined) throw new Error(got ?? "The host did not answer");
        return got;
      }
      if (method === "work.guests.signin.set") {
        if (host.gate) await host.gate;
        if (host.refuse && (!host.refuseWays.length || host.refuseWays.includes(String(params.way)))) throw new Error(host.refuse);
        // As the computer keeps it from then on.
        const was = host.get[env] as GuestSigninSettings;
        const way = params.way as "google" | "microsoft";
        host.get[env] = { ...was, [way]: { clientId: params.clientId, secretSet: params.clientId ? !!params.secret || was[way].secretSet : false } };
        return host.get[env];
      }
      throw new Error(`unexpected ${method}`);
    },
  });
  return { ...(await original<typeof import("../../lib/connection")>()), registry: { linkOf, onLink: () => () => undefined, environment: (id: string) => ({ id, name: id === "box" ? "The box" : id }) } };
});
const confirm = vi.hoisted(() => ({ answer: true, asked: [] as { title: string; body?: string; action: string; danger?: boolean }[] }));
vi.mock("../../chrome/ConfirmDialog", async (original) => ({
  ...(await original<object>()),
  confirmAction: async (request: { title: string; body?: string; action: string; danger?: boolean }) => (confirm.asked.push(request), confirm.answer),
}));
const copied = vi.hoisted(() => ({ text: [] as string[] }));
vi.mock("../../lib/clipboard", async (original) => ({ ...(await original<object>()), copyText: async (text: string) => void copied.text.push(text) }));

const { GuestSigninRow, signinWords } = await import("./GuestSignin");

beforeEach(() => {
  host.calls.length = 0;
  host.get = { box: OFF };
  host.refuse = null;
  host.refuseWays = [];
  host.gate = null;
  confirm.answer = true;
  confirm.asked.length = 0;
  host.pushes.length = 0;
  copied.text.length = 0;
});
afterEach(cleanup);

const row = () => document.querySelector<HTMLElement>('[data-setting="files.signin"]');
const sets = () => host.calls.filter((c) => c.method === "work.guests.signin.set");
const group = (way: string) => within(document.querySelector<HTMLElement>(`[data-signin-way="${way}"]`)!);
const type = (way: string, label: string, value: string) => fireEvent.change(group(way).getByLabelText(label), { target: { value } });
const save = () => act(async () => void fireEvent.click(screen.getByRole("button", { name: "Save" })));
async function opened(settings: GuestSigninSettings = OFF) {
  host.get = { box: settings };
  render(<GuestSigninRow hosts={["mac", "box"]} open />);
  await screen.findByRole("dialog");
}

describe("the Guest sign-in row", () => {
  it("is drawn only where a computer can offer guests a sign-in, and says which ways are on", async () => {
    // The Mac refuses (it serves no guest pages); the box names its redirect address.
    host.get = { mac: { ...OFF, redirect: null }, box: OFF };
    render(<GuestSigninRow hosts={["mac", "box"]} />);
    await waitFor(() => expect(row()).toBeTruthy());
    expect(row()!.textContent).toBe("Guest sign-inOff");
    expect(host.calls.map((c) => `${c.env} ${c.method}`)).toEqual(["mac work.guests.signin.get", "box work.guests.signin.get"]);
    expect(signinWords({ ...OFF, google: { clientId: GOOGLE_ID, secretSet: true } })).toBe("Google");
    expect(signinWords({ ...OFF, google: { clientId: GOOGLE_ID, secretSet: true }, microsoft: { clientId: "m", secretSet: true } })).toBe("Google and Microsoft");
    // An ID with no secret kept is not a way that is on.
    expect(signinWords({ ...OFF, microsoft: { clientId: "m", secretSet: false } })).toBe("Off");
    // Set from another window: the host's push reads it again.
    host.get = { mac: { ...OFF, redirect: null }, box: { ...OFF, google: { clientId: GOOGLE_ID, secretSet: true } } };
    await act(async () => host.pushes.forEach((heard) => heard({ push: "work.guests" })));
    await waitFor(() => expect(row()!.textContent).toBe("Guest sign-inGoogle"));
  });

  it("is not drawn where no computer names a redirect address, a key may not manage it, or nobody answers", async () => {
    for (const get of [{ box: { ...OFF, redirect: null } }, { box: "Only the owner sets how guests sign in." }, {}]) {
      host.get = get;
      host.calls.length = 0;
      render(<GuestSigninRow hosts={["box"]} />);
      await waitFor(() => expect(host.calls.length).toBe(1));
      await act(async () => {});
      expect(row(), JSON.stringify(get)).toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();
      cleanup();
    }
  });
});

describe("the Guest sign-in dialog's computer", () => {
  it("is the one the row showed when it opened: a later read that names another closes it, and what he typed goes nowhere", async () => {
    // Two computers; the Mac serves no guest pages yet, so the box is the one.
    host.get = { mac: { ...OFF, redirect: null }, box: OFF };
    render(<GuestSigninRow hosts={["mac", "box"]} />);
    await waitFor(() => expect(row()).toBeTruthy());
    await act(async () => void fireEvent.click(within(row()!).getByRole("button", { name: "Guest sign-in" })));
    await screen.findByRole("dialog");
    type("google", "Client ID", GOOGLE_ID);
    type("google", "Client secret", "GOCSPX-0123456789abcdef");
    // While he types, the Mac starts to name a redirect of its own: the row's computer is the Mac now.
    host.get = { mac: { ...OFF, redirect: "https://mac.example/g/auth/callback" }, box: OFF };
    await act(async () => host.pushes.forEach((heard) => heard({ push: "work.guests" })));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sets()).toEqual([]);
    // Opened again it is the Mac's, empty: nothing typed for the box rides over.
    await act(async () => void fireEvent.click(within(row()!).getByRole("button", { name: "Guest sign-in" })));
    await screen.findByRole("dialog");
    expect(screen.getByText("https://mac.example/g/auth/callback")).toBeTruthy();
    expect((group("google").getByLabelText("Client ID") as HTMLInputElement).value).toBe("");
    expect((group("google").getByLabelText("Client secret") as HTMLInputElement).value).toBe("");
    type("google", "Client ID", GOOGLE_ID);
    type("google", "Client secret", "GOCSPX-0123456789abcdef");
    await save();
    expect(sets().map((c) => c.env)).toEqual(["mac"]);
  });

  it("closes when the same computer's redirect address changes, and stays open through a read that changes neither", async () => {
    await opened();
    type("google", "Client ID", GOOGLE_ID);
    // Another window turned Microsoft on: the same computer, the same address. The dialog and what he typed stay.
    host.get = { box: { ...OFF, microsoft: { clientId: "11111111-2222-4333-8444-555555555555", secretSet: true } } };
    await act(async () => host.pushes.forEach((heard) => heard({ push: "work.guests" })));
    await waitFor(() => expect(row()!.textContent).toBe("Guest sign-inMicrosoft"));
    expect((group("google").getByLabelText("Client ID") as HTMLInputElement).value).toBe(GOOGLE_ID);
    // Its guest origin moved: the address he was about to register is no longer the one.
    host.get = { box: { ...OFF, redirect: "https://share2.example/g/auth/callback" } };
    await act(async () => host.pushes.forEach((heard) => heard({ push: "work.guests" })));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sets()).toEqual([]);
  });
});

describe("the Guest sign-in dialog", () => {
  it("shows the redirect address to copy, and a client ID and a secret for Google and for Microsoft", async () => {
    await opened();
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("heading", { name: "Guest sign-in" })).toBeTruthy();
    expect(dialog.getByText(REDIRECT)).toBeTruthy();
    await act(async () => void fireEvent.click(dialog.getByRole("button", { name: "Copy" })));
    expect(copied.text).toEqual([REDIRECT]);
    expect(dialog.getByRole("button", { name: "Copied" })).toBeTruthy();
    expect([...document.querySelectorAll("[data-signin-way]")].map((g) => g.querySelector("h3")!.textContent)).toEqual(["Google", "Microsoft"]);
    for (const way of ["google", "microsoft"]) {
      expect(group(way).getByLabelText("Client ID")).toBeTruthy();
      expect((group(way).getByLabelText("Client secret") as HTMLInputElement).type).toBe("password");
    }
    // Nothing typed, nothing to save.
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("never shows a kept secret: its field is empty and says Saved", async () => {
    await opened({ ...OFF, google: { clientId: GOOGLE_ID, secretSet: true } });
    const secret = group("google").getByLabelText("Client secret") as HTMLInputElement;
    expect(secret.value).toBe("");
    expect(secret.placeholder).toBe("Saved");
    expect((group("google").getByLabelText("Client ID") as HTMLInputElement).value).toBe(GOOGLE_ID);
    expect((group("microsoft").getByLabelText("Client secret") as HTMLInputElement).placeholder).toBe("");
  });

  it("saves only the way that changed, on the computer that serves guests: the ID trimmed, the secret only when typed", async () => {
    await opened({ ...OFF, google: { clientId: GOOGLE_ID, secretSet: true } });
    type("microsoft", "Client ID", " 11111111-2222-4333-8444-555555555555 ");
    type("microsoft", "Client secret", " ms~secret.0123456789 ");
    await save();
    expect(sets()).toEqual([{ env: "box", method: "work.guests.signin.set", params: { way: "microsoft", clientId: "11111111-2222-4333-8444-555555555555", secret: "ms~secret.0123456789" } }]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // The row read the computer again.
    expect(host.calls.filter((c) => c.method === "work.guests.signin.get").length).toBeGreaterThan(1);
  });

  it("a new ID needs its own secret, whatever is kept for the old one; an emptied ID turns the way off", async () => {
    await opened({ ...OFF, google: { clientId: GOOGLE_ID, secretSet: true } });
    type("google", "Client ID", `new-${GOOGLE_ID}`);
    await save();
    // The secret kept is the old client's: the new one's is asked for, under its field, and nothing is sent.
    expect(group("google").getByText("Paste the client secret too.")).toBeTruthy();
    expect(sets()).toEqual([]);
    type("google", "Client secret", "GOCSPX-new-0123456789abcdef");
    await save();
    expect(sets().at(-1)!.params).toEqual({ way: "google", clientId: `new-${GOOGLE_ID}`, secret: "GOCSPX-new-0123456789abcdef" });
    cleanup();
    await opened({ ...OFF, google: { clientId: GOOGLE_ID, secretSet: true } });
    type("google", "Client ID", "");
    // Asked first: the secret goes with it. Cancel sends nothing and keeps the dialog as it was.
    confirm.answer = false;
    const before = sets().length;
    await save();
    expect(confirm.asked).toEqual([{ title: "Turn off Google sign-in?", body: "Guests can no longer sign in with Google. Its client secret is deleted.", action: "Turn off", danger: true }]);
    expect(sets().length).toBe(before);
    expect(screen.getByRole("dialog")).toBeTruthy();
    confirm.answer = true;
    await save();
    expect(sets().at(-1)!.params).toEqual({ way: "google", clientId: "" });
    // A way that was never on is emptied with no question: there is nothing to lose.
    cleanup();
    confirm.asked.length = 0;
    await opened({ ...OFF, microsoft: { clientId: "11111111-2222-4333-8444-555555555555", secretSet: false } });
    type("microsoft", "Client ID", "");
    await save();
    expect(confirm.asked).toEqual([]);
    expect(sets().at(-1)!.params).toEqual({ way: "microsoft", clientId: "" });
  });

  it("a way that saved before another was refused is saved: its secret leaves the dialog, and a retry sends only the one refused", async () => {
    host.refuse = "The vault is locked on the box. Nothing changed.";
    host.refuseWays = ["microsoft"];
    await opened();
    type("google", "Client ID", GOOGLE_ID);
    type("google", "Client secret", "GOCSPX-0123456789abcdef");
    type("microsoft", "Client ID", "11111111-2222-4333-8444-555555555555");
    type("microsoft", "Client secret", "ms~secret.0123456789");
    await save();
    await waitFor(() => expect(screen.getByText(/The vault is locked on the box/)).toBeTruthy());
    expect(sets().map((c) => c.params.way)).toEqual(["google", "microsoft"]);
    // Google stood: its secret is in no field any more, and the field says it is kept.
    const google = group("google").getByLabelText("Client secret") as HTMLInputElement;
    expect(google.value).toBe("");
    expect(google.placeholder).toBe("Saved");
    expect((group("google").getByLabelText("Client ID") as HTMLInputElement).value).toBe(GOOGLE_ID);
    expect(document.body.innerHTML).not.toContain("GOCSPX-0123456789abcdef");
    // Microsoft did not: what he typed for it stays, to send again.
    expect((group("microsoft").getByLabelText("Client secret") as HTMLInputElement).value).toBe("ms~secret.0123456789");
    expect((group("microsoft").getByLabelText("Client secret") as HTMLInputElement).placeholder).toBe("");
    expect(screen.getByRole("dialog")).toBeTruthy();
    // The retry is Microsoft's alone.
    host.refuse = null;
    await save();
    expect(sets().map((c) => c.params.way)).toEqual(["google", "microsoft", "microsoft"]);
    expect(sets().at(-1)!.params).toEqual({ way: "microsoft", clientId: "11111111-2222-4333-8444-555555555555", secret: "ms~secret.0123456789" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("says what is wrong under its own field and asks the computer nothing", async () => {
    await opened();
    type("google", "Client ID", "has spaces");
    type("microsoft", "Client ID", "11111111-2222-4333-8444-555555555555");
    await save();
    expect(group("google").getByText("That is not a client ID.")).toBeTruthy();
    expect(group("microsoft").getByText("Paste the client secret too.")).toBeTruthy();
    expect(group("google").getByLabelText("Client ID").getAttribute("aria-invalid")).toBe("true");
    type("google", "Client ID", GOOGLE_ID);
    type("google", "Client secret", "two words");
    type("microsoft", "Client secret", "ms~secret.0123456789");
    await save();
    expect(group("google").getByText("That is not a client secret.")).toBeTruthy();
    expect(sets()).toEqual([]);
    // Typing in a field takes its line away.
    type("google", "Client secret", "GOCSPX-0123456789abcdef");
    expect(group("google").queryByText("That is not a client secret.")).toBeNull();
  });

  it("holds while the computer is asked, and keeps a refusal in the dialog with what he typed", async () => {
    let release = (): void => undefined;
    host.gate = new Promise<void>((resolve) => (release = resolve));
    host.refuse = "Guest pages have no address of their own on this computer. Nothing changed.";
    await opened();
    type("google", "Client ID", GOOGLE_ID);
    type("google", "Client secret", "GOCSPX-0123456789abcdef");
    await save();
    expect((group("google").getByLabelText("Client secret") as HTMLInputElement).readOnly).toBe(true);
    await act(async () => release());
    await waitFor(() => expect(screen.getByText(/Guest pages have no address of their own on this computer/)).toBeTruthy());
    expect((group("google").getByLabelText("Client ID") as HTMLInputElement).value).toBe(GOOGLE_ID);
    expect((group("google").getByLabelText("Client secret") as HTMLInputElement).readOnly).toBe(false);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});
