// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { awayStateFrom, awayStateOf } from "@server/shared/away";

const host = vi.hoisted(() => ({
  set: vi.fn(async (_params: unknown): Promise<unknown> => ({})),
  workOn: true,
  may: true,
  read: { value: undefined as unknown, error: null as string | null, retry: vi.fn() },
  environments: [{ id: "local", name: "MacBook Pro" }, { id: "env_box", name: "The box" }],
}));

vi.mock("../../lib/sounds", () => ({ playCue: () => {} }));
vi.mock("../../lib/workSwitch", () => ({ useWorkOn: () => host.workOn, workSwitch: { anyOn: () => host.workOn, subscribe: () => () => {} } }));
vi.mock("../../components/ui/toaster", () => ({ loadToast: async () => Object.assign(() => {}, { error: () => {} }) }));
vi.mock("../../chrome/AwayReviewDialog", () => ({
  AwayReviewDialog: ({ threads, onOpen }: { threads: { sessionId: string; count: number }[]; onOpen: (id: string, env: string) => void }) => (
    <div role="dialog" aria-label="Decided while you were away">
      {threads.map((t) => (
        <button key={t.sessionId} onClick={() => onOpen(t.sessionId, "local")}>
          {t.sessionId}
        </button>
      ))}
    </div>
  ),
}));
vi.mock("../../lib/connection/registry", () => ({
  registry: {
    primaryEnvironmentId: "local",
    onLink: () => () => {},
    linkOf: () => ({ request: (method: string, params: unknown) => (method === "away.set" ? host.set(params) : Promise.resolve({})) }),
  },
}));
vi.mock("../../lib/connection", () => ({
  registry: { primaryEnvironmentId: "local", linkOf: () => ({ environmentId: "local", request: () => Promise.resolve({}) }) },
  useEnvironments: () => host.environments,
}));
vi.mock("../../lib/connection/hostRead", () => ({ useHostRead: () => host.read }));
vi.mock("./parts/hostRpc", () => ({
  hostRequest: (_env: string, method: string, params: unknown) => (method === "away.set" ? host.set(params) : Promise.resolve({})),
}));
vi.mock("../../lib/linkMay", async (original) => ({ ...(await original<typeof import("../../lib/linkMay")>()), useLinkMay: () => host.may }));
vi.mock("../../lib/settings/computerName", async (original) => {
  const real = await original<typeof import("../../lib/settings/computerName")>();
  const own = { name: "MacBook Pro", own: true };
  return {
    ...real,
    useComputerName: () => own,
    useComputerNames: () => (id: string) => (id === "local" ? own : { name: "The box", own: false }),
    useReadFailWords: () => (error: string) => real.readFailWords(error, own),
  };
});

const { AwayPage } = await import("./Away");
const { awayStore, resetAwayForTest, useAway } = await import("../../lib/away");
const { showAwayPlaces } = await import("../../lib/awayPlace");
const { AWAY_SPACE_HELD } = await import("@server/shared/awayKinds");
const SPACES = [{ key: "code:link-a", label: "Atlas" }, { key: "job:studio", label: "Studio" }];

const REPO = "code:link-a";
const off = (at: number) => awayStateOf({ code: false, work: false }, at, "mac");
/** A state with these workspaces' own switches over the kinds'. */
const spaces = (own: Record<string, boolean>, all: { code?: boolean; work?: boolean } = {}, at = 2) =>
  awayStateFrom({
    all: { code: { on: !!all.code, at: all.code ? at : 1, by: "mac" }, work: { on: !!all.work, at: all.work ? at : 1, by: "mac" } },
    spaces: Object.fromEntries(Object.entries(own).map(([key, on]) => [key, { on, at, by: "mac" }])),
  });
const row = (id: string) => document.querySelector(`[data-setting='${id}']`) as HTMLElement;

beforeEach(() => {
  host.set.mockReset();
  host.workOn = true;
  host.may = true;
  host.read = { value: undefined, error: null, retry: vi.fn() };
  resetAwayForTest({ hosts: { local: { state: off(1), decided: { since: 0, threads: [] } } } });
  showAwayPlaces({ front: SPACES[0], spaces: SPACES });
});
afterEach(cleanup);

