// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { expectModalShape } from "../../chrome/modalShape.testkit";
import { selectChunk } from "../chunks";

const state = vi.hoisted(() => ({
  failed: false,
  retry: vi.fn(),
  ladder: ["low", "medium", "high"] as string[],
  overridden: false,
  home: undefined as { name: string; online: boolean } | undefined,
  workspaces: [] as { id: string; name: string; environmentId: string }[],
  overriding: new Set<string>(),
  save: vi.fn(async (..._args: unknown[]) => {}),
  hosts: 1,
  startOn: undefined as "box" | "mac" | undefined,
  permission: "edits" as "safe" | "edits" | "auto",
  confirm: vi.fn(async (_request: unknown) => true),
  may: true,
  load: vi.fn(async (..._args: unknown[]) => {}),
  globalPermission: "edits" as "safe" | "edits" | "auto",
  unheard: [] as string[],
  waiting: [] as string[],
  inheritedOut: false,
  inheritedFails: false,
  keeper: false,
  absent: false,
  stale: false,
  stalePlaces: [] as string[],
  placePermission: "edits" as "safe" | "edits" | "auto",
  links: null as { id: string; name: string }[] | null,
  inheritedReads: 0,
  plansFailed: false,
  plansRetry: vi.fn(),
  computers: [] as { id: string; name: string; platform: string; online: boolean }[],
  hostSettings: { order: [] as string[], releaseMac: null as string | null },
  defaultOrder: undefined as string[] | undefined,
  hostsHome: undefined as { name: string; online: boolean } | undefined,
  hostsSet: vi.fn(async (_settings: unknown) => null as unknown),
}));
vi.mock("../../lib/settings/computerName", async (original) => {
  const real = await original<typeof import("../../lib/settings/computerName")>();
  const own = { name: "MacBook Pro", own: true };
  return {
    ...real,
    useComputerName: () => own,
    useComputerNames: () => (id: string, said?: string | null) => (id === "local" ? own : { name: said ?? "The box", own: false }),
    useReadFailWords: () => (error: string) => real.readFailWords(error, own),
  };
});
vi.mock("../../lib/linkMay", async (original) => ({ ...(await original<typeof import("../../lib/linkMay")>()), useLinkMay: () => state.may }));
vi.mock("../../lib/tcserver/plans", () => ({
  usePlanSettingsError: () => (state.plansFailed ? { error: "The computer did not answer", retry: state.plansRetry } : null),
}));

vi.mock("../../components/choice-select", async () => await import("../../components/choice-select-body"));
vi.mock("../../chrome/PlanSettingsFields", () => ({ PlanSettingsEditor: () => <section aria-label="Builds from plans" /> }));
vi.mock("../../chrome/ConfirmDialog", async (original) => ({
  ...(await original<typeof import("../../chrome/ConfirmDialog")>()),
  confirmAction: (request: unknown) => state.confirm(request),
}));
const link = vi.hoisted(() => ({
  environmentId: "local",
  connected: true,
  onOpen: () => () => {},
  // The order of computers (`hosts.get`, `hosts.set`); every other call is the stores' own, mocked below.
  request: async (method: string, params: { settings?: unknown }) =>
    method === "hosts.get"
      ? { settings: state.hostSettings, overridden: false, computers: state.computers, defaultOrder: state.defaultOrder, ...(state.hostsHome ? { home: state.hostsHome } : {}) }
      : method === "hosts.set"
        ? state.hostsSet(params.settings)
        : Promise.reject(new Error(`unexpected ${method}`)),
}));
vi.mock("../../lib/connection", () => ({ registry: {
    primary: () => link,
    primaryEnvironmentId: "local",
    linkOf: (id: string) => ({ ...link, environmentId: id }),
    environments: () => state.links ?? (state.keeper ? [{ id: "env_box", name: "The box" }] : []),
  },
}));
// Use New threads' own fresh read of the set a place would follow.
vi.mock("../../lib/connection/openRead", async (original) => ({
  ...(await original<typeof import("../../lib/connection/openRead")>()),
  withDeadline: <T,>(p: Promise<T>) => p,
  readWhenOpen: (asked: { environmentId: string }) => {
    state.inheritedReads += 1;
    if (state.inheritedOut) return new Promise(() => {});
    if (state.inheritedFails) return Promise.reject(new Error("The computer did not answer"));
    // With a keeper, this Mac answers its own copy and names the box; the box answers the set it keeps.
    if (state.keeper && asked.environmentId === "env_box") return Promise.resolve({ defaults: { provider: "claude", model: "", reasoning: "medium", permission: "auto" }, overridden: true });
    const home = state.keeper ? { home: { name: "The box", online: true } } : {};
    return Promise.resolve({ defaults: { provider: "claude", model: "", reasoning: "medium", permission: state.globalPermission }, overridden: true, ...home });
  },
}));
vi.mock("../../lib/connection/status", () => ({
  useEnvironments: () => Array.from({ length: state.hosts }, (_, i) => ({ id: i ? `env_${i}` : "local", name: i ? "box" : "This Mac" })),
}));
vi.mock("../../lib/sounds", () => ({ playCue: () => {} }));
vi.mock("../../lib/tcserver/defaults", async (original) => ({
  ...(await original<typeof import("../../lib/tcserver/defaults")>()),
  modelForDefaults: () => ({ id: "m", name: "Opus 5.5" }),
  effortLadder: () => state.ladder,
  normalizeDefaults: (d: unknown) => d,
  providerOptions: () => [
    { value: "claude", label: "Claude Code" },
    { value: "codex", label: "Codex" },
  ],
  modelOptions: () => [{ value: "opus", label: "Opus" }],
  storedModelId: (d: { model: string }) => d.model,
}));
const defaultsOf = () => ({ provider: "claude", model: "", reasoning: "medium", permission: state.permission, ...(state.startOn ? { startOn: state.startOn } : {}) });
vi.mock("../../lib/tcserver/workspaces", () => ({
  scopeKey: (env: string, id: string) => `${env}:${id}`,
  useThreadDefaults: (_env: string, id: string | null) =>
    state.failed || (state.absent && id !== null) ? undefined : { defaults: defaultsOf(), overridden: id === null ? state.overridden : state.overriding.has(id), home: state.home },
  useThreadDefaultsError: () => (state.failed ? { error: "The computer did not answer", retry: state.retry } : null),
  useThreadDefaultsStale: (_env: string, id: string | null) =>
    state.stale || (id !== null && state.stalePlaces.includes(id)) ? { error: "The computer did not answer", retry: state.retry } : null,
  useWorkspaceCatalog: () => ({
    workspaces: state.workspaces,
    defaults: new Map(state.workspaces.filter((w) => !state.unheard.includes(w.id) && !state.waiting.includes(w.id)).map((w) => [`local:${w.id}`, { overridden: state.overriding.has(w.id) }] as const)),
    defaultsErrors: new Map(state.unheard.map((id) => [`local:${id}`, "The computer did not answer"] as const)),
    defaultsStale: new Map(state.stalePlaces.map((id) => [`local:${id}`, "The computer did not answer"] as const)),
  }),
  workspaceStore: {
    saveDefaults: (...args: unknown[]) => state.save(...args),
    loadDefaults: (...args: unknown[]) => state.load(...args),
    defaultsAt: (_env: string, id: string | null) => ({
      defaults: id === null ? { ...defaultsOf(), permission: state.globalPermission } : { ...defaultsOf(), permission: state.placePermission },
      overridden: id === null ? state.overridden : state.overriding.has(id),
    }),
  },
}));

