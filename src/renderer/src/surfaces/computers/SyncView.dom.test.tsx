// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { allowedFor, policyRow, type PolicyComputer } from "@shared/syncPolicy";
import type { SyncAnswer, SyncStatus } from "@shared/syncStatus";
import { registry, type Environment, type EnvironmentStatus, type Link } from "../../lib/connection";
import { warmMenus } from "../../chrome/menuRows";
import { shell } from "../../stores/shell";
import { menuChunk } from "../chunks";

/**
 * The Computers place's Sync view (SyncView.tsx; docs/DESIGN.md "Computers", "Sync"): a row a computer, a column a
 * kind, a glyph a cell with its words; a cell's menu with Sync now, the choice its kind of computer may have, Take and
 * the conflict copies; a row's Sync now and the header's Sync all; and a computer's Sync row on its page.
 */

const confirms: string[] = [];
vi.mock("../../chrome/ConfirmDialog", async (original) => ({
  ...(await original<typeof import("../../chrome/ConfirmDialog")>()),
  confirmAction: async (request: { title: string }) => {
    confirms.push(request.title);
    return true;
  },
}));

const { SyncView, SyncSection } = await import("./SyncView");

beforeAll(async () => {
  await menuChunk.load();
  warmMenus();
});

const rec = (host: string, kind: string, over: Partial<SyncStatus> = {}): SyncStatus => ({ kind, host, state: "in-step", at: Date.now() - 120_000, tried: null, pending: null, detail: null, ...over });
const all = (host: string, over: Record<string, Partial<SyncStatus>> = {}) =>
  ["accounts", "skills", "addons", "rules", "harness", "memory", "projects", "checkouts"].map((k) => rec(host, k, over[k]));
const policy = (environmentId: string, kind: PolicyComputer["kind"], stored = {}): PolicyComputer => ({ environmentId, kind, row: policyRow(kind, stored), allowed: allowedFor(kind) });

let answers: Record<string, unknown>;
const requests: { on: string; method: string; params: unknown }[] = [];
const links = new Map<string, Link>();
const linkFor = (on: string): Link => links.get(on) ?? links.set(on, makeLink(on)).get(on)!;
const makeLink = (on: string): Link =>
  ({
    environmentId: on,
    connected: true,
    onOpen: () => () => {},
    onPush: () => () => {},
    onClose: () => () => {},
    request: (method: string, params: unknown) => {
      requests.push({ on, method, params });
      const value = answers[`${on}:${method}`] ?? answers[method];
      return value === undefined ? Promise.reject(new Error(`no ${method}`)) : Promise.resolve(typeof value === "function" ? value(params) : value);
    },
  }) as unknown as Link;

const env = (id: string, name: string): Environment => ({ id, name, routes: [], credentialRef: null });
const ENVIRONMENTS = [env("local", "MacBook Pro"), env("env_box", "the box"), env("env_mini", "Mac mini"), env("env_pc", "PURDUE-LT")];
const hello = (environmentId: string): EnvironmentStatus => ({
  transport: "open",
  fresh: true,
  lastHello: {
    environmentId,
    contract: 1,
    caps: [],
    build: { platform: "darwin" },
    kinds: { mbp: { kind: "giver" }, env_mini: { kind: "own" }, env_pc: { kind: "managed", managed: { by: "Purdue", sector: "purdue" } } },
  } as never,
  lastError: null,
  nextRetryAt: null,
  route: null,
  attempts: 0,
});

function answer(): SyncAnswer {
  return {
    computers: [
      { environmentId: "mbp", name: "MacBook Pro", link: "up", records: all("mbp", { memory: { state: "conflict", pending: 2 } }) },
      { environmentId: "env_mini", name: "Mac mini", link: "up", records: all("env_mini", { harness: { state: "off" }, skills: { state: "behind", pending: 3 } }) },
      { environmentId: "env_pc", name: "PURDUE-LT", link: "down", records: [rec("env_pc", "rules", { state: "offline" })] },
      { environmentId: "env_box", name: "the box", link: "up", own: true, records: [] },
    ],
  };
}

