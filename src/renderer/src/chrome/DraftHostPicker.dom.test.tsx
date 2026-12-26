// @vitest-environment jsdom
/**
 * The composer's draft host picker: shown for an unsent draft in a repo, it lists every host, one that cannot take the thread disabled with
 * its state under its name; a host with a copy retargets the
 * draft at once, one without is asked with a dry run and gets its copy made
 * on pick, and one with no checkout is disabled with the host's note
 * under its name.
 */
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ProjectMeta, WorkspaceMeta } from "../lib/tcserver/types";

type Draft = { id: string; environmentId: string; projectId: string | null; workspaceId: string | null; cwd: string; blocks: unknown[]; branch?: string };

const h = vi.hoisted(() => ({
  sessions: [] as Draft[],
  meta: null as unknown,
  projects: [] as ProjectMeta[],
  workspaces: [] as WorkspaceMeta[],
  environments: [] as { id: string; name: string }[],
  statuses: new Map<string, { transport: string }>(),
  ensure: vi.fn(),
}));

vi.mock("../lib/connection/status", async (original) => ({
  ...(await original<typeof import("../lib/connection/status")>()),
  useEnvironments: () => h.environments,
  useEnvironmentStatuses: () => h.statuses,
}));
// Each host's one state (lib/hostState.ts), folded from the same statuses.
vi.mock("../lib/hostState", async () => {
  const { hostState } = await import("@shared/hostState");
  return {
    useHostLabel: () => null,
    useHostStates: () =>
      h.environments.map((e) => hostState({ id: e.id, name: e.name, own: e.id === "local", link: { transport: (h.statuses.get(e.id)?.transport ?? "offline") as never } })),
  };
});
vi.mock("../lib/tcserver/store", () => ({
  useSessionChrome: (id: string) => h.sessions.find((s) => s.id === id),
  useSessionMeta: () => h.meta,
  sessionStore: {
    mutate: (fn: (prev: Draft[]) => Draft[]) => {
      h.sessions = fn(h.sessions);
    },
  },
}));
vi.mock("../lib/tcserver/workspaces", () => ({
  useWorkspaceCatalog: () => ({ projects: h.projects, workspaces: h.workspaces }),
}));
vi.mock("../lib/projectHostChoice", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/projectHostChoice")>()),
  ensureLinkedOn: (...args: unknown[]) => h.ensure(...args),
}));

import { DraftHostPicker } from "./DraftHostPicker";
import { registerWorkspacePolicy, type WorkspacePolicy } from "../lib/workspacePolicy";
import { menuChunk } from "../surfaces/chunks";
import { warmMenus } from "./menuRows";

// The menus here are drawn by their parts (components/ui/lazy-menus.tsx): warm their body first.
beforeAll(async () => {
  await menuChunk.load();
  warmMenus();
});

const ws = (over: Partial<WorkspaceMeta>): WorkspaceMeta =>
  ({ id: "w", environmentId: "local", name: "temp-code", path: "/Users/me/temp-code", git: true, linkId: "wl_a", createdAt: 1, ...over }) as WorkspaceMeta;
const proj = (over: Partial<ProjectMeta>): ProjectMeta => ({
  id: "p-mac",
  environmentId: "local",
  workspaceId: "w",
  name: "temp-code",
  mode: "local",
  branch: null,
  cwd: "/Users/me/temp-code",
  archived: false,
  linkId: "pl_a",
  createdAt: 1,
  ...over,
});
const boxCopy = proj({ id: "p-box", environmentId: "box", workspaceId: "w-box", cwd: "/srv/agents/work/temp-code" });

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

beforeEach(() => {
  localStorage.clear();
  h.sessions = [{ id: "d", environmentId: "local", projectId: "p-mac", workspaceId: "w", cwd: "/Users/me/temp-code", blocks: [] }];
  h.meta = null;
  h.projects = [proj({}), boxCopy];
  h.workspaces = [ws({}), ws({ id: "w-box", environmentId: "box", path: "/srv/agents/work/temp-code" })];
  h.environments = [
    { id: "local", name: "This Mac" },
    { id: "box", name: "The box" },
    { id: "mini", name: "Mini" },
  ];
  h.statuses = new Map([
    ["local", { transport: "open" }],
    ["box", { transport: "open" }],
    ["mini", { transport: "open" }],
  ]);
  h.ensure.mockReset();
});
afterEach(cleanup);

const options = () => screen.getAllByRole("menuitemradio");
const option = (id: string) => document.querySelector(`[data-draft-host-option="${id}"]`) as HTMLElement;
const disabled = (el: HTMLElement) => el.getAttribute("aria-disabled") === "true";

