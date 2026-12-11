// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const update = vi.hoisted(() => ({ snapshot: { phase: "idle", currentVersion: "1.0.300" } as Record<string, unknown> }));
vi.mock("../../lib/updateStore", () => ({
  updateStore: { install: vi.fn(), check: vi.fn() },
  useUpdateSnapshot: () => update.snapshot,
}));
vi.mock("../chunks", () => ({ releaseNotesChunk: { intent: {} } }));
vi.mock("../../lib/native", async (original) => ({ ...(await original<typeof import("../../lib/native")>()), openUrl: vi.fn() }));
vi.mock("../../components/choice-select", async () => await import("../../components/choice-select-body"));

/** This window's computer: its quick-update settings. */
const host = vi.hoisted(() => ({
  code: { host: "env_box", hosts: [{ id: "env_box", name: "The box" }], cannot: null } as Record<string, unknown>,
  refuse: null as string | null,
  read: "answers" as "answers" | "pending" | "refused",
  calls: [] as { method: string; params: unknown }[],
  deploy: null as Record<string, unknown> | null,
  /** The deploy status read never answers. */
  deployPending: false,
  /** What admission.get answers; null refuses it. */
  admission: null as { running: number } | null,
  /** What host.update answers (a Mac or a PC that updates itself, D2). */
  updateOutcome: "installing" as string,
  /** This computer's Update when idle; a dev build offers none. */
  idle: { offered: false, on: false },
}));
/** Each computer's `docket` fact, as its host state carries it. */
const dockets = vi.hoisted(() => ({ of: {} as Record<string, Record<string, unknown> | undefined> }));
vi.mock("../../lib/hostState", async (original) => ({
  ...(await original<typeof import("../../lib/hostState")>()),
  useHostState: (id: string) => (dockets.of[id] ? { id, docket: dockets.of[id] } : null),
}));
vi.mock("../../lib/hostJobs", async (original) => {
  const real = await original<typeof import("../../lib/hostJobs")>();
  return {
    ...real,
    // The deploy store's own registry is not this test's: its read and its start answer from `host`.
    refreshDeployStatus: async (id: string) => {
      if (host.deployPending) return new Promise(() => {});
      // As the real store does: a failed read is null.
      real.hostJobsStore.setState((s) => ({ deploy: { ...s.deploy, [id]: (host.deploy ?? null) as never } }));
      return host.deploy;
    },
    startDeploy: async (id: string) => void host.calls.push({ method: "host.deploy", params: { id } }),
  };
});
const confirms = vi.hoisted(() => ({ asked: [] as { title: string }[], answer: true }));
vi.mock("../../chrome/ConfirmDialog", async (original) => ({
  ...(await original<typeof import("../../chrome/ConfirmDialog")>()),
  confirmAction: async (request: { title: string }) => {
    confirms.asked.push(request);
    return confirms.answer;
  },
}));
const link = vi.hoisted(() => ({
  environmentId: "local",
  connected: true,
  onOpen: () => () => {},
  request: async (method: string, params: unknown) => {
    host.calls.push({ method, params });
    if (method === "code.settings.get" && host.read === "pending") return new Promise(() => {});
    if (method === "code.settings.get" && host.read === "refused") throw new Error("The computer did not answer");
    if (method === "code.settings.get") return host.code;
    if (method === "host.deployStatus" && host.deploy) return host.deploy;
    if (method === "host.deploy") return { ...host.deploy, phase: "running" };
    if (method === "host.update") return { outcome: host.updateOutcome };
    if (method === "updates.idle.get") return host.idle;
    if (method === "admission.get" && host.admission) return { running: host.admission.running, cap: 8, queued: 0 };
    if (method === "code.settings.set") {
      if (host.refuse) throw new Error(host.refuse);
      host.code = { ...host.code, host: (params as { host: string | null }).host };
      return host.code;
    }
    throw new Error(`no ${method}`);
  },
}));
const computers = vi.hoisted(() => ({
  list: [] as { id: string; name: string }[],
  hello: {} as Record<string, { build?: { release: number; version: string } } | undefined>,
}));
vi.mock("../../lib/connection", async (original) => ({
  ...(await original<typeof import("../../lib/connection")>()),
  registry: { primary: () => link, link: () => link, linkOf: () => link, primaryEnvironmentId: "local", environment: () => undefined },
  useEnvironments: () => [{ id: "local", name: "This Mac" }, ...computers.list],
  useEnvironmentStatus: (id: string) => ({ transport: computers.hello[id] ? "open" : "closed", lastHello: computers.hello[id] }),
}));
vi.mock("../../lib/connection/status", async (original) => ({
  ...(await original<typeof import("../../lib/connection/status")>()),
  useEnvironmentStatus: (id: string) => ({ transport: computers.hello[id] ? "open" : "closed", lastHello: computers.hello[id] }),
}));
vi.mock("../../lib/settings/computerName", async (original) => ({
  ...(await original<typeof import("../../lib/settings/computerName")>()),
  useComputerNames: () => (id: string) => ({ name: computers.list.find((c) => c.id === id)?.name ?? id, own: id === "local" }),
}));
const asked = vi.hoisted(() => ({ settings: [] as unknown[][] }));
vi.mock("../../lib/monaco/debugTab", () => ({ requestSettings: (...args: unknown[]) => asked.settings.push(args) }));