beforeEach(() => {
  const statuses = new Map(ENVIRONMENTS.map((e) => [e.id, hello(e.id === "local" ? "mbp" : e.id)] as const));
  vi.spyOn(registry, "environmentsSnapshot").mockReturnValue(ENVIRONMENTS);
  vi.spyOn(registry, "environments").mockReturnValue(ENVIRONMENTS);
  vi.spyOn(registry, "environment").mockImplementation((id) => ENVIRONMENTS.find((e) => e.id === id));
  vi.spyOn(registry, "statuses").mockReturnValue(statuses);
  vi.spyOn(registry, "statusOf").mockImplementation((id) => statuses.get(id) ?? hello(id));
  Object.assign(registry, { primary: () => linkFor("local"), link: (id: string) => (ENVIRONMENTS.some((e) => e.id === id) ? linkFor(id) : undefined) });
  answers = {
    "sync.status": answer,
    "sync.policy.get": { computers: [policy("mbp", "giver"), policy("env_mini", "own"), policy("env_pc", "managed")] },
    "sync.now": answer,
    "sync.policy.set": (p: unknown) => ({ computers: [], p }),
    "harness.status": { enabled: true, skipped: 0, environments: [{ id: "env_box", name: "the box", connected: true, running: false, files: 3, sets: null, syncedAt: null, lastAttemptAt: null, error: null, held: { files: 3, from: ["Mac mini"] } }], pathMap: { roots: {}, prefixes: {} } },
    "harness.take": { enabled: true, skipped: 0, environments: [], pathMap: { roots: {}, prefixes: {} } },
    "harness.settings.set": { enabled: true, skipped: 0, environments: [], pathMap: { roots: {}, prefixes: {} } },
    "memory.status": { enabled: true, skipped: 0, environments: [], conflicts: [{ path: "/m/box-dev-loop.conflict.md", of: "/m/box-dev-loop.md", host: "Mac mini", at: Date.now() - 60_000 }] },
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  requests.length = 0;
  confirms.length = 0;
});

const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))));

async function view() {
  render(<SyncView header={(end) => <header>{end}</header>} />);
  for (let i = 0; i < 4; i++) await settle();
}

const row = (id: string) => document.querySelector<HTMLElement>(`[data-sync-row="${id}"]`)!;
const cell = (id: string, column: string) => row(id).querySelector<HTMLElement>(`[data-sync-cell="${column}"]`)!;