describe("DraftHostPicker", () => {
  it("shows for every unsent draft in a repo with two or more hosts, never a job's own", () => {
    const { container, rerender } = render(<DraftHostPicker sessionId="d" />);
    expect(container.querySelector("[data-draft-host-picker]")?.getAttribute("data-draft-host-picker")).toBe("local");
    h.sessions[0].blocks = [{}];
    rerender(<DraftHostPicker sessionId="d" />);
    expect(container.querySelector("[data-draft-host-picker]")).toBeNull();
    h.sessions[0].blocks = [];
    // Not linked, and at the repo's folder with no project: it still says where it runs.
    h.projects = [proj({ linkId: null }), boxCopy];
    rerender(<DraftHostPicker sessionId="d" />);
    expect(container.querySelector("[data-draft-host-picker]")).not.toBeNull();
    h.sessions = [{ ...h.sessions[0], projectId: null }];
    rerender(<DraftHostPicker sessionId="d" />);
    expect(container.querySelector("[data-draft-host-picker]")).not.toBeNull();
    h.workspaces = [ws({ kind: "work" })];
    rerender(<DraftHostPicker sessionId="d" />);
    expect(container.querySelector("[data-draft-host-picker]")).toBeNull();
    h.workspaces = [ws({})];
    h.environments = [h.environments[0]];
    rerender(<DraftHostPicker sessionId="d" />);
    expect(container.querySelector("[data-draft-host-picker]")).toBeNull();
  });

  it("a chat outside every workspace starts on any host that can take it, at its home and outside every workspace there", async () => {
    h.sessions = [{ id: "d", environmentId: "local", projectId: null, workspaceId: null, cwd: "~", blocks: [] }];
    h.statuses.set("mini", { transport: "offline" });
    render(<DraftHostPicker sessionId="d" />);
    fireEvent.click(screen.getByRole("button", { name: "Start on This Mac" }));
    await flush();
    expect(options().map((o) => o.getAttribute("data-draft-host-option"))).toEqual(["local", "box", "mini"]);
    expect(options().map(disabled)).toEqual([false, false, true]);
    expect([...document.querySelectorAll("[data-draft-host-note]")].map((n) => n.textContent)).toEqual(["Offline"]);
    expect(h.ensure).not.toHaveBeenCalled();
    fireEvent.click(option("box"));
    expect(h.sessions[0]).toMatchObject({ environmentId: "box", projectId: null, workspaceId: null, cwd: "~" });
    // And back: never a workspace, whatever folder the window was last in.
    cleanup();
    render(<DraftHostPicker sessionId="d" />);
    fireEvent.click(screen.getByRole("button", { name: "Start on The box" }));
    await flush();
    fireEvent.click(option("local"));
    expect(h.sessions[0]).toMatchObject({ environmentId: "local", projectId: null, workspaceId: null, cwd: "~" });
  });

  it("lists every host, the draft's checked, one that cannot take it disabled with its state; a host with a copy takes the draft", async () => {
    h.ensure.mockResolvedValue({ cwd: null, exists: false, project: null, note: "no checkout of temp-code" });
    h.statuses.set("mini", { transport: "unauthorized" });
    render(<DraftHostPicker sessionId="d" />);
    fireEvent.click(screen.getByRole("button", { name: "Start on This Mac" }));
    await flush();
    expect(options().map((o) => o.getAttribute("data-draft-host-option"))).toEqual(["local", "box", "mini"]);
    expect(option("local").getAttribute("aria-checked")).toBe("true");
    expect(disabled(option("mini"))).toBe(true);
    expect(option("mini").querySelector("[data-draft-host-note]")?.textContent).toBe("Signed out");
    // The box has a copy, and the signed-out Mini is never asked: no dry run.
    expect(h.ensure).not.toHaveBeenCalled();
    fireEvent.click(option("box"));
    expect(h.sessions[0]).toMatchObject({ environmentId: "box", projectId: "p-box", workspaceId: "w-box", cwd: "/srv/agents/work/temp-code" });
    // A pick retargets one draft; nothing is remembered for the next.
    expect(localStorage.getItem("docket.linkHosts")).toBeNull();
  });

  it("a host with no checkout is disabled with its note", async () => {
    h.ensure.mockResolvedValue({ cwd: null, exists: false, project: null, note: "no checkout of temp-code" });
    render(<DraftHostPicker sessionId="d" />);
    fireEvent.click(screen.getByRole("button", { name: "Start on This Mac" }));
    await flush();
    const [env, args, dryRun] = h.ensure.mock.calls[0];
    expect(env).toBe("mini");
    expect(args).toMatchObject({ projectLinkId: "pl_a", workspaceLinkId: "wl_a", name: "temp-code", callerProjectCwd: "/Users/me/temp-code" });
    expect(dryRun).toBe(true);
    expect(disabled(option("mini"))).toBe(true);
    expect(option("mini").querySelector("[data-draft-host-note]")?.textContent).toBe("no checkout of temp-code");
  });

  it("an unlinked project whose copy could not be made shows its reason on the other hosts, disabled", async () => {
    h.projects = [proj({ linkId: null, linkNote: "Couldn't make a copy: git worktree add failed" })];
    render(<DraftHostPicker sessionId="d" />);
    fireEvent.click(screen.getByRole("button", { name: "Start on This Mac" }));
    await flush();
    expect(h.ensure).not.toHaveBeenCalled();
    expect(disabled(option("local"))).toBe(false);
    for (const id of ["box", "mini"]) {
      expect(disabled(option(id))).toBe(true);
      expect(option(id).querySelector("[data-draft-host-note]")?.textContent).toBe("Couldn't make a copy: git worktree add failed");
    }
  });

  it("a host with a checkout but no copy gets one made on pick, and the draft moves into it", async () => {
    h.workspaces = [ws({ githubRepo: "team/temp-code" })];
    const made = proj({ id: "p-mini", environmentId: "mini", workspaceId: "w-mini", cwd: "/work/temp-code" });
    h.ensure.mockImplementation((_env: string, _args: unknown, dryRun?: boolean) =>
      Promise.resolve(dryRun ? { cwd: "/work/temp-code", exists: false, project: null, note: null } : { cwd: "/work/temp-code", exists: false, project: made, note: null }),
    );
    render(<DraftHostPicker sessionId="d" />);
    fireEvent.click(screen.getByRole("button", { name: "Start on This Mac" }));
    await flush();
    expect(disabled(option("mini"))).toBe(false);
    expect(option("mini").textContent).toContain("New copy");
    fireEvent.click(option("mini"));
    await flush();
    expect(h.ensure).toHaveBeenLastCalledWith("mini", expect.objectContaining({ projectLinkId: "pl_a", clone: true, workspaceGithubRepo: "team/temp-code" }));
    expect(h.sessions[0]).toMatchObject({ environmentId: "mini", projectId: "p-mini", workspaceId: "w-mini", cwd: "/work/temp-code" });
    // A pick retargets one draft; nothing is remembered for the next.
    expect(localStorage.getItem("docket.linkHosts")).toBeNull();
  });

  it("a draft at the repo's own folder moves to the repo's folder on the other host", async () => {
    h.sessions = [{ ...h.sessions[0], projectId: null }];
    h.projects = [];
    render(<DraftHostPicker sessionId="d" />);
    fireEvent.click(screen.getByRole("button", { name: "Start on This Mac" }));
    await flush();
    expect(option("mini").querySelector("[data-draft-host-note]")?.textContent).toBe("No copy of this repo");
    fireEvent.click(option("box"));
    expect(h.sessions[0]).toMatchObject({ environmentId: "box", projectId: null, workspaceId: "w-box", cwd: "/srv/agents/work/temp-code" });
  });

  it("names the computer a job's repo draft will run on, and keeps his pick of the one it stands on", async () => {
    let on = "box";
    const picked = vi.fn((_id: string, env: string) => { on = env; });
    const stop = registerWorkspacePolicy({ seat: () => ({ on }), picked } as unknown as WorkspacePolicy);
    try {
      h.ensure.mockResolvedValue({ cwd: null, exists: false, project: null, note: "no checkout of temp-code" });
      render(<DraftHostPicker sessionId="d" />);
      fireEvent.click(screen.getByRole("button", { name: "Start on The box" }));
      await flush();
      expect(option("box").getAttribute("aria-checked")).toBe("true");
      fireEvent.click(option("local"));
      await flush();
      expect(picked).toHaveBeenCalledWith("d", "local");
      // The draft stood there already: nothing else of it moves.
      expect(h.sessions[0]).toMatchObject({ environmentId: "local", projectId: "p-mac" });
      expect(document.querySelector("[data-draft-host-picker]")?.getAttribute("data-draft-host-picker")).toBe("local");
    } finally { stop(); }
  });

  it("holds every other computer, with the reason, for a job only one can run", async () => {
    const stop = registerWorkspacePolicy({ seat: () => ({ on: "local", only: "Only This Mac runs Harbor" }) } as unknown as WorkspacePolicy);
    try {
      render(<DraftHostPicker sessionId="d" />);
      fireEvent.click(screen.getByRole("button", { name: "Start on This Mac" }));
      await flush();
      expect(h.ensure).not.toHaveBeenCalled();
      for (const id of ["box", "mini"]) {
        expect(disabled(option(id))).toBe(true);
        expect(option(id).querySelector("[data-draft-host-note]")?.textContent).toBe("Only This Mac runs Harbor");
      }
    } finally { cleanup(); stop(); }
  });
});