describe("Away", () => {
  it("has one switch, All workspaces, and one press of it sets every workspace", async () => {
    host.set.mockImplementation(async () => ({ state: spaces({}, { code: true, work: true }, 5) }));
    const foot = renderHook(() => useAway());
    render(<AwayPage />);
    expect(screen.getAllByRole("switch")).toHaveLength(1);
    expect(row("away.all").textContent).toContain("All workspaces");
    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "All workspaces" }));
    });
    expect(host.set).toHaveBeenCalledTimes(1);
    expect(host.set).toHaveBeenCalledWith({ enabled: true });
    expect(foot.result.current.all).toBe(true);
    expect(screen.getByRole("switch", { name: "All workspaces" }).getAttribute("aria-checked")).toBe("true");
    expect(row("away.all").textContent).toContain("Saved");
  });

  it("with no computer on Work, all workspaces is Code's alone", async () => {
    host.workOn = false;
    host.set.mockImplementation(async () => ({ state: spaces({}, { code: true }, 5) }));
    render(<AwayPage />);
    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "All workspaces" }));
    });
    expect(host.set).toHaveBeenCalledWith({ code: true });
    expect(screen.getByRole("switch", { name: "All workspaces" }).getAttribute("aria-checked")).toBe("true");
  });

  it("lists under it the workspaces that are away, by name, and none while none is", () => {
    render(<AwayPage />);
    expect(document.querySelector("[data-setting='away.spaces']")).toBeNull();
    act(() => awayStore.setState({ hosts: { local: { state: spaces({ [REPO]: true, "job:studio": true }), decided: { since: 0, threads: [] } } } }));
    const list = document.querySelector("[data-setting='away.spaces']") as HTMLElement;
    expect([...list.querySelectorAll("[data-away-space]")].map((el) => el.getAttribute("data-away-space"))).toEqual([REPO, "job:studio"]);
    expect(list.textContent).toContain("Atlas");
    expect(list.textContent).toContain("Studio");
    // All is off while only some are away: the page never shows two switches that both read on for one fact.
    expect(screen.getByRole("switch", { name: "All workspaces" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("switch", { name: "Away in Atlas" }).getAttribute("aria-checked")).toBe("true");
  });

  it("shows the list only while some workspaces are away: with all away the all switch already says it", () => {
    awayStore.setState({ hosts: { local: { state: spaces({}, { code: true, work: true }, 5), decided: { since: 0, threads: [] } } } });
    render(<AwayPage />);
    expect(screen.getByRole("switch", { name: "All workspaces" }).getAttribute("aria-checked")).toBe("true");
    expect(document.querySelector("[data-setting='away.spaces']")).toBeNull();
    expect(screen.getAllByRole("switch")).toHaveLength(1);
    // one turned off under all: some again, and the list is back with the rest
    act(() => awayStore.setState({ hosts: { local: { state: spaces({ [REPO]: false }, { code: true, work: true }, 9), decided: { since: 0, threads: [] } } } }));
    expect(screen.getByRole("switch", { name: "All workspaces" }).getAttribute("aria-checked")).toBe("false");
    expect([...document.querySelectorAll("[data-away-space]")].map((el) => el.getAttribute("data-away-space"))).toEqual(["job:studio"]);
  });

  it("holds each listed switch while the host refuses one workspace alone; all workspaces is not held", () => {
    awayStore.setState({ hosts: { local: { state: spaces({ [REPO]: true }), decided: { since: 0, threads: [] }, spacesHeld: true } } });
    render(<AwayPage />);
    expect((screen.getByRole("switch", { name: "Away in Atlas" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("switch", { name: "All workspaces" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("a press on a listed workspace turns that one off and no other", async () => {
    awayStore.setState({ hosts: { local: { state: spaces({ [REPO]: true, "job:studio": true }), decided: { since: 0, threads: [] } } } });
    host.set.mockImplementation(async () => ({ state: spaces({ [REPO]: false, "job:studio": true }, {}, 9) }));
    render(<AwayPage />);
    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "Away in Atlas" }));
    });
    expect(host.set).toHaveBeenCalledTimes(1);
    expect(host.set).toHaveBeenCalledWith({ space: { key: REPO, on: false } });
    expect(screen.queryByRole("switch", { name: "Away in Atlas" })).toBeNull();
    expect(screen.getByRole("switch", { name: "Away in Studio" }).getAttribute("aria-checked")).toBe("true");
  });

  it("puts a refused flip back and says the reason under its row", async () => {
    host.set.mockImplementation(async () => {
      throw new Error("forbidden: away.set needs approve");
    });
    render(<AwayPage />);
    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "All workspaces" }));
    });
    expect(screen.getByRole("switch", { name: "All workspaces" }).getAttribute("aria-checked")).toBe("false");
    expect(row("away.all").textContent).toContain("This computer's key may not do that on this Mac.");
  });

  it("says the host's own reason when one workspace cannot be set alone behind an older computer", async () => {
    awayStore.setState({ hosts: { local: { state: spaces({ [REPO]: true }), decided: { since: 0, threads: [] } } } });
    host.set.mockImplementation(async () => {
      throw new Error(`away.set: ${AWAY_SPACE_HELD}`);
    });
    render(<AwayPage />);
    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "Away in Atlas" }));
    });
    expect(document.body.textContent).toContain(AWAY_SPACE_HELD);
    expect(screen.getByRole("switch", { name: "Away in Atlas" }).getAttribute("aria-checked")).toBe("true");
  });

  it("says when all went on, naming the day when that was not today", () => {
    const today = new Date().setHours(0, 5, 0, 0);
    const lastNight = new Date(today - 24 * 3_600_000).setHours(22, 12, 0, 0);
    const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(lastNight);
    awayStore.setState({ hosts: { local: { state: spaces({}, { code: true, work: true }, lastNight), decided: { since: lastNight, threads: [] } } } });
    const { unmount } = render(<AwayPage />);
    expect(row("away.all").textContent).toMatch(new RegExp(`On since ${weekday} 10:12\\s?PM`));
    unmount();
    awayStore.setState({ hosts: { local: { state: spaces({}, { code: true, work: true }, today), decided: { since: today, threads: [] } } } });
    render(<AwayPage />);
    expect(row("away.all").textContent).toMatch(/On since 12:05\s?AM/);
    // only some away: the all switch says no time
    cleanup();
    awayStore.setState({ hosts: { local: { state: spaces({ [REPO]: true }, {}, today), decided: { since: today, threads: [] } } } });
    render(<AwayPage />);
    expect(row("away.all").textContent).not.toContain("On since");
  });
});