const { ThreadDefaultsPage } = await import("./ThreadDefaults");
const { ThreadDefaultsDialog, ThreadDefaultsEditor, resetDefaultsEditingForTests } = await import("../../chrome/ThreadDefaultsDialog");
const { usePageHome, resetPageHomesForTests } = await import("../../lib/settings/pageHome");
const { StartSetRow } = await import("./parts/StartSetRow");

const flush = () => act(async () => {});
/** Past the 150 ms a hold waits before it is drawn (`useHeldLook`). */
const pastHoldLook = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 170)));
async function pick(field: string, option: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole("combobox", { name: field }));
  });
  // The select's popup is a lazy chunk (components/lazy-select.tsx): its first import is cold, past 1 s on a loaded box.
  const item = await screen.findByRole("option", { name: option }, { timeout: 15_000 });
  await act(async () => {
    fireEvent.pointerDown(item, { pointerType: "mouse" });
    fireEvent.click(item);
  });
}
const ALPHA = { id: "w1", name: "Alpha", environmentId: "local" } as never;

beforeEach(() => {
  resetDefaultsEditingForTests();
  state.failed = false;
  state.retry.mockClear();
  state.ladder = ["low", "medium", "high"];
  state.overridden = false;
  state.home = undefined;
  state.workspaces = [];
  state.overriding = new Set();
  state.save.mockReset();
  state.save.mockImplementation(async () => {});
  state.hosts = 1;
  state.startOn = undefined;
  state.permission = "edits";
  state.confirm.mockReset();
  state.confirm.mockImplementation(async () => true);
  resetPageHomesForTests();
  state.plansFailed = false;
  state.may = true;
  state.defaultOrder = undefined;
  state.hostsHome = undefined;
  state.globalPermission = "edits";
  state.unheard = [];
  state.waiting = [];
  state.inheritedOut = false;
  state.inheritedFails = false;
  state.keeper = false;
  state.absent = false;
  state.stale = false;
  state.stalePlaces = [];
  state.placePermission = "edits";
  state.links = null;
  state.load.mockReset();
  state.load.mockImplementation(async () => {});
  state.inheritedReads = 0;
  state.load.mockClear();
  state.plansRetry.mockClear();
  state.computers = [];
  state.hostSettings = { order: [], releaseMac: null };
  state.hostsSet.mockReset();
  state.hostsSet.mockImplementation(async () => null);
});
afterEach(cleanup);

// The select body is a lazy chunk: loaded here, so its cold first import (it passed 15 s under the full suite on 2026-12-07) is no test's wait.
beforeAll(() => selectChunk.load(), 60_000);

