// @vitest-environment jsdom
import { act, fireEvent } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ProviderAccounts } from "@server/shared/accounts";
import { mountProbe } from "../test/renderProbe";

const rerouteSession = vi.fn<(id: string, account?: string) => Promise<{ account: string | null; moved: boolean }>>();
vi.mock("../lib/tcserver/commands", () => ({ rerouteSession: (id: string, account?: string) => rerouteSession(id, account) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

let thread: { provider: string; model: string; account: string | null; projectId?: string } | null = null;
vi.mock("../lib/tcserver/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/tcserver/store")>()),
  useSessionMeta: () => thread,
}));
let projects: unknown[] = [];
vi.mock("../lib/tcserver/workspaces", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/tcserver/workspaces")>()),
  useProjects: () => projects,
  useWorkspaces: () => [],
}));
let google: { name: string; email: string }[] = [];
vi.mock("../stores/accounts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../stores/accounts")>();
  return {
    ...real,
    useAccounts: (environmentId: string) => {
      const state = real.useAccounts(environmentId);
      const antigravity = { pinned: null, owner: "temp-code", reports: [], profiles: google } as unknown as ProviderAccounts;
      return { ...state, snapshot: { ...state.snapshot, providers: { ...state.snapshot.providers, antigravity } } };
    },
  };
});

import { accountsChunk, menuChunk } from "../surfaces/chunks";
import { GOOGLE_PICK_COST, GoogleAccountControl } from "./GoogleAccountControl";
import { warmMenus } from "./menuRows";

beforeAll(async () => {
  await menuChunk.load();
  warmMenus();
  await accountsChunk.load();
});

let probe: ReturnType<typeof mountProbe> | null = null;
afterEach(() => {
  probe?.unmount();
  probe = null;
  thread = null;
  projects = [];
  google = [];
  vi.clearAllMocks();
});

const TWO = [
  { name: "work@env_box", email: "work@school.edu" },
  { name: "home@env_box", email: "me@gmail.com" },
];
const control = () => probe!.container.querySelector<HTMLButtonElement>("button[aria-label^='Google account']");

async function open() {
  await act(async () => {
    fireEvent.click(control()!);
    await vi.waitFor(() => expect(document.querySelector("[role=option]")).not.toBeNull());
  });
  return [...document.querySelectorAll<HTMLElement>("[role=option]")];
}

describe("GoogleAccountControl", () => {
  it("is drawn only for an Antigravity thread whose computer holds a second Google account", () => {
    google = TWO;
    thread = { provider: "claude", model: "claude-opus-5-5", account: "a@x.com" };
    probe = mountProbe(<GoogleAccountControl sessionId="s1" />);
    expect(probe.container.innerHTML).toBe("");
    probe.unmount();
    google = TWO.slice(0, 1);
    thread = { provider: "antigravity", model: "gemini-3-pro", account: "work@env_box" };
    probe = mountProbe(<GoogleAccountControl sessionId="s1" />);
    expect(probe.container.innerHTML).toBe("");
  });

  it("names the thread's account, and his pick moves it from its next start", async () => {
    google = TWO;
    thread = { provider: "antigravity", model: "gemini-3-pro", account: "work@env_box" };
    rerouteSession.mockResolvedValue({ account: "home@env_box", moved: true });
    probe = mountProbe(<GoogleAccountControl sessionId="s1" />);
    expect(control()!.textContent).toBe("work");
    const home = (await open()).find((o) => o.textContent?.includes("me@gmail.com"))!;
    // Where he picks, one line says the cost: another account's profile has no record of the thread's session.
    expect(document.querySelector("[data-account-picker]")!.textContent).toContain(GOOGLE_PICK_COST);
    await act(async () => {
      fireEvent.click(home);
    });
    expect(rerouteSession).toHaveBeenCalledWith("s1", "home@env_box");
    expect(toast.success).toHaveBeenCalledWith("Moves to me at its next start");
  });

  it("under a project's pin only reads: no row picks", async () => {
    google = TWO;
    projects = [{ id: "p1", name: "Thesis", accountPins: { antigravity: "work@env_box" } }];
    thread = { provider: "antigravity", model: "gemini-3-pro", account: "work@env_box", projectId: "p1" };
    probe = mountProbe(<GoogleAccountControl sessionId="s1" />);
    const rows = await open();
    for (const row of rows) expect(row.getAttribute("aria-disabled")).toBe("true");
    expect(document.querySelector("[data-account-picker]")!.textContent).not.toContain(GOOGLE_PICK_COST);
    fireEvent.click(rows[1]);
    expect(rerouteSession).not.toHaveBeenCalled();
  });
});