const { UpdatesPage, updateActionLabel } = await import("./Updates");
const { useComputerUpdate, updateWords, failedWords } = await import("./computers/update");
const { shellStore } = await import("../../stores/shell");
const real = await import("../../lib/hostJobs");
const { resetDeployDriftForTest } = await import("../../lib/deployDrift");

const flush = async (): Promise<void> => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
};

const choose = async (label: string, name: string): Promise<void> => {
  fireEvent.click(screen.getByLabelText(label));
  await flush();
  const option = await screen.findByRole("option", { name });
  fireEvent.pointerDown(option, { pointerType: "mouse", button: 0 });
  fireEvent.pointerUp(option, { pointerType: "mouse", button: 0 });
  fireEvent.mouseUp(option, { button: 0 });
  fireEvent.click(option);
  await flush();
};

beforeEach(() => {
  update.snapshot = { phase: "idle", currentVersion: "1.0.300", canApply: true };
  host.code = { host: "env_box", hosts: [{ id: "env_box", name: "The box" }], cannot: null };
  host.refuse = null;
  host.read = "answers";
  host.calls = [];
  computers.list = [];
  computers.hello = {};
  asked.settings = [];
  resetDeployDriftForTest(null);
});
afterEach(cleanup);

const page = (open = vi.fn()) => render(<UpdatesPage onOpenWhatsNew={open} />);
const versionRow = () => document.querySelector('[data-setting="updates.version"]') as HTMLElement;

