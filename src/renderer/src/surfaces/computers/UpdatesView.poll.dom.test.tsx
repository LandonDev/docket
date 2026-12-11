// @vitest-environment jsdom
/** What the Computers place's Updates and Sync views ask while shown (docket-perf.md "Host facts and far computers"):
 *  never a computer's load, which neither shows, and nothing at all while the window is hidden; back in view, once. */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registry, type Link } from "../../lib/connection";
import { IDLE_STATUS, type Environment, type EnvironmentStatus } from "../../lib/connection/types";
import { HELLO } from "../../lib/connection/testing";
import { resetHostFactsForTest } from "../../lib/hostFacts";

vi.mock("../../lib/deployDrift", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/deployDrift")>()),
  useDeployMaster: () => null,
}));

import { UpdatesView } from "./UpdatesView";
import { SyncView } from "./SyncView";

const environments: Environment[] = [
  { id: "local", name: "This Mac", routes: [], platform: "darwin" },
  { id: "env_box", name: "The box", routes: [], credentialRef: "env_box", platform: "linux" },
];
const statuses = new Map<string, EnvironmentStatus>(environments.map((e) => [e.id, { ...IDLE_STATUS, transport: "open", lastHello: { ...HELLO, environmentId: e.id } }]));
const asked: string[] = [];
const linkOf = (id: string): Link =>
  ({
    environmentId: id,
    connected: true,
    request: (method: string) => {
      asked.push(method);
      return new Promise(() => {});
    },
    onOpen: () => () => {},
    onClose: () => () => {},
    onPush: () => () => {},
  }) as unknown as Link;
const links = new Map(environments.map((e) => [e.id, linkOf(e.id)]));

let hidden = false;
const setHidden = (next: boolean) =>
  act(() => {
    hidden = next;
    document.dispatchEvent(new Event("visibilitychange"));
  });

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  vi.spyOn(registry, "statusOf").mockImplementation((id) => statuses.get(id) ?? IDLE_STATUS);
  vi.spyOn(registry, "statuses").mockImplementation(() => statuses);
  vi.spyOn(registry, "environmentsSnapshot").mockImplementation(() => environments);
  vi.spyOn(registry, "environments").mockImplementation(() => environments);
  vi.spyOn(registry, "environment").mockImplementation((id) => environments.find((e) => e.id === id));
  vi.spyOn(registry, "link").mockImplementation((id) => links.get(id));
  vi.spyOn(registry, "primary").mockImplementation(() => links.get("local")!);
  vi.spyOn(registry, "subscribe").mockImplementation(() => () => {});
  resetHostFactsForTest();
  asked.length = 0;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const count = (method: string) => asked.filter((m) => m === method).length;

describe("the Updates and Sync views' reads", () => {
  it("Updates never asks a computer's load", async () => {
    render(<UpdatesView header={() => null} />);
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(count("load.get")).toBe(0);
    expect(count("fleet.wants")).toBeGreaterThan(1);
  });

  it("Updates asks nothing while the window is hidden, and once when it comes back", async () => {
    render(<UpdatesView header={() => null} />);
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    setHidden(true);
    const before = asked.length;
    await act(() => vi.advanceTimersByTimeAsync(5 * 60_000));
    expect(asked.length).toBe(before);
    setHidden(false);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(count("fleet.wants")).toBeGreaterThan(asked.slice(0, before).filter((m) => m === "fleet.wants").length);
  });

  it("Sync asks nothing while the window is hidden, and once when it comes back", async () => {
    render(<SyncView header={() => null} />);
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    setHidden(true);
    const before = count("sync.status");
    await act(() => vi.advanceTimersByTimeAsync(5 * 60_000));
    expect(count("sync.status")).toBe(before);
    setHidden(false);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(count("sync.status")).toBe(before + 1);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(count("sync.status")).toBe(before + 2);
  });
});
