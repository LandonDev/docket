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
vi.mock("../../lib/workSwitch", () => ({ useWorkOn: () => host.workOn, workSwitch: { anyOn: () => host.workOn } }));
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
const { awayStore, resetAwayForTest, useAway, useAwayOn } = await import("../../lib/away");
const { showAwayPlace } = await import("../../lib/awayPlace");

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
  showAwayPlace({ key: REPO, label: "Atlas" });
});
afterEach(cleanup);

describe("Away", () => {
  it("flipping this workspace on the page changes what the foot reads and sends one away.set, by its key", async () => {
    host.set.mockImplementation(async () => ({ state: spaces({ [REPO]: true }, {}, 5) }));
    const foot = renderHook(() => ({ view: useAway(), other: useAwayOn("job:studio") }));
    render(<AwayPage />);
    // the row is named for what it is and says which workspace that is
    expect(row("away.here").textContent).toContain("This workspace");
    expect(row("away.here").textContent).toContain("Atlas");
    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "This workspace" }));
    });
    expect(host.set).toHaveBeenCalledTimes(1);
    expect(host.set).toHaveBeenCalledWith({ space: { key: REPO, on: true } });
    expect(foot.result.current.view.here).toBe(true);
    expect(foot.result.current.other).toBe(false);
    expect(foot.result.current.view.all).toBe(false);
    expect(row("away.here").textContent).toContain("Saved");
    expect(screen.getByRole("switch", { name: "All workspaces" }).getAttribute("aria-checked")).toBe("false");
  });

  it("sets all workspaces with one press, and reads on only while every one is", async () => {
    host.set.mockImplementation(async () => ({ state: spaces({}, { code: true, work: true }, 5) }));
    render(<AwayPage />);
    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "All workspaces" }));
    });
    expect(host.set).toHaveBeenCalledWith({ enabled: true });
    expect(screen.getByRole("switch", { name: "All workspaces" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("switch", { name: "This workspace" }).getAttribute("aria-checked")).toBe("true");
    // one workspace turned off under it: all is no longer on
    act(() => awayStore.setState({ hosts: { local: { state: spaces({ "job:studio": false }, { code: true, work: true }, 9), decided: { since: 0, threads: [] } } } }));
    expect(screen.getByRole("switch", { name: "All workspaces" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("switch", { name: "This workspace" }).getAttribute("aria-checked")).toBe("true");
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

  it("holds this workspace's switch while the window cannot name the workspace", async () => {
    act(() => showAwayPlace({ key: null, label: "Atlas" }));
    render(<AwayPage />);
    const here = screen.getByRole("switch", { name: "This workspace" }) as HTMLButtonElement;
    expect(here.disabled).toBe(true);
    await act(async () => {
      fireEvent.click(here);
    });
    expect(host.set).not.toHaveBeenCalled();
    expect((screen.getByRole("switch", { name: "All workspaces" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("puts a refused flip back and says the reason under its row", async () => {
    host.set.mockImplementation(async () => {
      throw new Error("forbidden: away.set needs approve");
    });
    render(<AwayPage />);
    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "This workspace" }));
    });
    expect(screen.getByRole("switch", { name: "This workspace" }).getAttribute("aria-checked")).toBe("false");
    expect(row("away.here").textContent).toContain("This computer's key may not do that on this Mac.");
  });

  it("says when this workspace went on, naming the day when that was not today", () => {
    const today = new Date().setHours(0, 5, 0, 0);
    const lastNight = new Date(today - 24 * 3_600_000).setHours(22, 12, 0, 0);
    const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(lastNight);
    awayStore.setState({ hosts: { local: { state: spaces({ [REPO]: true }, {}, lastNight), decided: { since: lastNight, threads: [] } } } });
    const { unmount } = render(<AwayPage />);
    expect(row("away.here").textContent).toMatch(new RegExp(`Atlas, on since ${weekday} 10:12\\s?PM`));
    unmount();
    awayStore.setState({ hosts: { local: { state: spaces({ [REPO]: true }, {}, today), decided: { since: today, threads: [] } } } });
    render(<AwayPage />);
    expect(row("away.here").textContent).toMatch(/Atlas, on since 12:05\s?AM/);
    // another workspace's switch says nothing on this one's row
    cleanup();
    awayStore.setState({ hosts: { local: { state: spaces({ "job:studio": true }, {}, today), decided: { since: today, threads: [] } } } });
    render(<AwayPage />);
    expect(row("away.here").textContent).not.toContain("on since");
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
    expect(document.querySelectorAll("[data-slot=page-row-skeleton]")).toHaveLength(2);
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
    showAwayPlace({ key: REPO, label: "Atlas" });
    render(<AwayPage />);
    expect(screen.getByRole("switch", { name: "This workspace" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("switch", { name: "All workspaces" }).getAttribute("aria-checked")).toBe("false");
  });

  it("shows a key that may not approve the state as words and who can change it", () => {
    host.may = false;
    render(<AwayPage />);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(row("away.here").textContent).toContain("Off");
    expect(row("away.all").textContent).toContain("Off");
    expect(document.querySelector("[data-managed]")).toBeTruthy();
  });

  it("names the computers it holds for", () => {
    render(<AwayPage />);
    expect(document.body.textContent).toContain("The same on this Mac and the box. One out of reach takes a change when it is back.");
  });
});