describe("the table", () => {
  it("has a row a computer in the box's order, the box left out, and the nine columns", async () => {
    await view();
    expect([...document.querySelectorAll("[data-sync-row]")].map((r) => r.getAttribute("data-sync-row"))).toEqual(["mbp", "env_mini", "env_pc"]);
    expect([...document.querySelectorAll("thead th")].map((th) => th.textContent)).toEqual(["Computer", "Accounts", "Skills", "Add-ons", "Rules", "Agent settings", "Memory", "Projects", "Checkouts", "Looks", "Sync now"]);
  });

  it("draws each cell as its state, names it in words, and leaves empty what a kind never gets", async () => {
    await view();
    expect(cell("env_mini", "skills").getAttribute("data-state")).toBe("behind");
    expect(within(cell("env_mini", "skills")).getByRole("button").getAttribute("aria-label")).toBe("Skills, 3 behind, last synced 2m ago");
    expect(cell("env_mini", "harness").getAttribute("data-state")).toBe("off");
    // A managed computer: no accounts, no agent settings, no memory, no skills; Looks follows and reads offline.
    expect(cell("env_pc", "memory").querySelector("button")).toBeNull();
    expect(cell("env_pc", "accounts").querySelector("button")).toBeNull();
    expect(cell("env_pc", "looks").getAttribute("data-state")).toBe("offline");
    // His held agent settings need him on this window's own row; a conflict too.
    expect(cell("mbp", "harness").getAttribute("data-state")).toBe("held");
    expect(cell("mbp", "memory").getAttribute("data-state")).toBe("conflict");
  });

  it("holds a row's Sync now while its computer is away, and sends it for that computer", async () => {
    await view();
    expect(within(row("env_pc")).getByRole("button", { name: "Sync now" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(within(row("env_mini")).getByRole("button", { name: "Sync now" }));
    await settle();
    expect(requests.find((r) => r.method === "sync.now")?.params).toEqual({ host: "env_mini" });
  });

  it("asks every computer at Sync all", async () => {
    await view();
    fireEvent.click(screen.getByRole("button", { name: "Sync all" }));
    await settle();
    expect(requests.find((r) => r.method === "sync.now")?.params).toEqual({});
  });

  it("says a failed read with Retry, and stands in bones while it is out", async () => {
    answers["sync.status"] = () => Promise.reject(new Error("boom"));
    render(<SyncView header={() => null} />);
    expect(document.querySelector("[skullet-loading]")).not.toBeNull();
    for (let i = 0; i < 4; i++) await settle();
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("gets a find field past eight computers, keeping the rows whose names hold every word", async () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ environmentId: `e${i}`, name: i === 4 ? "Gaming PC" : `Mac ${i}`, link: "up" as const, records: [rec(`e${i}`, "skills")] }));
    answers["sync.status"] = { computers: many };
    await view();
    fireEvent.change(screen.getByRole("textbox", { name: "Find a computer" }), { target: { value: "gaming" } });
    expect([...document.querySelectorAll("[data-sync-row]")].map((r) => r.getAttribute("data-sync-row"))).toEqual(["e4"]);
  });
});

describe("a cell's menu", () => {
  const open = (id: string, column: string) => fireEvent.click(within(cell(id, column)).getByRole("button"));

  it("leads with its words, offers Sync now for that kind, and the values its kind of computer may hold", async () => {
    await view();
    open("env_mini", "memory");
    await settle();
    const menu = screen.getByRole("menu");
    expect(menu.textContent).toContain("Agents' memory, in step");
    expect(within(menu).getAllByRole("menuitemradio").map((r) => r.textContent)).toEqual(["Off", "Follow and edit"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Sync now" }));
    await settle();
    expect(requests.find((r) => r.method === "sync.now")?.params).toEqual({ host: "env_mini", kind: "memory" });
  });

  it("sets the choice on the box, and turns on a leg its own switch kept off, asking first for agent settings", async () => {
    await view();
    open("env_mini", "harness");
    await settle();
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Follow" }));
    for (let i = 0; i < 3; i++) await settle();
    expect(confirms).toEqual(["Keep agent settings the same on Mac mini?"]);
    expect(requests.find((r) => r.method === "sync.policy.set")?.params).toEqual({ environmentId: "env_mini", kind: "harness", value: "follow" });
    expect(requests.find((r) => r.method === "harness.settings.set")).toMatchObject({ on: "env_mini", params: { enabled: true } });
  });

  it("offers no choice of a value fixed for its kind", async () => {
    await view();
    open("env_pc", "looks");
    await settle();
    // A managed computer's Looks may be off or follow: the giver's window may set it.
    expect(screen.getAllByRole("menuitemradio").map((r) => r.textContent)).toEqual(["Off", "Follow"]);
  });

  it("takes the giver's held agent settings, and opens the conflict copies named as notes", async () => {
    await view();
    open("mbp", "harness");
    await settle();
    fireEvent.click(screen.getByRole("menuitem", { name: "Take 3 files" }));
    await settle();
    expect(requests.some((r) => r.method === "harness.take")).toBe(true);
    open("mbp", "memory");
    await settle();
    fireEvent.click(screen.getByRole("menuitem", { name: "Open conflicts…" }));
    for (let i = 0; i < 3; i++) await settle();
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("box-dev-loop");
    expect(dialog.textContent).not.toContain("/m/");
    expect(within(dialog).getByRole("button", { name: "Reveal" })).toBeTruthy();
  });
});

describe("a computer's Sync row", () => {
  it("says its sync in one line and opens the Sync view", async () => {
    const show = vi.spyOn(shell, "showComputersView");
    render(<SyncSection environmentId="env_mini" />);
    for (let i = 0; i < 3; i++) await settle();
    const syncRow = document.querySelector<HTMLElement>('[data-setting="pc.sync"]')!;
    expect(syncRow.textContent).toContain("Skills behind");
    fireEvent.click(within(syncRow).getByRole("button"));
    expect(show).toHaveBeenCalledWith("sync");
  });

  it("is not drawn for a computer the box keeps no record of", async () => {
    render(<SyncSection environmentId="env_box" />);
    for (let i = 0; i < 3; i++) await settle();
    expect(document.querySelector('[data-setting="pc.sync"]')).toBeNull();
  });
});
