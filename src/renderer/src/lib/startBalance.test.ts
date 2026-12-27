// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HostFacts } from "@shared/hostFacts";

const h = vi.hoisted(() => ({
  open: new Set<string>(),
  builds: {} as Record<string, { platform: string; headless?: boolean; worker?: boolean }>,
}));
vi.mock("./connection/registry", () => ({
  LOCAL_ENVIRONMENT_ID: "local",
  registry: {
    statusOf: (id: string) => ({ transport: h.open.has(id) ? "open" : "offline", lastHello: h.builds[id] ? { build: h.builds[id] } : null }),
    environment: (id: string) => ({ id, name: id }),
    subscribe: () => () => {},
  },
}));

import { chooseCopy } from "./projectHostChoice";
import { hostFactsStore } from "./hostFacts";
import { projectDraftsStore } from "./projectDrafts";
import { leastFull, servesTheBox } from "./startBalance";

const GB = 1024 ** 3;
const load = (cpu: number, over: Partial<HostFacts> = {}): HostFacts => ({
  load: { at: 1, cores: 32, cpu, memUsed: 10 * GB, memTotal: 192 * GB, tight: [] },
  threads: { at: 1, running: 1, waiting: 0, cap: 32, free: 20 },
  ...over,
});
const copies = ["local", "box", "w1", "w2"].map((environmentId) => ({ id: `p-${environmentId}`, environmentId }));
const pick = (over: Partial<Parameters<typeof chooseCopy>[0]> = {}) =>
  chooseCopy({
    copies, startOn: "box", platformOf: (id) => h.builds[id]?.platform, connected: (id) => h.open.has(id), own: "local",
    homeOf: (id) => (h.builds[id] ? h.builds[id].headless === true : undefined), balance: leastFull, balances: servesTheBox, ...over,
  })?.environmentId;

beforeEach(() => {
  h.open = new Set(["local", "box", "w1", "w2"]);
  h.builds = {
    local: { platform: "darwin", headless: false },
    box: { platform: "linux", headless: true },
    w1: { platform: "linux", headless: false, worker: true },
    w2: { platform: "linux", headless: false, worker: true },
  };
  projectDraftsStore.setState({ records: {} });
  hostFactsStore.setState({
    facts: { local: load(0), box: load(24), w1: load(16), w2: load(2) },
    ids: { local: "env_mac", box: "env_box", w1: "env_w1", w2: "env_w2" },
    orders: {}, marks: {}, held: {}, balance: {}, rows: {}, lastLinks: {},
  });
});

describe("a thread he starts with no computer chosen", () => {
  it("goes to the box or worker with the most room, never to his Mac", () => {
    expect(pick()).toBe("w2");
  });
  it("stays by the old rules when starts are on a Mac or he turned balancing off", () => {
    expect(pick({ startOn: "mac" })).toBe("local");
    hostFactsStore.setState({ balance: { box: false } });
    expect(pick()).toBe("box");
  });
  it("stays by the old rules with no worker there", () => {
    expect(pick({ copies: copies.slice(0, 2) })).toBe("box");
  });
  it("leaves out a computer that is away, held or full", () => {
    h.open.delete("w2");
    expect(pick()).toBe("w1");
    h.open.add("w2");
    hostFactsStore.setState({ held: { box: ["env_w2"] } });
    expect(pick()).toBe("w1");
    hostFactsStore.setState({ held: {}, facts: { ...hostFactsStore.getState().facts, w2: load(1, { threads: { at: 1, running: 8, waiting: 0, cap: 8, free: 0 } }) } });
    expect(pick()).toBe("w1");
  });
  it("moves off the box's thread on screen, and stays beside one on his Mac", () => {
    expect(pick({ active: { projectId: "p-box", environmentId: "box" } })).toBe("w2");
    expect(pick({ active: { projectId: "p-local", environmentId: "local" } })).toBe("local");
  });
  it("opens words he left unsent where they are", () => {
    projectDraftsStore.setState({ records: { k: { projectId: "p-w1", environmentId: "w1", segments: [{ text: "half a message" }], attachments: [] } } as never });
    expect(pick()).toBe("w1");
  });
  it("takes the box when they are as free as each other", () => {
    hostFactsStore.setState({ facts: { box: load(3), w1: load(2), w2: load(2) } });
    expect(pick()).toBe("box");
  });
});
