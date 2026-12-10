// @vitest-environment jsdom
/** A computer's one state in the window (lib/hostState.ts): the box's presence and facts for the computers it lists,
 *  this window's own link for the box, and a push re-renders only the rows of the computer it names. */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hostWords } from "@shared/hostState";
import type { HostEntry, HostsAnswer } from "@shared/hostFacts";
import { registry } from "./connection/registry";
import { IDLE_STATUS, type Environment, type EnvironmentStatus } from "./connection/types";
import { resetHostFactsForTest, takeAnswer, takeRow } from "./hostFacts";
import { hostStateNow, useHostState } from "./hostState";

const listeners = new Set<() => void>();
const environments: Environment[] = [
  { id: "env_box", name: "The box", routes: [], credentialRef: "env_box", platform: "linux" },
  { id: "env_mini", name: "Mac mini", routes: [], credentialRef: "env_mini", platform: "darwin" },
];
let statuses = new Map<string, EnvironmentStatus>(environments.map((e) => [e.id, { ...IDLE_STATUS, transport: "open" }]));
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
const answer: HostsAnswer = { hosts: [{ ...row("env_box", { platform: "linux" }), own: true }, row("env_mini")], order: [] };

const renders: Record<string, number> = {};
function Probe({ id }: { id: string }) {
  renders[id] = (renders[id] ?? 0) + 1;
  const state = useHostState(id);
  return <p data-testid={id}>{state ? (hostWords(state).word ?? "online") : "none"}</p>;
}

beforeEach(() => {
  resetHostFactsForTest();
  for (const id of Object.keys(renders)) delete renders[id];
});
afterEach(cleanup);

describe("useHostState", () => {
  it("reads the box's presence for a computer it lists, and re-renders only that computer's rows on its push", () => {
    render(
      <>
        <Probe id="env_box" />
        <Probe id="env_mini" />
      </>,
    );
    act(() => takeAnswer("env_box", answer));
    expect(screen.getByTestId("env_mini").textContent).toBe("online");
    const box = renders.env_box;
    act(() => takeRow("env_box", row("env_mini", { power: "asleep" })));
    expect(screen.getByTestId("env_mini").textContent).toBe("Asleep");
    act(() => takeRow("env_box", row("env_mini", { facts: { here: { at: 2, here: true } } })));
    expect(screen.getByTestId("env_mini").textContent).toBe("In use");
    expect(renders.env_box).toBe(box);
  });

  it("says the box's own state from this window's link, and forgets a closed link's view of the others", () => {
    render(<Probe id="env_box" />);
    act(() => takeAnswer("env_box", answer));
    setStatus("env_box", { ...IDLE_STATUS, transport: "unauthorized" });
    expect(screen.getByTestId("env_box").textContent).toBe("Signed out");
    expect(hostWords(hostStateNow("env_box")!).sentence).toBe("The box no longer lets this computer in");
  });

  it("says nothing of a computer the window does not hold", () => {
    render(<Probe id="env_gone" />);
    expect(screen.getByTestId("env_gone").textContent).toBe("none");
  });
});