describe("Updates", () => {
  it("names the release action for each updater phase", () => {
    const plain = { canApply: true, retry: false };
    expect(updateActionLabel("idle", plain)).toBe("Check for updates");
    expect(updateActionLabel("available", plain)).toBe("Update");
    expect(updateActionLabel("available", { canApply: false, retry: false })).toBe("Check for updates");
    expect(updateActionLabel("ready", plain)).toBe("Restart");
    expect(updateActionLabel("error", { canApply: true, retry: true })).toBe("Retry");
  });

  it("titles its first row Docket and the version, with one updater button in every phase", async () => {
    const phases: Record<string, unknown>[] = [
      { phase: "idle", currentVersion: "1.0.300", canApply: true },
      { phase: "checking", currentVersion: "1.0.300", canApply: true },
      { phase: "available", currentVersion: "1.0.300", availableVersion: "1.0.301", canApply: true },
      { phase: "downloading", currentVersion: "1.0.300", availableVersion: "1.0.301", percent: 10, canApply: true },
      { phase: "ready", currentVersion: "1.0.300", availableVersion: "1.0.301", canApply: true },
    ];
    for (const snapshot of phases) {
      update.snapshot = snapshot;
      page();
      await flush();
      expect(versionRow().querySelector("[data-slot=item-title]")?.textContent).toBe("Docket 1.0.300");
      expect(versionRow().querySelectorAll("button")).toHaveLength(1);
      cleanup();
    }
    update.snapshot = { phase: "ready", currentVersion: "1.0.300", availableVersion: "1.0.301", canApply: true };
    page();
    await flush();
    expect(screen.getByRole("button", { name: "Restart" }).dataset.variant).toBe("default");
  });

  it("claims nothing of the build until the updater has read its version: the row's shape", async () => {
    update.snapshot = { phase: "idle", currentVersion: "…" };
    page();
    await flush();
    expect(versionRow()).toBeNull();
    expect(document.body.textContent).not.toContain("Up to date");
    expect(document.querySelector('[data-slot=page-row-skeleton] [data-skeleton-control]')).toBeTruthy();
  });

  it("reserves the download label before Update starts", async () => {
    update.snapshot = { phase: "available", currentVersion: "1.0.300", availableVersion: "1.0.301", canApply: true };
    page();
    await flush();
    const button = screen.getByRole("button", { name: "Update" });
    expect(button.querySelector("[data-slot=busy-label]")?.getAttribute("data-busy-text")).toBe("Check for updates");
  });

  it("ends a failed update's line with a link to the installer", async () => {
    update.snapshot = { phase: "error", currentVersion: "1.0.300", error: "The signature did not match.", canApply: true };
    page();
    await flush();
    const native = await import("../../lib/native");
    const link = screen.getByRole("button", { name: "Download the installer" });
    expect(link.closest("[class*=text-destructive]")?.textContent).toContain("The signature did not match.");
    fireEvent.click(link);
    expect(native.openUrl).toHaveBeenCalled();
  });

  it("names a ready quick update and restarts into it", async () => {
    update.snapshot = { phase: "ready", currentVersion: "1.0.300 + 3f9c2ab", codeSubject: "Fix the rail's spacing", canApply: true };
    page();
    await flush();
    expect(screen.getByText("Quick update: Fix the rail's spacing. Restart to finish.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Restart" }));
    const store = await import("../../lib/updateStore");
    expect(store.updateStore.install).toHaveBeenCalled();
  });

  it("shows the download's progress", async () => {
    update.snapshot = { phase: "downloading", currentVersion: "1.0.300", availableVersion: "1.0.301", percent: 40, canApply: true };
    page();
    await flush();
    expect(screen.getByRole("progressbar", { name: "Download" }).getAttribute("aria-valuenow")).toBe("40");
  });

  it("opens the bundled release notes, or a waiting update's from the feed", async () => {
    const open = vi.fn();
    page(open);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(open).toHaveBeenCalledWith(expect.any(String), expect.anything());
    cleanup();
    open.mockClear();
    update.snapshot = { phase: "available", currentVersion: "1.0.300", availableVersion: "1.0.301", notes: "Faster.", canApply: true };
    page(open);
    await flush();
    expect(screen.getByText("For 1.0.301")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(open).toHaveBeenCalledWith("1.0.301", "Faster.");
  });

  describe("Quick updates from", () => {
    it("shows the chosen computer, says each runs after a restart, and writes code.settings.set with the save mark", async () => {
      page();
      await flush();
      const row = document.querySelector('[data-setting="updates.quick"]') as HTMLElement;
      expect(row.textContent).toContain("Each runs after a restart.");
      expect(screen.getByLabelText("Quick updates from").textContent).toContain("The box");
      await choose("Quick updates from", "Off");
      expect(host.calls).toContainEqual({ method: "code.settings.set", params: { host: null } });
      expect(row.querySelector("[data-slot=save-mark]")?.getAttribute("data-state")).toBe("saved");
    });

    it("snaps back and says why on a refusal", async () => {
      host.refuse = "refused: loopback only";
      page();
      await flush();
      await choose("Quick updates from", "Off");
      expect(screen.getByLabelText("Quick updates from").textContent).toContain("The box");
      expect(document.querySelector('[data-setting="updates.quick"] [class*=text-destructive]')).toBeTruthy();
    });

    it("holds its shape while asked, and says a refused read once with Retry, never as a build that cannot", async () => {
      host.read = "pending";
      page();
      await flush();
      expect(document.querySelectorAll("[data-slot=page-row-skeleton]")).toHaveLength(1);
      cleanup();
      host.read = "refused";
      page();
      await flush();
      expect(screen.getAllByRole("alert").map((line) => line.textContent)).toEqual(["This Mac did not answer."]);
      host.read = "answers";
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Retry" })));
      await flush();
      expect(document.querySelector('[data-setting="updates.quick"]')).toBeTruthy();
    });

    it("draws no row where quick updates cannot come", async () => {
      for (const code of [{ host: "env_box", hosts: [{ id: "env_box", name: "The box" }], cannot: "a dev build" }, { host: null, hosts: [], cannot: null }]) {
        host.code = code;
        page();
        await flush();
        expect(document.querySelector('[data-setting="updates.quick"]')).toBeNull();
        cleanup();
      }
    });
  });

  describe("Every computer", () => {
    it("is one row that opens the Computers place's Updates view, where every computer's versions are", async () => {
      computers.list = [
        { id: "env_box", name: "The box" },
        { id: "env_pc", name: "PURDUE-LT" },
      ];
      shellStore.setState({ computersViewOpen: false, computerPage: null });
      page();
      await flush();
      const row = document.querySelector('[data-setting="updates.others"]') as HTMLElement;
      expect(row.textContent).toBe("Every computer");
      expect(row.textContent).not.toContain("PURDUE-LT");
      expect(row.querySelectorAll("[data-slot=open-cue]")).toHaveLength(1);
      fireEvent.click(screen.getByRole("button", { name: "Every computer" }));
      expect(shellStore.getState()).toMatchObject({ computersViewOpen: true, computersView: "updates", computerPage: null });
    });

    it("is absent with no other computer", async () => {
      page();
      await flush();
      expect(document.querySelector('[data-setting="updates.others"]')).toBeNull();
    });
  });

  it("draws Update when idle for this computer where its Docket can update itself", async () => {
    host.idle = { offered: true, on: true };
    try {
      page();
      for (let i = 0; i < 4; i++) await flush();
      const row = document.querySelector('[data-setting="updates.idle"]');
      expect(row).not.toBeNull();
      expect(row?.querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe("true");
    } finally {
      host.idle = { offered: false, on: false };
    }
  });

  // A computer's Update… is on its own page now (ComputerPage's version row): the one hook and its one confirm.
  describe("a computer's Update…", () => {
    function UpdatePress({ id }: { id: string }) {
      const up = useComputerUpdate(id);
      return up.offered ? (
        <button type="button" onClick={() => void up.update()}>
          Update…
        </button>
      ) : null;
    }
    const press = () => render(<UpdatePress id="env_box" />);

    it("asks first, by the computer's name, then starts the update", async () => {
      resetDeployDriftForTest({ release: 399, version: "1.0.399" } as never);
      computers.list = [{ id: "env_box", name: "The box" }];
      computers.hello = { env_box: { build: { release: 397, version: "1.0.397" } } };
      host.deploy = { job: "deploy", phase: "idle", installed: true, installHint: "", version: "1.0.397", target: null, startedAt: null, finishedAt: null, exit: null, stoppable: false };
      try {
        press();
        for (let i = 0; i < 6; i++) await flush();
        fireEvent.click(screen.getByRole("button", { name: "Update…" }));
        await flush();
        expect(confirms.asked.at(-1)).toEqual(expect.objectContaining({ title: "Update The box?" }));
        expect(host.calls.some((c) => c.method === "host.deploy")).toBe(true);
      } finally {
        host.deploy = null;
      }
    });

    it("asks only once it has read how many threads run there, and says they may pause when it could not", async () => {
      resetDeployDriftForTest({ release: 399, version: "1.0.399" } as never);
      computers.list = [{ id: "env_box", name: "The box" }];
      computers.hello = { env_box: { build: { release: 397, version: "1.0.397" } } };
      host.deploy = { job: "deploy", phase: "idle", installed: true, installHint: "", version: "1.0.397", target: null, startedAt: null, finishedAt: null, exit: null, stoppable: false };
      confirms.answer = false;
      try {
        press();
        for (let i = 0; i < 6; i++) await flush();
        host.admission = { running: 3 };
        fireEvent.click(screen.getByRole("button", { name: "Update…" }));
        for (let i = 0; i < 3; i++) await flush();
        expect(host.calls.filter((c) => c.method === "admission.get")).toHaveLength(1);
        expect((confirms.asked.at(-1) as unknown as { body: string }).body).toContain("3 running threads pause about a minute.");
        host.admission = null;
        fireEvent.click(screen.getByRole("button", { name: "Update…" }));
        for (let i = 0; i < 3; i++) await flush();
        expect((confirms.asked.at(-1) as unknown as { body: string }).body).toContain("Running threads may pause about a minute.");
      } finally {
        host.deploy = null;
        host.admission = null;
        confirms.answer = true;
      }
    });

    describe("a Mac or a PC that updates itself (D2)", () => {
      function Row({ id }: { id: string }) {
        const up = useComputerUpdate(id);
        return (
          <div data-testid="row">
            <span>{up.status}</span>
            <span>{up.error}</span>
            {up.offered ? (
              <button type="button" disabled={up.busy} onClick={() => void up.update()}>
                Update…
              </button>
            ) : null}
          </div>
        );
      }

      it("says what waits, and Update… asks first, then installs it there through host.update", async () => {
        computers.list = [{ id: "env_mini", name: "Mac mini" }];
        computers.hello = { env_mini: { build: { release: 511, version: "1.0.511" } } };
        dockets.of.env_mini = { at: 1, version: "1.0.511", sha: "a", whenIdle: false, update: { phase: "waiting", version: "1.0.512" } };
        host.admission = { running: 2 };
        try {
          render(<Row id="env_mini" />);
          for (let i = 0; i < 4; i++) await flush();
          expect(screen.getByTestId("row").textContent).toContain("Ready to install 1.0.512");
          expect(host.calls.some((c) => c.method === "host.deployStatus")).toBe(false);
          fireEvent.click(screen.getByRole("button", { name: "Update…" }));
          for (let i = 0; i < 3; i++) await flush();
          const asked = confirms.asked.at(-1) as unknown as { title: string; body: string };
          expect(asked.title).toBe("Update Mac mini?");
          expect(asked.body).toBe("Docket restarts into 1.0.512 on Mac mini. 2 running threads pause about a minute.");
          expect(host.calls.filter((c) => c.method === "host.update")).toEqual([{ method: "host.update", params: { when: "now" } }]);
          expect(host.calls.some((c) => c.method === "host.deploy")).toBe(false);
        } finally {
          delete dockets.of.env_mini;
          host.admission = null;
        }
      });

      it("with nothing downloaded, says it fetches the newest first, and Up to date when nothing is", async () => {
        computers.list = [{ id: "env_mini", name: "Mac mini" }];
        computers.hello = { env_mini: { build: { release: 511, version: "1.0.511" } } };
        dockets.of.env_mini = { at: 1, version: "1.0.511", sha: "a", whenIdle: true };
        host.updateOutcome = "current";
        try {
          render(<Row id="env_mini" />);
          for (let i = 0; i < 4; i++) await flush();
          fireEvent.click(screen.getByRole("button", { name: "Update…" }));
          for (let i = 0; i < 3; i++) await flush();
          expect((confirms.asked.at(-1) as unknown as { body: string }).body).toContain("Mac mini downloads the newest Docket, then restarts into it.");
          expect(screen.getByTestId("row").textContent).toContain("Up to date");
        } finally {
          delete dockets.of.env_mini;
          host.updateOutcome = "installing";
        }
      });

      it("says why its last install failed, and holds Update… while one downloads or installs", async () => {
        computers.list = [{ id: "env_mini", name: "Mac mini" }];
        computers.hello = { env_mini: { build: { release: 511, version: "1.0.511" } } };
        dockets.of.env_mini = { at: 1, version: "1.0.511", sha: "a", whenIdle: true, update: { phase: "failed", version: "1.0.512", why: "The signature did not match." } };
        try {
          const view = render(<Row id="env_mini" />);
          for (let i = 0; i < 4; i++) await flush();
          expect(screen.getByTestId("row").textContent).toContain("1.0.512 did not install: The signature did not match.");
          expect((screen.getByRole("button", { name: "Update…" }) as HTMLButtonElement).disabled).toBe(false);
          dockets.of.env_mini = { ...dockets.of.env_mini, update: { phase: "installing", version: "1.0.512" } };
          view.rerender(<Row id="env_mini" />);
          await flush();
          expect(screen.getByTestId("row").textContent).toContain("Installing 1.0.512…");
          expect((screen.getByRole("button", { name: "Update…" }) as HTMLButtonElement).disabled).toBe(true);
        } finally {
          delete dockets.of.env_mini;
        }
      });

      it("words every state of the updater", () => {
        expect(updateWords(undefined)).toBeUndefined();
        expect(updateWords({ phase: "waiting", version: "1.0.512" })).toBe("Ready to install 1.0.512");
        expect(updateWords({ phase: "waiting", version: "release 512", quick: true })).toBe("Quick update ready to install");
        expect(updateWords({ phase: "downloading", version: "1.0.512" })).toBe("Downloading 1.0.512…");
        expect(updateWords({ phase: "installing", version: "1.0.512" })).toBe("Installing 1.0.512…");
        expect(updateWords({ phase: "failed", version: "1.0.512" })).toBeUndefined();
        expect(failedWords({ phase: "failed", version: "1.0.512" })).toBe("1.0.512 did not install.");
        expect(failedWords({ phase: "failed" })).toBe("The update did not install.");
        expect(failedWords({ phase: "waiting", version: "1.0.512" })).toBeNull();
      });
    });
  });
});