describe("New threads: Start with", () => {
  it("draws Agent app, Model, Effort and Access under one heading, Access with its level's line", () => {
    render(<ThreadDefaultsPage />);
    expect(screen.getByRole("heading", { name: "Start with" })).toBeTruthy();
    for (const name of ["Agent app", "Model", "Effort", "Access"]) expect(screen.getByRole("combobox", { name })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Model" }).textContent).toContain("Default");
    expect(screen.getByText("Asks before anything but edits")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Builds from plans" })).toBeTruthy();
  });

  it("drops Effort for a model without a ladder", () => {
    state.ladder = [];
    render(<ThreadDefaultsPage />);
    expect(screen.queryByRole("combobox", { name: "Effort" })).toBeNull();
  });

  it("saves a pick at once, with the row's Saved mark", async () => {
    render(<ThreadDefaultsPage />);
    await pick("Agent app", "Codex");
    expect(state.save).toHaveBeenCalledWith("local", null, expect.objectContaining({ provider: "codex", model: "" }));
    const row = document.querySelector("[data-setting='defaults.app']") as HTMLElement;
    expect(row.textContent).toContain("Saved");
  });

  it("puts a refused pick back and says why under its row", async () => {
    state.save.mockImplementation(async () => {
      throw new Error("refused: thread defaults live on box; it is offline");
    });
    render(<ThreadDefaultsPage />);
    await pick("Effort", "High");
    expect(screen.getByRole("combobox", { name: "Effort" }).textContent).toContain("Medium");
    const row = document.querySelector("[data-setting='defaults.effort']") as HTMLElement;
    expect(row.textContent).toContain("Thread defaults live on box; it is offline");
  });

  it("asks before Full access becomes the default, and keeps the old level on Cancel", async () => {
    state.confirm.mockImplementation(async () => false);
    render(<ThreadDefaultsPage />);
    await pick("Access", "Full access");
    expect(state.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: "Start new threads with full access", action: "Use full access" }));
    expect(state.save).not.toHaveBeenCalled();
    state.confirm.mockImplementation(async () => true);
    await pick("Access", "Full access");
    expect(state.save).toHaveBeenCalledWith("local", null, expect.objectContaining({ permission: "auto" }));
  });

  it("does not ask for a lower level", async () => {
    render(<ThreadDefaultsPage />);
    await pick("Access", "Supervised");
    expect(state.confirm).not.toHaveBeenCalled();
    expect(state.save).toHaveBeenCalledWith("local", null, expect.objectContaining({ permission: "safe" }));
  });

  it("holds every control while the box that keeps the set is offline", () => {
    state.home = { name: "The box", online: false };
    render(<ThreadDefaultsPage />);
    for (const name of ["Agent app", "Model", "Access"]) expect((screen.getByRole("combobox", { name }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("tells the page's line where the set is kept, once the computer has said", async () => {
    let seen: unknown = "unread";
    function Probe() {
      seen = usePageHome("defaults");
      return null;
    }
    state.home = { name: "The box", online: true };
    render(
      <>
        <ThreadDefaultsPage />
        <Probe />
      </>,
    );
    await flush();
    expect(seen).toEqual({ name: "The box", online: true });
  });

  it("asks Linked projects start on only with a second computer, the box first", async () => {
    const { unmount } = render(<ThreadDefaultsPage />);
    expect(screen.queryByRole("combobox", { name: "Linked projects start on" })).toBeNull();
    unmount();
    state.hosts = 2;
    render(<ThreadDefaultsPage />);
    expect(screen.getByRole("combobox", { name: "Linked projects start on" }).textContent).toContain("The box");
    await pick("Linked projects start on", "The Mac");
    expect(state.save).toHaveBeenCalledWith("local", null, expect.objectContaining({ startOn: "mac" }));
  });

  it("offers Docket's defaults only while a set is stored, last in Start with, and asks first", async () => {
    const { unmount } = render(<ThreadDefaultsPage />);
    expect(document.querySelector("[data-setting='defaults.reset']")).toBeNull();
    unmount();
    state.overridden = true;
    render(<ThreadDefaultsPage />);
    const section = screen.getByRole("region", { name: "Start with" });
    const rows = section.querySelectorAll("[data-slot=page-row]");
    expect(rows[rows.length - 1]!.getAttribute("data-setting")).toBe("defaults.reset");
    // No act on the heading line.
    expect(section.querySelector("h2")!.parentElement!.querySelector("button")).toBeNull();
    await act(async () => {
      fireEvent.click(within(rows[rows.length - 1] as HTMLElement).getByRole("button", { name: "Use…" }));
    });
    expect(state.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: "Use Docket's defaults" }));
    expect(state.save).toHaveBeenCalledWith("local", null, null);
  });

  it("ends the skeleton when the computer does not answer: the error and Retry, no made-up set", () => {
    state.failed = true;
    render(<ThreadDefaultsPage />);
    expect(screen.queryByRole("combobox", { name: "Agent app" })).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe("This Mac did not answer.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(state.retry).toHaveBeenCalledOnce();
  });

  it("says a failure once, naming the computer, and draws no line under Start with", () => {
    state.failed = true;
    state.plansFailed = true;
    render(<ThreadDefaultsPage />);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert").textContent).toBe("This Mac did not answer.");
    expect(screen.queryByText(/without a set of its own/)).toBeNull();
  });

  it("has no settings.json hooks switch any more", () => {
    render(<ThreadDefaultsPage />);
    expect(screen.queryByRole("switch", { name: "settings.json hooks" })).toBeNull();
  });
});

describe("Different in N places", () => {
  it("names the places with their own set and lists them in a dialog, each with Use New threads", async () => {
    state.workspaces = [
      { id: "w1", name: "Purdue Esports", environmentId: "local" },
      { id: "w2", name: "CosmicPrisons", environmentId: "local" },
      { id: "w3", name: "temp-code", environmentId: "local" },
    ];
    state.overriding = new Set(["w1", "w2"]);
    render(<ThreadDefaultsPage />);
    const row = document.querySelector("[data-setting='defaults.different']") as HTMLElement;
    expect(row.textContent).toContain("Different in 2 places");
    expect(row.textContent).toContain("CosmicPrisons, Purdue Esports");
    await act(async () => {
      fireEvent.click(within(row).getByRole("button", { name: "Different in 2 places" }));
    });
    const dialog = await screen.findByRole("dialog");
    expectModalShape(dialog, { cancel: false });
    expect(within(dialog).getAllByRole("button", { name: "Use New threads" })).toHaveLength(2);
    await act(async () => {
      fireEvent.click(within(dialog).getAllByRole("button", { name: "Use New threads" })[0]);
    });
    expect(state.save).toHaveBeenCalledWith("local", "w2", null);
  });

  it("stays open while a place it cleared is read again, the row holding no summary", async () => {
    state.workspaces = [{ id: "w1", name: "Purdue Esports", environmentId: "local" }];
    state.overriding = new Set(["w1"]);
    state.save.mockImplementation(async () => {
      state.waiting = ["w1"];
      state.absent = true;
    });
    const view = render(<ThreadDefaultsPage />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Different in 1 place" }));
    });
    const dialog = await screen.findByRole("dialog");
    await act(async () => {});
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Use New threads" }));
    });
    view.rerender(<ThreadDefaultsPage />);
    const open = screen.getByRole("dialog");
    expect(open.textContent).toContain("Purdue Esports");
    expect(open.textContent).not.toContain("Claude");
  });

  it("holds its shape while a place's set is still out, and gives no count", () => {
    state.workspaces = [
      { id: "w1", name: "Purdue Esports", environmentId: "local" },
      { id: "w2", name: "temp-code", environmentId: "local" },
    ];
    state.overriding = new Set(["w1"]);
    state.waiting = ["w2"];
    render(<ThreadDefaultsPage />);
    expect(document.querySelector("[data-setting='defaults.different']")).toBeNull();
    expect(screen.getByRole("region", { name: "Start with" }).querySelectorAll("[data-slot=page-row-skeleton]")).toHaveLength(1);
    // A place nobody has read (one a workspace push listed) has its set asked for, so the row never waits for ever.
    expect(state.load).toHaveBeenCalledWith("local", "w2");
  });

  it("says a floor and the places it has not heard from when a computer did not answer", () => {
    state.workspaces = [
      { id: "w1", name: "Purdue Esports", environmentId: "local" },
      { id: "w2", name: "temp-code", environmentId: "local" },
    ];
    state.overriding = new Set(["w1"]);
    state.unheard = ["w2"];
    render(<ThreadDefaultsPage />);
    const row = document.querySelector("[data-setting='defaults.different']") as HTMLElement;
    expect(row.textContent).toContain("Different in at least 1 place");
    expect(row.textContent).toContain("Not heard from temp-code");
    expect(screen.getByRole("alert").textContent).toBe("This Mac did not answer.");
  });

  it("is absent while every place follows New threads", () => {
    state.workspaces = [{ id: "w1", name: "Alpha", environmentId: "local" }];
    render(<ThreadDefaultsPage />);
    expect(document.querySelector("[data-setting='defaults.different']")).toBeNull();
  });
});

describe("A key that may read the set but not change it", () => {
  it("sees each value as words, no reset, and one line saying who can change them", () => {
    state.may = false;
    state.overridden = true;
    render(<ThreadDefaultsPage />);
    expect(screen.queryByRole("combobox")).toBeNull();
    const section = screen.getByRole("region", { name: "Start with" });
    expect(section.querySelector("[data-setting='defaults.app'] [data-value-words]")!.textContent).toBe("Claude Code");
    expect(section.querySelector("[data-setting='defaults.access'] [data-value-words]")!.textContent).toBe("Auto-accept edits");
    expect(document.querySelector("[data-setting='defaults.reset']")).toBeNull();
    expect(document.querySelectorAll("[data-managed]")).toHaveLength(1);
    // Who can change it is said first, above the first section, and a value in words is no larger than its title.
    const managed = document.querySelector("[data-managed]")!;
    expect(managed.compareDocumentPosition(document.querySelector("[data-setting]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.querySelector("[data-value-words]")!.className).toContain("text-xs");
  });

  it("is told who can change a place's set above its rows", async () => {
    state.may = false;
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    const managed = dialog.querySelector("[data-managed]")!;
    expect(managed.compareDocumentPosition(dialog.querySelector("[data-value-words]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("Use New threads", () => {
  it("checks Access with the computer that keeps the set, not this computer's copy", async () => {
    state.overriding = new Set(["w1"]);
    state.keeper = true;
    state.confirm.mockImplementation(async () => false);
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await act(async () => {});
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Use New threads" }));
    });
    // This Mac's copy says Auto-accept edits; the box keeps Full access, so it asks.
    expect(state.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: "Give Alpha Full access" }));
  });

  it("holds no guess once a place is cleared: its rows wait while the store reads it again, the dialog open", async () => {
    state.overriding = new Set(["w1"]);
    // The store drops the place's entry at the clear and reads it again (workspaces.ts `saveDefaults`).
    state.save.mockImplementation(async () => {
      state.absent = true;
    });
    const view = render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await act(async () => {});
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Use New threads" }));
    });
    expect(state.save).toHaveBeenCalledWith("local", "w1", null);
    view.rerender(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(within(screen.getByRole("dialog")).queryByRole("combobox")).toBeNull();
    expect(screen.getByRole("dialog").textContent).not.toContain("Same as New threads");
  });

  it("says a failed read after the clear, with Retry, in place of a set guessed from the old copy", async () => {
    state.overriding = new Set(["w1"]);
    state.save.mockImplementation(async () => {
      state.failed = true;
    });
    const view = render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await act(async () => {});
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Use New threads" }));
    });
    view.rerender(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    expect(within(dialog).getByRole("alert").textContent).toBe("This Mac did not answer.");
    expect(within(dialog).queryByRole("combobox")).toBeNull();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
    });
    expect(state.retry).toHaveBeenCalledOnce();
  });

  it("keeps a job's page row saying the failed read after the dialog closes, and the dialog open while it reads", async () => {
    state.overriding = new Set(["w1"]);
    state.save.mockImplementation(async () => {
      state.failed = true;
    });
    const row = () => <StartSetRow id="job.threads" workspace={ALPHA} whose="job" may />;
    const view = render(row());
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Change…" }));
    });
    const dialog = await screen.findByRole("dialog");
    await act(async () => {});
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Use New threads" }));
    });
    view.rerender(row());
    // The open dialog stays, now saying the failure.
    expect(screen.getByRole("dialog")).toBeTruthy();
    await act(async () => {
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Done" }));
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    // The page's row says the failure with Retry, never "Same as New threads" with a guessed set.
    expect(document.body.textContent).toContain("This Mac did not answer.");
    expect(document.body.textContent).not.toContain("Same as New threads");
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it.each([
    ["never linked", []],
    ["renamed here", [{ id: "env_box", name: "Linux box" }]],
    ["two of one name", [{ id: "env_box", name: "The box" }, { id: "env_box2", name: "The box" }]],
  ])("asks first, as if for Full access, when the keeper the store names is %s", async (_case, links) => {
    state.overriding = new Set(["w1"]);
    state.keeper = true;
    state.links = links;
    state.confirm.mockImplementation(async () => false);
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await act(async () => {});
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Use New threads" }));
    });
    // This Mac's copy says Auto-accept edits, but the box keeps the set and could not be asked.
    expect(state.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: "Use New threads for Alpha", body: expect.stringContaining("may start with Full access") }));
    expect(state.save).not.toHaveBeenCalled();
  });

  it("is offered only to a key that may write the place's set", async () => {
    state.overriding = new Set(["w1"]);
    state.may = false;
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("button", { name: "Use New threads" })).toBeNull();
  });

  it("asks first when it would give the place Full access, naming what it has today", async () => {
    state.overriding = new Set(["w1"]);
    state.globalPermission = "auto";
    // The set the place would follow, as its computer answered it.
    state.permission = "auto";
    state.confirm.mockImplementation(async () => false);
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await act(async () => {});
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Use New threads" }));
    });
    expect(state.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: "Give Alpha Full access", body: expect.stringContaining("Today they start with Auto-accept edits") }));
    expect(state.save).not.toHaveBeenCalled();
  });

  it("acts at once when the place keeps its Access or narrows it", async () => {
    state.overriding = new Set(["w1"]);
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await act(async () => {});
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Use New threads" }));
    });
    expect(state.confirm).not.toHaveBeenCalled();
    expect(state.save).toHaveBeenCalledWith("local", "w1", null);
  });
});

