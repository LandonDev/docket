// @vitest-environment jsdom
/** What a host-facts push or a far computer's retry draws again (docket-perf.md "Host facts and far computers"): a
 *  thread pane whose link is fine and a sent thread's composer, nothing; the master board's host key, only a state
 *  that reads differently. */
import { Profiler } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HostEntry, HostsAnswer } from "@shared/hostFacts";

const h = vi.hoisted(() => ({ sessions: [] as { id: string; environmentId: string; projectId: string | null; workspaceId: string | null; blocks: unknown[] }[] }));
vi.mock("./tcserver/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./tcserver/store")>()),
  useSessionChrome: (id: string) => h.sessions.find((s) => s.id === id),
  useSessionMeta: () => null,
}));
vi.mock("./tcserver/workspaces", () => ({ useWorkspaceCatalog: () => ({ projects: [], workspaces: [] }) }));

import { registry } from "./connection/registry";
import { DEGRADED_GRACE_MS } from "./connection/degraded";
import { IDLE_STATUS, type Environment, type EnvironmentStatus } from "./connection/types";
import { resetHostFactsForTest, takeAnswer, takeOwn } from "./hostFacts";
import { hostStatesKey } from "./hostState";
import { useEnvironmentBlock } from "../chrome/ConnectionLine";
import { DraftHostPicker } from "../chrome/DraftHostPicker";

const listeners = new Set<() => void>();
const environments: Environment[] = [
  { id: "env_box", name: "The box", routes: [], credentialRef: "env_box", platform: "linux" },
  { id: "env_mini", name: "Mac mini", routes: [], credentialRef: "env_mini", platform: "darwin", via: "env_box" },
];
let statuses = new Map<string, EnvironmentStatus>();
vi.spyOn(registry, "statusOf").mockImplementation((id) => statuses.get(id) ?? IDLE_STATUS);
vi.spyOn(registry, "statuses").mockImplementation(() => statuses);
vi.spyOn(registry, "environmentsSnapshot").mockImplementation(() => environments);
vi.spyOn(registry, "environment").mockImplementation((id) => environments.find((e) => e.id === id));
vi.spyOn(registry, "link").mockImplementation(() => undefined);
vi.spyOn(registry, "subscribe").mockImplementation((listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
});
const setStatus = (id: string, status: EnvironmentStatus) =>
  act(() => {
    statuses = new Map(statuses).set(id, status);
    for (const listener of [...listeners]) listener();
  });

const row = (id: string, over: Partial<HostEntry> = {}): HostEntry => ({
  environmentId: id,
  name: id,
  platform: "darwin",
  link: "up",
  since: 1,
  screen: "unlocked",
  power: "awake",
  lastSeenAt: 1,
  build: null,
  facts: {},
  ...over,
});
const answer: HostsAnswer = { hosts: [{ ...row("env_box", { platform: "linux" }), own: true }, row("env_mini", { link: "down" })], order: [] };
const loadPush = (at: number) => act(() => takeOwn("env_box", { environmentId: "env_box", facts: { load: { at, cpu: at % 100, memory: 0.5 } } as never }));
/** A far computer's retry as its supervisor said it, before the pause: a new status every 2 s. */
const retryTick = (at: number) => setStatus("env_mini", { ...IDLE_STATUS, transport: "reconnecting", attempts: at, nextRetryAt: at });

let commits = 0;
const counted = (node: React.ReactNode) => (
  <Profiler id="probe" onRender={() => commits++}>
    {node}
  </Profiler>
);

function Block({ id }: { id: string }) {
  const { text } = useEnvironmentBlock(id);
  return <p data-testid={id}>{text ?? "fine"}</p>;
}

beforeEach(() => {
  resetHostFactsForTest();
  statuses = new Map(environments.map((e) => [e.id, { ...IDLE_STATUS, transport: "open" }]));
  commits = 0;
  h.sessions = [];
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("a host-facts push and a far computer's retry", () => {
  it("draw no thread pane whose link is fine", () => {
    const view = render(counted(<Block id="env_box" />));
    act(() => takeAnswer("env_box", answer));
    const before = commits;
    for (let i = 1; i <= 5; i++) {
      loadPush(i);
      retryTick(i);
    }
    expect(commits).toBe(before);
    expect(view.getByTestId("env_box").textContent).toBe("fine");
    // A link in trouble still says so.
    setStatus("env_box", { ...IDLE_STATUS, transport: "unauthorized" });
    expect(view.getByTestId("env_box").textContent).toBe("The box no longer lets this computer in");
  });

  it("draw no sent thread's composer host picker", () => {
    h.sessions = [{ id: "s1", environmentId: "env_box", projectId: null, workspaceId: null, blocks: [{}] }];
    render(counted(<DraftHostPicker sessionId="s1" />));
    act(() => takeAnswer("env_box", answer));
    const before = commits;
    for (let i = 1; i <= 5; i++) {
      loadPush(i);
      retryTick(i);
    }
    expect(commits).toBe(before);
  });

  it("hold the board's host key still; a state that reads differently moves it", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    act(() => takeAnswer("env_box", answer));
    setStatus("env_box", { ...IDLE_STATUS, transport: "connecting" });
    // Past the link's grace, which reads a drop as open.
    vi.setSystemTime(Date.now() + DEGRADED_GRACE_MS + 1);
    const before = hostStatesKey();
    expect(before).toContain("Connecting to the box…");
    loadPush(1);
    retryTick(1);
    retryTick(2);
    setStatus("env_box", { ...IDLE_STATUS, transport: "connecting", attempts: 3, nextRetryAt: 5 });
    expect(hostStatesKey()).toBe(before);
    // Connecting… becomes Reconnecting…: the board's rows read again (they read the statuses map until now).
    setStatus("env_box", { ...IDLE_STATUS, transport: "reconnecting" });
    expect(hostStatesKey()).toContain("Reconnecting to the box…");
  });
});
