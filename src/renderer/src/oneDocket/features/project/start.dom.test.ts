// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { workspaceIdentity } from "../../identity";
import type { WorkspaceLinks } from "../combine";
import { newThreadContext } from "../../../lib/projectHostChoice";
import { registerWorkspacePolicy } from "../../../lib/workspacePolicy";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import type { WorkspaceMeta, ProjectMeta } from "../../../lib/tcserver/types";
import { projectPolicy, rememberOrigin } from "./start";

const repo = { id: "site", environmentId: "local", name: "Site", path: "/site", linkId: "wl_site" };
const job = { id: "lab", environmentId: "box", name: "Lab", path: "/lab", kind: "work", sector: "lab" };
const workspaces = [repo, job, { ...repo, id: "copy", environmentId: "box", path: "/copy" },
  { ...job, id: "team", sector: "team" }, { ...repo, id: "solo", linkId: null }] as WorkspaceMeta[];
const projects = [{ id: "p", workspaceId: "site", environmentId: "local", cwd: "/site/app", linkId: "app" },
  { id: "q", workspaceId: "copy", environmentId: "box", cwd: "/copy/app", linkId: "app" }] as ProjectMeta[];
const context = { projectId: "p", workspaceId: "site", cwd: "/site/app" };
function policy(state = "ready", linked = true) {
  const identity = workspaceIdentity({
    workspaces, primary: "local", box: "box", reachable: new Set(["box"]), workOn: new Set(["box"]), ownOrder: [],
    links: (linked ? ["lab", "team"] : []).map(workWorkspaceId => ({
      workHost: "box", workWorkspaceId, codeHost: "local", codeWorkspaceId: "site", madeAt: 1,
    })) as never,
  });
  const workspaceLinks = { identity, state: () => state } as WorkspaceLinks;
  return projectPolicy({ identity, workspaceLinks }, "job:team");
}
afterEach(() => vi.restoreAllMocks());

it("picks the home checkout for New thread and sends a project origin for that copy", () => {
  vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue({ ...workspaceStore.getSnapshot(), workspaces, projects });
  const p = policy();
  const stop = registerWorkspacePolicy(p);
  try {
    const at = newThreadContext(context, projects, { environmentId: "local", projectId: "p" });
    expect(at).toEqual({ projectId: "q", workspaceId: "copy", cwd: "/copy/app" });
    expect(p.origin({ id: "new", ...at }, "box")).toEqual({ host: "box", workspaceId: "team" });
    expect(newThreadContext({ projectId: null, workspaceId: "site", cwd: "/site" }, projects, null))
      .toEqual({ projectId: null, workspaceId: "copy", cwd: "/copy" });
  } finally { stop(); }
  expect(newThreadContext(context, projects, { environmentId: "local", projectId: "p" })).toEqual(context);
});

it("keeps a picker choice across tab changes, never downgrades on unlink or offline", () => {
  rememberOrigin("picked", "job:lab");
  const draft = { id: "picked", workspaceId: "copy" };
  expect(policy().origin(draft, "box")).toEqual({ host: "box", workspaceId: "lab" });
  expect(() => policy("offline").origin(draft, "box")).toThrow(/out of reach/);
  expect(() => policy("ready", false).origin(draft, "box")).toThrow(/no longer belongs/);
  expect(() => policy().origin({ ...draft, workspaceId: "site" }, "local")).toThrow(/out of reach/);
});

it("leaves job-only, Chats and solo drafts unchanged and waits for outstanding links", () => {
  const p = policy();
  expect(p.origin({ id: "work", workspaceId: "lab" }, "box")).toBeUndefined();
  expect(p.origin({ id: "chat" }, "box")).toBeUndefined();
  expect(p.origin({ id: "plain", workspaceId: "solo" }, "local")).toBeUndefined();
  expect(() => policy("loading", false).origin({ id: "cold", workspaceId: "site" }, "local")).toThrow(/loading/);
});

it("stamps the actual first create once and removes the policy for a classic draft", async () => {
  const { ensureCreated } = await import("../../../lib/tcserver/commands");
  const { sessionStore } = await import("../../../lib/tcserver/store");
  const { registry } = await import("../../../lib/connection");
  const { newSession } = await import("../../../lib/session");
  const request = vi.fn(async (_method: string, params: unknown) => params);
  vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue({ ...workspaceStore.getSnapshot(), workspaces, projects });
  vi.spyOn(registry, "linkOf").mockReturnValue({ environmentId: "box", request } as unknown as ReturnType<typeof registry.linkOf>);
  vi.spyOn(sessionStore, "adopt").mockImplementation(() => {});
  const draft = { ...newSession("box", "claude", "/copy/app"), id: "first", workspaceId: "copy", projectId: "q" };
  const stop = registerWorkspacePolicy(policy());
  try { await ensureCreated(draft); } finally { stop(); }
  await ensureCreated({ ...draft, id: "plain-draft" });
  const calls = request.mock.calls.filter(([method]) => method === "session.create").map(([, params]) => params);
  expect(calls[0]).toMatchObject({ scope: "work", fromJob: { host: "box", workspaceId: "team" }, projectId: "q" });
  expect(calls[1]).not.toHaveProperty("fromJob");
  expect(calls[1]).not.toHaveProperty("scope");
});

it("uses the job theme and header for a repo copy, leaving solo code alone", async () => {
  const { placeKind } = await import("../../../lib/placeScheme");
  const { sessionStore } = await import("../../../lib/tcserver/store");
  const catalog = { workspaces, loaded: true };
  vi.spyOn(sessionStore, "metaOf").mockReturnValue({
    workspaceId: "site", environmentId: "local", linkFrom: { host: "box", workspaceId: "team", by: "thread" },
  } as never);
  const p = policy();
  const stop = registerWorkspacePolicy(p);
  try {
    expect(placeKind("/copy", catalog)).toBe("work");
    expect(p.heading("s")?.id).toBe("team");
    expect(p.job(workspaces[4]!)).toBeUndefined();
    expect(p.needsPress({ linkFrom: { by: "thread", projectSector: "team" } } as never)).toBe(true);
    expect(p.needsPress({ linkFrom: { by: "thread" } } as never)).toBe(false);
    expect(p.needsPress({ linkFrom: { projectPress: true } } as never)).toBe(true);
  } finally { stop(); }
  expect(placeKind("/copy", catalog)).toBe("code");
});