describe("Use New threads, before it knows what it would bring", () => {
  it("shows its computer's failure inside the dialog, with Retry, even with a set cached", async () => {
    state.overriding = new Set(["w1"]);
    state.inheritedFails = true;
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await act(async () => {});
    expect(within(dialog).queryByRole("button", { name: "Use New threads" })).toBeNull();
    expect(within(dialog).getByRole("alert").textContent).toBe("This Mac did not answer.");
    state.inheritedFails = false;
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
    });
    await act(async () => {});
    expect(within(dialog).getByRole("button", { name: "Use New threads" })).toBeTruthy();
  });

  it("keeps the failure said while his Retry's read is out, its Retry spinning and focused, never bones (R3-O1)", async () => {
    state.overriding = new Set(["w1"]);
    state.inheritedFails = true;
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await act(async () => {});
    state.inheritedFails = false;
    state.inheritedOut = true;
    const retry = within(dialog).getByRole("button", { name: "Retry" });
    retry.focus();
    await act(async () => {
      fireEvent.click(retry);
    });
    expect(within(dialog).getByRole("alert").textContent).toBe("This Mac did not answer.");
    expect(retry.querySelector("[data-slot=busy-label][data-busy]")).not.toBeNull();
    expect(document.activeElement).toBe(retry);
    expect(dialog.querySelector("[data-skeleton-control]")).toBeNull();
    state.inheritedOut = false;
  });

  it("checks Full access again on the answer at the press", async () => {
    state.overriding = new Set(["w1"]);
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await act(async () => {});
    // New threads turned Full access after the dialog read it.
    state.globalPermission = "auto";
    state.confirm.mockImplementation(async () => false);
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Use New threads" }));
    });
    expect(state.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: "Give Alpha Full access" }));
    expect(state.save).not.toHaveBeenCalled();
  });

  it("is its own button drawn as bones, held and with no press, while the set the place would follow is out", async () => {
    state.overriding = new Set(["w1"]);
    state.inheritedOut = true;
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("button", { name: "Use New threads" })).toBeNull();
    const bone = dialog.querySelector<HTMLButtonElement>("[data-region][data-bones] [skullet-loading] button[data-skeleton-control]")!;
    expect(bone.textContent).toBe("Use New threads");
    expect(bone.disabled).toBe(true);
  });
});