describe("Last time away", () => {
  it("is absent before any stretch away has ended", () => {
    render(<AwayPage />);
    expect(document.querySelector("[data-setting='away.last']")).toBeNull();
  });

  it("is absent while away", () => {
    awayStore.setState({ hosts: { local: { state: awayStateOf({ code: true, work: false }, 9, "mac"), decided: { since: 9, threads: [{ sessionId: "s1", count: 2 }] } } } });
    render(<AwayPage />);
    expect(document.querySelector("[data-setting='away.last']")).toBeNull();
  });

  it("says when it ended and how many decisions were made, on every computer, and opens their list", async () => {
    const ended = new Date().setHours(9, 5, 0, 0);
    awayStore.setState({
      hosts: {
        local: { state: off(ended), decided: { since: 1, threads: [{ sessionId: "s1", count: 2 }] } },
        env_box: { state: off(ended), decided: { since: 1, threads: [{ sessionId: "s2", count: 1 }, { sessionId: "s3", count: 0 }] } },
      },
    });
    const onOpenSession = vi.fn();
    render(<AwayPage onOpenSession={onOpenSession} />);
    const row = document.querySelector("[data-setting='away.last']") as HTMLElement;
    expect(row.textContent).toContain("Last time away");
    expect(row.textContent).toMatch(/Ended 9:05\s?AM, 3 decisions made for you/);
    await act(async () => {
      fireEvent.click(within(row).getByRole("button", { name: "Last time away" }));
    });
    const list = screen.getByRole("dialog", { name: "Decided while you were away" });
    expect(within(list).getAllByRole("button").map((b) => b.textContent)).toEqual(["s1", "s2"]);
    fireEvent.click(within(list).getByRole("button", { name: "s2" }));
    expect(onOpenSession).toHaveBeenCalledWith("s2");
  });

  it("says so when nothing was decided, with nothing to open", () => {
    awayStore.setState({ hosts: { local: { state: off(new Date().setHours(9, 5, 0, 0)), decided: { since: 1, threads: [] } } } });
    render(<AwayPage />);
    const row = document.querySelector("[data-setting='away.last']") as HTMLElement;
    expect(row.textContent).toContain("no decisions made for you");
    expect(within(row).queryByRole("button")).toBeNull();
  });
});

describe("Away before and without an answer", () => {
  it("shows the rows' bones, never Off, before this window's computer has said", () => {
    resetAwayForTest({ hosts: {} });
    render(<AwayPage />);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(document.querySelectorAll("[data-slot=page-row-skeleton]")).toHaveLength(1);
  });

  it("says a failed read once, naming the computer, with Retry, and no rows", async () => {
    resetAwayForTest({ hosts: {} });
    const { NO_ANSWER } = await import("../../lib/connection/openRead");
    host.read = { value: undefined, error: NO_ANSWER, retry: vi.fn() };
    render(<AwayPage />);
    expect(screen.getByRole("alert").textContent).toBe("This Mac did not answer.");
    expect(screen.queryByRole("switch")).toBeNull();
    expect(document.querySelector("[data-slot=page-row-skeleton]")).toBeNull();
  });

  it("draws the page's own read while the store has not heard", () => {
    resetAwayForTest({ hosts: {} });
    host.read = { value: { state: spaces({ [REPO]: true }, {}, 5), decided: { since: 5, threads: [] } }, error: null, retry: vi.fn() };
    showAwayPlaces({ front: SPACES[0], spaces: SPACES });
    render(<AwayPage />);
    expect(screen.getByRole("switch", { name: "Away in Atlas" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("switch", { name: "All workspaces" }).getAttribute("aria-checked")).toBe("false");
  });

  it("shows a key that may not approve the state as words and who can change it", () => {
    host.may = false;
    render(<AwayPage />);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(row("away.all").textContent).toContain("Off");
    expect(document.querySelector("[data-managed]")).toBeTruthy();
  });

  it("names the computers it holds for", () => {
    render(<AwayPage />);
    expect(document.body.textContent).toContain("The same on this Mac and the box. One out of reach takes a change when it is back.");
  });
});
