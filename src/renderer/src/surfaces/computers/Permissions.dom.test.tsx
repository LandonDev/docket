// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HostKinds } from "@shared/computerKind";
import { registry, type Environment, type EnvironmentStatus, type Link } from "../../lib/connection";
import type { Host } from "../settings/parts/hostRpc";

/**
 * A computer's Permissions (Permissions.tsx; docs/DESIGN.md "Computers"): its kind, what it may do to the others and
 * what they may do to it (`mayAct`), whether it may be watched, and what it may do on this Mac; no control of its own.
 */

const mocks = vi.hoisted(() => ({ setUpHere: false }));
vi.mock("../settings/computers/SetUpHere", async (original) => ({ ...(await original<typeof import("../settings/computers/SetUpHere")>()), useSetUpHere: () => mocks.setUpHere }));
vi.mock("../../lib/macBridge", async (original) => ({
  ...(await original<typeof import("../../lib/macBridge")>()),
  refreshMacBridgeHosts: async () => [{ environmentId: "env_mini", name: "Mac mini", policy: "read+run", computer: false }],
}));

const { Permissions } = await import("./Permissions");

const KINDS: HostKinds = { mbp: { kind: "giver" }, env_mini: { kind: "own" }, env_pc: { kind: "managed", managed: { by: "Purdue", sector: "purdue" } } };
const env = (id: string, name: string): Environment => ({ id, name, routes: [], credentialRef: null });
const ENVIRONMENTS = [env("local", "MacBook Pro"), env("env_box", "the box"), env("env_mini", "Mac mini"), env("env_pc", "PURDUE-LT")];
const status = (environmentId: string): EnvironmentStatus => ({
  transport: "open",
  fresh: true,
  lastHello: { environmentId, contract: 1, caps: [], build: { platform: environmentId === "env_box" ? "linux" : "darwin" }, kinds: KINDS } as never,
  lastError: null,
  nextRetryAt: null,
  route: null,
  attempts: 0,
});
const link = { environmentId: "local", connected: true, onOpen: () => () => {}, onPush: () => () => {}, onClose: () => () => {}, request: () => Promise.reject(new Error("none")) } as unknown as Link;

beforeEach(() => {
  const statuses = new Map(ENVIRONMENTS.map((e) => [e.id, status(e.id === "local" ? "mbp" : e.id)] as const));
  vi.spyOn(registry, "environmentsSnapshot").mockReturnValue(ENVIRONMENTS);
  vi.spyOn(registry, "statuses").mockReturnValue(statuses);
  vi.spyOn(registry, "statusOf").mockImplementation((id) => statuses.get(id)!);
  Object.assign(registry, { primary: () => link });
  mocks.setUpHere = false;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const host = (environmentId: string, name: string): Host => ({ environmentId, name: { name, own: false } }) as unknown as Host;
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))));
const rowText = (id: string) => document.querySelector(`[data-setting="${id}"]`)?.textContent ?? null;

async function draw(environmentId: string, name: string) {
  render(<Permissions host={host(environmentId, name)} />);
  for (let i = 0; i < 3; i++) await settle();
}

describe("an own computer's Permissions", () => {
  it("says its kind, what it may do to each other computer, and what they may do to it", async () => {
    await draw("env_mini", "Mac mini");
    expect(document.querySelector("section")?.textContent).toContain("Permissions");
    expect(rowText("pc.kind")).toContain("Yours alone");
    expect(rowText("pc.mayDo")).toContain("MacBook Pro: sync it and read its threads");
    expect(rowText("pc.mayDo")).toContain("The box: sync it, move threads to it, run threads or commands, open its dev sites and read its threads");
    expect(rowText("pc.mayDo")).not.toContain("PURDUE-LT");
    expect(rowText("pc.othersDo")).toContain("MacBook Pro and your phone: rename it");
    expect(rowText("pc.watch")).toContain("Set on Mac mini itself, in Computer use");
  });

  it("opens what it may do on this Mac from its row, the sheet's one home", async () => {
    await draw("env_mini", "Mac mini");
    expect(rowText("pc.may")).toContain("Reads and runs commands");
    expect(document.querySelector('[data-setting="pc.may"] button')).not.toBeNull();
  });

  it("leaves its kind to the setup section where this window set it up", async () => {
    mocks.setUpHere = true;
    await draw("env_mini", "Mac mini");
    expect(rowText("pc.kind")).toBeNull();
  });
});

describe("a managed computer's Permissions", () => {
  it("may do nothing to the others, is never watched, and only the giver's window and his phone act on it", async () => {
    await draw("env_pc", "PURDUE-LT");
    expect(rowText("pc.kind")).toContain("Managed by Purdue");
    expect(rowText("pc.mayDo")).toContain("Nothing");
    expect(rowText("pc.othersDo")).toContain("MacBook Pro and your phone");
    expect(rowText("pc.othersDo")).not.toContain("Mac mini");
    expect(rowText("pc.watch")).toContain("Never");
    expect(rowText("pc.may")).toContain("Nothing");
  });
});

it("draws no lists for a computer of no known kind, keeping what it may do here", async () => {
  await draw("env_box", "the box");
  expect(rowText("pc.mayDo")).toBeNull();
  expect(rowText("pc.othersDo")).toBeNull();
  expect(rowText("pc.may")).not.toBeNull();
});