describe("A place's own set: the dialog", () => {
  it("is New threads for the place: its rows save as they change, Done closes", async () => {
    const onClose = vi.fn();
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={onClose} />);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "New threads" })).toBeTruthy();
    expect(dialog.textContent).toContain("Alpha");
    expect(dialog.textContent).toContain("Same as New threads");
    expect(within(dialog).queryByRole("combobox", { name: "Linked projects start on" })).toBeNull();
    expectModalShape(dialog, { cancel: false });
    await pick("Model", "Opus");
    expect(state.save).toHaveBeenCalledWith("local", "w1", expect.objectContaining({ model: "opus" }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("puts Use New threads at the footer's start while the place keeps a set, and it clears the set", async () => {
    state.overriding = new Set(["w1"]);
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await act(async () => {});
    const start = dialog.querySelector('[data-slot="dialog-footer"] [data-footer-start]') as HTMLElement;
    await act(async () => {
      fireEvent.click(within(start).getByRole("button", { name: "Use New threads" }));
    });
    expect(state.save).toHaveBeenCalledWith("local", "w1", null);
  });

  it("waits in its own rows' shape: field rows with no rule, Access with its line, so the dialog keeps its height when the set lands", async () => {
    state.absent = true;
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    const bones = [...dialog.querySelectorAll<HTMLElement>("[data-slot=field-bone]")];
    expect(bones.map((row) => row.querySelector("[data-slot=item-title]")!.textContent)).toEqual(["Agent app", "Model", "Effort", "Access"]);
    // A `FieldRow`'s box: 9px over and under (its 8px and its border's 1px), no hairline, the rows touching as the dialog lays them.
    for (const row of bones) expect(row.className).toContain("py-[9px]");
    expect(bones[3].querySelector("[data-slot=item-description]")).not.toBeNull();
    expect(bones[0].parentElement!.className.split(/\s+/)).toContain("gap-0");
    for (const el of bones[0].closest("[role=status]")!.querySelectorAll("*")) {
      for (const rule of ["border-t", "border-b", "divide-y"]) expect(el.classList.contains(rule)).toBe(false);
    }
  });

  it("hangs Use New threads on the body's text edge: its padding outside it, its word at its start", async () => {
    state.overriding = new Set(["w1"]);
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await act(async () => {});
    const press = within(dialog).getByRole("button", { name: "Use New threads" });
    expect(press.closest<HTMLElement>("[data-region]")!.className.split(/\s+/)).toContain("-ms-2.5");
    expect(press.querySelector("[data-slot=busy-label] .justify-start")).not.toBeNull();
  });

  it("says so in the rows' place when the computer never answers, naming it, with its Retry", async () => {
    state.failed = true;
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("alert").textContent).toBe("This Mac did not answer.");
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
    });
    expect(state.retry).toHaveBeenCalledOnce();
  });

  it("keeps the page editor for a workspace working until its page opens the dialog", () => {
    state.workspaces = [{ id: "w1", name: "Alpha", environmentId: "local" }];
    render(<ThreadDefaultsEditor workspaceId="w1" />);
    expect(screen.getByRole("heading", { name: "New threads" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Agent app" })).toBeTruthy();
  });
});

describe("A refresh that failed over a held set", () => {
  it("keeps New threads' rows, marked as last read, under the failure and its Retry", async () => {
    state.stale = true;
    render(<ThreadDefaultsPage />);
    expect(screen.getByRole("combobox", { name: "Model" })).toBeTruthy();
    expect(document.querySelector("[data-last-read]")!.textContent).toBe("As last read.");
    expect(screen.getByRole("alert").textContent).toBe("This Mac did not answer.");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    });
    expect(state.retry).toHaveBeenCalled();
  });

  it("marks a place's dialog the same way", async () => {
    state.stale = true;
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("combobox", { name: "Model" })).toBeTruthy();
    expect(dialog.querySelector("[data-last-read]")!.textContent).toBe("As last read.");
    expect(within(dialog).getByRole("alert").textContent).toBe("This Mac did not answer.");
    expect(within(dialog).getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("keeps a job's or a workspace's summary, saying it is as last read, with Retry", async () => {
    state.stale = true;
    render(<StartSetRow id="ws.threads" workspace={ALPHA} whose="workspace" may />);
    expect(document.querySelector("[data-setting='ws.threads']")!.textContent).toContain("Same as New threads: ");
    expect(document.querySelector("[data-setting='ws.threads']")!.textContent).toContain("(as last read)");
    expect(screen.getByRole("alert").textContent).toBe("This Mac did not answer.");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    });
    expect(state.retry).toHaveBeenCalled();
  });

  it("says nothing of the kind while the refresh is fine", () => {
    render(<StartSetRow id="ws.threads" workspace={ALPHA} whose="workspace" may />);
    expect(document.body.textContent).not.toContain("as last read");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("A set shown as last read takes no change until a fresh read answers", () => {
  it("holds New threads' controls and Docket's defaults while the values and Retry stay", () => {
    state.stale = true;
    state.overridden = true;
    render(<ThreadDefaultsPage />);
    for (const name of ["Agent app", "Model", "Access"]) expect((screen.getByRole("combobox", { name }) as HTMLButtonElement).disabled).toBe(true);
    expect(document.querySelector("[data-setting='defaults.reset']")).toBeNull();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("holds a place's dialog, opened to look and retry, with Use New threads held too", async () => {
    state.stale = true;
    state.overriding = new Set(["w1"]);
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await act(async () => {});
    expect((within(dialog).getByRole("combobox", { name: "Model" }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(dialog).getByRole("button", { name: "Use New threads" }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(dialog).getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("sends only the chosen change, onto the newest set held, so a newer Access is not written over", async () => {
    // Shown: Auto-accept edits. Saved since, and now held: Ask first.
    state.globalPermission = "safe";
    render(<ThreadDefaultsPage />);
    await pick("Model", "Opus");
    expect(state.save).toHaveBeenCalledWith("local", null, expect.objectContaining({ model: "opus", permission: "safe" }));
  });
});

describe("Different in N places, when a place's refresh failed", () => {
  it("counts only confirmed places, names the last-read ones once in the row, marks each in the list, with Retry", async () => {
    state.workspaces = [
      { id: "w1", name: "Purdue Esports", environmentId: "local" },
      { id: "w2", name: "CosmicPrisons", environmentId: "local" },
    ];
    state.overriding = new Set(["w1", "w2"]);
    state.stalePlaces = ["w2"];
    render(<ThreadDefaultsPage />);
    const row = document.querySelector("[data-setting='defaults.different']") as HTMLElement;
    expect(row.textContent).toContain("Different in 1 confirmed place");
    expect(row.textContent).toContain("Purdue Esports. As last read: CosmicPrisons");
    expect(row.textContent).not.toContain("(as last read)");
    expect(screen.getByRole("alert").textContent).toBe("This Mac did not answer.");
    await act(async () => {
      fireEvent.click(within(row).getByRole("button", { name: "Different in 1 confirmed place" }));
    });
    const dialog = await screen.findByRole("dialog");
    await act(async () => {});
    expect(dialog.textContent).toContain("(as last read)");
    const presses = within(dialog).getAllByRole("button", { name: "Use New threads" }) as HTMLButtonElement[];
    // CosmicPrisons first, by name: its press is held; Purdue Esports' is not.
    expect(presses.map((b) => b.disabled)).toEqual([true, false]);
  });
});

describe("onLatest", () => {
  it("lays only the changed fields on the newest set", async () => {
    const { onLatest } = await import("../../chrome/ThreadDefaultsDialog");
    const shown = { provider: "claude", model: "", reasoning: "medium", permission: "auto" } as never;
    const chosen = { provider: "claude", model: "", reasoning: "high", permission: "auto" } as never;
    const latest = { provider: "claude", model: "", reasoning: "medium", permission: "safe" } as never;
    expect(onLatest(chosen, shown, latest)).toEqual({ provider: "claude", model: "", reasoning: "high", permission: "safe" });
    expect(onLatest(chosen, shown, undefined)).toBe(chosen);
  });
});

describe("Two edits to one set before the first answers", () => {
  /** The first save waits for `answer()` (or `refuse()`); the store then holds what it sent, as `saveDefaults` does. */
  function holdFirstSave(confirm: (sent: { permission: "safe" | "edits" | "auto" } | null) => void) {
    let answer!: () => void;
    let refuse!: () => void;
    let calls = 0;
    state.save.mockImplementation(async (...args: unknown[]) => {
      calls += 1;
      const sent = args[2] as { permission: "safe" | "edits" | "auto" } | null;
      if (calls === 1)
        await new Promise<void>((resolve, reject) => {
          answer = resolve;
          refuse = () => reject(new Error("refused: the box said no"));
        });
      confirm(sent);
    });
    return { answer: () => act(async () => answer()), refuse: () => act(async () => refuse()) };
  }
  const isHeld = (name: string, within_: HTMLElement = document.body) => (within(within_).getByRole("combobox", { name }) as HTMLButtonElement).disabled;

  it("on New threads, refuses a second pick at once but draws nothing held until 150 ms, then lays the next on what the first confirmed", async () => {
    state.permission = "auto";
    state.globalPermission = "auto";
    const first = holdFirstSave((sent) => sent && (state.globalPermission = sent.permission));
    render(<ThreadDefaultsPage />);
    await pick("Access", "Auto-accept edits");
    // 0 ms: the pick shows, nothing is drawn held, and a second pick is refused.
    expect(screen.getByRole("combobox", { name: "Access" }).textContent).toContain("Auto-accept edits");
    for (const name of ["Agent app", "Model", "Effort", "Access"]) expect(isHeld(name)).toBe(false);
    await pick("Effort", "High");
    expect(state.save).toHaveBeenCalledTimes(1);
    // 150 ms: drawn held.
    await pastHoldLook();
    for (const name of ["Agent app", "Model", "Effort", "Access"]) expect(isHeld(name)).toBe(true);
    await first.answer();
    await flush();
    expect(isHeld("Effort")).toBe(false);
    await pick("Effort", "High");
    expect(state.save).toHaveBeenCalledTimes(2);
    expect(state.save.mock.calls[1]![2]).toEqual(expect.objectContaining({ permission: "edits", reasoning: "high" }));
  });

  it("in a place's dialog (Change… from a job's or a workspace's page), the same", async () => {
    state.permission = "auto";
    state.placePermission = "auto";
    const first = holdFirstSave((sent) => sent && (state.placePermission = sent.permission));
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await act(async () => {});
    await pick("Access", "Auto-accept edits");
    expect(isHeld("Effort", dialog)).toBe(false);
    await pick("Effort", "High");
    expect(state.save).toHaveBeenCalledTimes(1);
    await pastHoldLook();
    expect(isHeld("Effort", dialog)).toBe(true);
    await first.answer();
    await flush();
    await pick("Effort", "High");
    expect(state.save.mock.calls[1]![1]).toBe("w1");
    expect(state.save.mock.calls[1]![2]).toEqual(expect.objectContaining({ permission: "edits", reasoning: "high" }));
  });

  it("rolls back only the refused pick, and frees the controls with their confirmed values", async () => {
    state.permission = "auto";
    const first = holdFirstSave(() => {});
    render(<ThreadDefaultsPage />);
    await pick("Access", "Auto-accept edits");
    await first.refuse();
    await flush();
    expect(screen.getByRole("combobox", { name: "Access" }).textContent).toContain("Full access");
    expect(screen.getByRole("combobox", { name: "Effort" }).textContent).toContain("Medium");
    expect(isHeld("Effort")).toBe(false);
    expect(state.save).toHaveBeenCalledTimes(1);
  });

  it("refuses Docket's defaults while a pick's save is out, drawn held after 150 ms", async () => {
    state.overridden = true;
    const first = holdFirstSave(() => {});
    render(<ThreadDefaultsPage />);
    await pick("Effort", "High");
    const use = () => within(document.querySelector("[data-setting='defaults.reset']") as HTMLElement).getByRole("button", { name: "Use…" }) as HTMLButtonElement;
    expect(use().disabled).toBe(false);
    await act(async () => {
      fireEvent.click(use());
    });
    expect(state.confirm).not.toHaveBeenCalled();
    await pastHoldLook();
    expect(use().disabled).toBe(true);
    await first.answer();
  });

  it("holds every pick through Use New threads' clear, and the rows wait for the re-read, so no old Access is written back", async () => {
    state.overriding = new Set(["w1"]);
    // The clear waits; once it answers the store drops the place until it is read again.
    const first = holdFirstSave(() => (state.absent = true));
    const view = render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await act(async () => {});
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Use New threads" }));
    });
    expect(state.save).toHaveBeenCalledWith("local", "w1", null);
    await pick("Effort", "High");
    expect(state.save).toHaveBeenCalledTimes(1);
    await pastHoldLook();
    for (const name of ["Agent app", "Model", "Effort", "Access"]) expect(isHeld(name, dialog)).toBe(true);
    await first.answer();
    view.rerender(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    // Cleared and not yet read again: bones, nothing to pick.
    expect(within(screen.getByRole("dialog")).queryByRole("combobox")).toBeNull();
    expect(state.save).toHaveBeenCalledTimes(1);
  });

  it("holds the set from Use New threads' press, through its check, before any write: a pick or a second press is refused", async () => {
    state.overriding = new Set(["w1"]);
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await act(async () => {});
    // The press's own read of the set it would bring waits.
    state.inheritedOut = true;
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Use New threads" }));
    });
    await pick("Effort", "High");
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Use New threads" }));
    });
    expect(state.inheritedReads).toBe(2);
    expect(state.save).not.toHaveBeenCalled();
    await pastHoldLook();
    expect(isHeld("Effort", dialog)).toBe(true);
    expect((within(dialog).getByRole("button", { name: "Use New threads" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("holds the set from the press through the Full access confirm: a pick then is refused", async () => {
    state.overriding = new Set(["w1"]);
    state.globalPermission = "auto";
    let decide!: (ok: boolean) => void;
    state.confirm.mockImplementation(() => new Promise<boolean>((resolve) => (decide = resolve)));
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await act(async () => {});
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Use New threads" }));
    });
    await flush();
    expect(state.confirm).toHaveBeenCalledTimes(1);
    await pick("Effort", "High");
    expect(state.save).not.toHaveBeenCalled();
    await act(async () => decide(false));
    await pick("Effort", "High");
    expect(state.save).toHaveBeenCalledTimes(1);
  });
});

describe("The rest of a set's interleavings", () => {
  it("refuses Use New threads while a pick's save is out in a place's dialog, drawn held after 150 ms", async () => {
    state.overriding = new Set(["w1"]);
    let answerSave!: () => void;
    state.save.mockImplementationOnce(() => new Promise<void>((resolve) => (answerSave = resolve)));
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await act(async () => {});
    await pick("Effort", "High");
    const press = () => within(dialog).getByRole("button", { name: "Use New threads" }) as HTMLButtonElement;
    expect(press().disabled).toBe(false);
    const readsBefore = state.inheritedReads;
    await act(async () => {
      fireEvent.click(press());
    });
    expect(state.inheritedReads).toBe(readsBefore);
    await pastHoldLook();
    expect(press().disabled).toBe(true);
    await act(async () => answerSave());
    await flush();
    expect(press().disabled).toBe(false);
  });

  it("keeps the place's set and says why when Use New threads' clear is refused, its controls freed", async () => {
    state.overriding = new Set(["w1"]);
    state.save.mockImplementationOnce(async () => {
      throw new Error("refused: orchestration rules and thread defaults live on The box; it is offline");
    });
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await act(async () => {});
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Use New threads" }));
    });
    await flush();
    expect(dialog.textContent).toContain("it is offline");
    expect((within(dialog).getByRole("combobox", { name: "Effort" }) as HTMLButtonElement).disabled).toBe(false);
    expect(within(dialog).getByRole("button", { name: "Use New threads" })).toBeTruthy();
  });

  it("frees a last-read set's controls once Retry's read answers", () => {
    state.stale = true;
    const view = render(<ThreadDefaultsPage />);
    expect((screen.getByRole("combobox", { name: "Effort" }) as HTMLButtonElement).disabled).toBe(true);
    state.stale = false;
    view.rerender(<ThreadDefaultsPage />);
    expect((screen.getByRole("combobox", { name: "Effort" }) as HTMLButtonElement).disabled).toBe(false);
    expect(document.querySelector("[data-last-read]")).toBeNull();
  });
});

describe("Different in N places, with the section's own set and every place as last read", () => {
  it("leaves the count open and names the last read's places once, with no mark after each name", () => {
    state.stale = true;
    state.workspaces = [
      { id: "w1", name: "Purdue Esports", environmentId: "local" },
      { id: "w2", name: "temp-code", environmentId: "local" },
    ];
    state.overriding = new Set(["w1", "w2"]);
    state.stalePlaces = ["w1", "w2"];
    render(<ThreadDefaultsPage />);
    const row = document.querySelector("[data-setting='defaults.different']") as HTMLElement;
    expect(row.textContent).toContain("Different in places");
    expect(row.textContent).not.toMatch(/\d/);
    expect(row.textContent).toContain("As last read: Purdue Esports, temp-code");
    expect(row.textContent).not.toContain("(as last read)");
  });

  it("never makes a floor from last-read answers when a place was also never heard from", () => {
    state.workspaces = [
      { id: "w1", name: "Purdue Esports", environmentId: "local" },
      { id: "w2", name: "CosmicPrisons", environmentId: "local" },
      { id: "w3", name: "temp-code", environmentId: "local" },
    ];
    state.overriding = new Set(["w1", "w2"]);
    state.stalePlaces = ["w1", "w2"];
    state.unheard = ["w3"];
    render(<ThreadDefaultsPage />);
    const row = document.querySelector("[data-setting='defaults.different']") as HTMLElement;
    expect(row.textContent).toContain("Different in places");
    expect(row.textContent).not.toContain("at least");
    expect(row.textContent).toContain("As last read: CosmicPrisons, Purdue Esports. Not heard from temp-code");
  });

  it("draws no row, never \"at least 0\", when no place is known to differ and one was never heard from", () => {
    state.workspaces = [
      { id: "w1", name: "Purdue Esports", environmentId: "local" },
      { id: "w2", name: "temp-code", environmentId: "local" },
    ];
    state.unheard = ["w2"];
    render(<ThreadDefaultsPage />);
    expect(document.querySelector("[data-setting='defaults.different']")).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe("This Mac did not answer.");
  });

  it("keeps a floor only for places never heard from, never from last-read answers", () => {
    state.workspaces = [
      { id: "w1", name: "Purdue Esports", environmentId: "local" },
      { id: "w2", name: "CosmicPrisons", environmentId: "local" },
      { id: "w3", name: "temp-code", environmentId: "local" },
    ];
    state.overriding = new Set(["w1", "w2"]);
    state.stalePlaces = ["w2"];
    state.unheard = ["w3"];
    render(<ThreadDefaultsPage />);
    const row = document.querySelector("[data-setting='defaults.different']") as HTMLElement;
    expect(row.textContent).toContain("Different in at least 1 confirmed place");
    expect(row.textContent).toContain("Purdue Esports. As last read: CosmicPrisons. Not heard from temp-code");
  });
});

describe("Use New threads, held by computer and place", () => {
  const spinning = (button: HTMLElement) => button.querySelector("[data-slot=busy-label][data-busy]") !== null;

  it("keeps the hold when the dialog is closed during the check and opened again: a pick and a second press are refused", async () => {
    state.overriding = new Set(["w1"]);
    const first = render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    let dialog = await screen.findByRole("dialog");
    await act(async () => {});
    // The press's check waits.
    state.inheritedOut = true;
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Use New threads" }));
    });
    first.unmount();
    state.inheritedOut = false;
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    dialog = await screen.findByRole("dialog");
    await act(async () => {});
    await pick("Effort", "High");
    const reads = state.inheritedReads;
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Use New threads" }));
    });
    expect(state.inheritedReads).toBe(reads);
    expect(state.save).not.toHaveBeenCalled();
    expect(state.confirm).not.toHaveBeenCalled();
  });

  it("holds the place on a job's page too: Change… reopened during the check refuses a pick", async () => {
    state.overriding = new Set(["w1"]);
    const row = () => <StartSetRow id="job.threads" workspace={ALPHA} whose="job" may />;
    const view = render(row());
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Change…" }));
    });
    let dialog = await screen.findByRole("dialog");
    await act(async () => {});
    state.inheritedOut = true;
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Use New threads" }));
    });
    view.unmount();
    render(row());
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Change…" }));
    });
    dialog = await screen.findByRole("dialog");
    await act(async () => {});
    await pick("Effort", "High");
    expect(state.save).not.toHaveBeenCalled();
  });

  it("spins the pressed button from 150 ms of the press through its check, not before", async () => {
    state.overriding = new Set(["w1"]);
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await act(async () => {});
    state.inheritedOut = true;
    const press = within(dialog).getByRole("button", { name: "Use New threads" });
    await act(async () => {
      fireEvent.click(press);
    });
    expect(spinning(press)).toBe(false);
    await pastHoldLook();
    expect(spinning(within(dialog).getByRole("button", { name: "Use New threads" }))).toBe(true);
  });

  it("does not spin while the Full access confirm is open", async () => {
    state.overriding = new Set(["w1"]);
    state.globalPermission = "auto";
    let decide!: (ok: boolean) => void;
    state.confirm.mockImplementation(() => new Promise<boolean>((resolve) => (decide = resolve)));
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await act(async () => {});
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Use New threads" }));
    });
    await flush();
    expect(state.confirm).toHaveBeenCalledTimes(1);
    await pastHoldLook();
    expect(spinning(within(dialog).getByRole("button", { name: "Use New threads" }))).toBe(false);
    await act(async () => decide(false));
  });

  it("in the places dialog spins once, on the button, never also on the row's mark", async () => {
    state.workspaces = [{ id: "w1", name: "Purdue Esports", environmentId: "local" }];
    state.overriding = new Set(["w1"]);
    let answerClear!: () => void;
    state.save.mockImplementationOnce(() => new Promise<void>((resolve) => (answerClear = resolve)));
    render(<ThreadDefaultsPage />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Different in 1 place" }));
    });
    const dialog = await screen.findByRole("dialog");
    await act(async () => {});
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Use New threads" }));
    });
    await flush();
    await pastHoldLook();
    expect(within(dialog).queryAllByLabelText("Saving")).toHaveLength(0);
    expect(dialog.querySelectorAll("[data-slot=busy-label][data-busy]")).toHaveLength(1);
    await act(async () => answerClear());
  });

  it("after a close and reopen during a pick's save, a new pick waits for it and is laid on what it confirmed", async () => {
    state.permission = "auto";
    state.placePermission = "auto";
    let answerFirst!: () => void;
    let calls = 0;
    state.save.mockImplementation(async (...args: unknown[]) => {
      calls += 1;
      if (calls === 1) await new Promise<void>((resolve) => (answerFirst = resolve));
      state.placePermission = (args[2] as { permission: "safe" | "edits" | "auto" }).permission;
    });
    const first = render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    await screen.findByRole("dialog");
    await act(async () => {});
    await pick("Access", "Auto-accept edits");
    first.unmount();
    render(<ThreadDefaultsDialog workspace={ALPHA} onClose={vi.fn()} />);
    await screen.findByRole("dialog");
    await act(async () => {});
    await pick("Effort", "High");
    // Queued behind the first.
    expect(state.save).toHaveBeenCalledTimes(1);
    await act(async () => answerFirst());
    await flush();
    expect(state.save).toHaveBeenCalledTimes(2);
    expect(state.save.mock.calls[1]![2]).toEqual(expect.objectContaining({ permission: "edits", reasoning: "high" }));
  });
});

describe("Computers: the order and the release Mac", () => {
  const TWO = [
    { id: "env_mac", name: "MacBook Pro", platform: "darwin", online: true },
    { id: "env_box", name: "The box", platform: "linux", online: true },
    { id: "env_mini", name: "Mac mini", platform: "darwin", online: false },
  ];

  it("draws nothing with one computer to order", async () => {
    state.computers = TWO.slice(0, 1);
    render(<ThreadDefaultsPage />);
    await flush();
    expect(screen.queryByRole("heading", { name: "Computers" })).toBeNull();
  });

  it("names the computers in his order and saves a release Mac picked from the Macs alone", async () => {
    state.computers = TWO;
    state.hostSettings = { order: ["env_box"], releaseMac: null };
    render(<ThreadDefaultsPage />);
    await screen.findByRole("heading", { name: "Computers" });
    // Placed first, the rest by name.
    expect(screen.getByText("The box, Mac mini, MacBook Pro")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Releases run on" }).textContent).toContain("Any Mac");
    await act(async () => {
      fireEvent.click(screen.getByRole("combobox", { name: "Releases run on" }));
    });
    const offered = (await screen.findAllByRole("option", {}, { timeout: 15_000 })).map((o) => o.textContent);
    expect(offered).toEqual(["Any Mac", "Mac mini", "MacBook Pro"]);
    await act(async () => {
      fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    });
    await pick("Releases run on", "Mac mini");
    await flush();
    expect(state.hostsSet).toHaveBeenCalledWith({ order: ["env_box"], releaseMac: "env_mini" });
  });

  it("Balance across my computers is on until he turns it off, and saves with the order kept", async () => {
    state.computers = TWO;
    state.hostSettings = { order: ["env_box"], releaseMac: null };
    render(<ThreadDefaultsPage />);
    const balance = await screen.findByRole("switch", { name: "Balance across my computers" });
    expect(balance.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("A batch's builds and research start on the first computer with room.")).toBeTruthy();
    await act(async () => {
      fireEvent.click(balance);
    });
    await flush();
    expect(state.hostsSet).toHaveBeenCalledWith({ order: ["env_box"], releaseMac: null, balance: false });
    expect(screen.getByRole("switch", { name: "Balance across my computers" }).getAttribute("aria-checked")).toBe("false");
  });

  it("a key that may not change the set reads Balance in words, with no switch", async () => {
    state.computers = TWO;
    state.may = false;
    state.hostSettings = { order: [], releaseMac: null };
    const { unmount } = render(<ThreadDefaultsPage />);
    const row = (await screen.findByText("Balance across my computers")).closest("[data-setting]") as HTMLElement;
    expect(within(row).getByText("On")).toBeTruthy();
    expect(within(row).queryByRole("switch")).toBeNull();
    unmount();
    state.hostSettings = { order: [], releaseMac: null, balance: false } as typeof state.hostSettings;
    render(<ThreadDefaultsPage />);
    const off = (await screen.findByText("Balance across my computers")).closest("[data-setting]") as HTMLElement;
    expect(within(off).getByText("Off")).toBeTruthy();
  });

  it("with no order of his own the row shows the order the app uses, not the names' order", async () => {
    state.computers = TWO;
    state.hostSettings = { order: [], releaseMac: null };
    state.defaultOrder = ["env_box", "env_mini"];
    render(<ThreadDefaultsPage />);
    await screen.findByRole("heading", { name: "Computers" });
    expect(screen.getByText("The box, Mac mini, MacBook Pro")).toBeTruthy();
  });

  it("a second change made while the first still saves is laid on it: Releases run on does not turn Balance back on", async () => {
    state.computers = TWO;
    state.hostSettings = { order: ["env_box"], releaseMac: null };
    // The first write stays out until the test lets it go: the second is made while it is in flight.
    let release!: () => void;
    state.hostsSet.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)));
    render(<ThreadDefaultsPage />);
    const balance = await screen.findByRole("switch", { name: "Balance across my computers" });
    await act(async () => {
      fireEvent.click(balance);
    });
    expect(state.hostsSet).toHaveBeenCalledTimes(1);
    await pick("Releases run on", "Mac mini");
    expect(state.hostsSet).toHaveBeenCalledTimes(2);
    await act(async () => {
      release();
    });
    await flush();
    // Balance went by its own switch alone; the release Mac's write leaves it out, so the host keeps it off.
    expect(state.hostsSet.mock.calls.map((c) => c[0])).toEqual([
      { order: ["env_box"], releaseMac: null, balance: false },
      { order: ["env_box"], releaseMac: "env_mini" },
    ]);
    expect(screen.getByRole("switch", { name: "Balance across my computers" }).getAttribute("aria-checked")).toBe("false");
  });

  it("holds the Balance switch while the box that keeps the set is out of reach", async () => {
    state.computers = TWO;
    state.hostSettings = { order: [], releaseMac: null };
    state.hostsHome = { name: "The box", online: false };
    render(<ThreadDefaultsPage />);
    const balance = await screen.findByRole("switch", { name: "Balance across my computers" });
    expect((balance as HTMLButtonElement).disabled).toBe(true);
  });

  it("a change the host refuses is dropped alone: the next change to another row neither sends it nor shows it", async () => {
    state.computers = TWO;
    state.hostSettings = { order: ["env_box"], releaseMac: null };
    state.hostsSet.mockImplementationOnce(async () => {
      throw new Error("refused: needs admin");
    });
    render(<ThreadDefaultsPage />);
    const balance = await screen.findByRole("switch", { name: "Balance across my computers" });
    await act(async () => {
      fireEvent.click(balance);
    });
    await flush();
    // Refused: the switch is back on, as the host still holds it.
    expect(screen.getByRole("switch", { name: "Balance across my computers" }).getAttribute("aria-checked")).toBe("true");
    await pick("Releases run on", "Mac mini");
    await flush();
    expect(state.hostsSet.mock.calls.at(-1)![0]).toEqual({ order: ["env_box"], releaseMac: "env_mini" });
    expect(screen.getByRole("switch", { name: "Balance across my computers" }).getAttribute("aria-checked")).toBe("true");
  });

  it("reads Balance as stored: off stays off", async () => {
    state.computers = TWO;
    state.hostSettings = { order: [], releaseMac: null, balance: false } as typeof state.hostSettings;
    render(<ThreadDefaultsPage />);
    expect((await screen.findByRole("switch", { name: "Balance across my computers" })).getAttribute("aria-checked")).toBe("false");
  });

  it("opens Order of computers and writes the order it saves", async () => {
    state.computers = TWO;
    render(<ThreadDefaultsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Change the order of computers" }));
    const dialog = await screen.findByRole("dialog", { name: "Order of computers" });
    const first = within(dialog).getAllByRole("listitem")[0]!;
    fireEvent.keyDown(first, { key: "ArrowDown", altKey: true });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });
    expect(state.hostsSet).toHaveBeenCalledWith({ order: ["env_mac", "env_mini", "env_box"], releaseMac: null });
    await waitFor(() => expect(screen.getByText("MacBook Pro, Mac mini, The box")).toBeTruthy());
  });

  it("shows a key that may not change them the words alone", async () => {
    state.computers = TWO;
    state.hostSettings = { order: [], releaseMac: "env_mac" };
    state.may = false;
    render(<ThreadDefaultsPage />);
    await screen.findByRole("heading", { name: "Computers" });
    expect(screen.queryByRole("button", { name: "Change the order of computers" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Releases run on" })).toBeNull();
    expect(screen.getByText("MacBook Pro")).toBeTruthy();
  });
});
