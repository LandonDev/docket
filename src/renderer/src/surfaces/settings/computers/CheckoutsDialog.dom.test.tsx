// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { CheckoutProject, CheckoutRow, CheckoutsList } from "@server/shared/checkouts";
import { registry, type Link } from "../../../lib/connection";
import { resetHostFactsForTest, takeOwn, takeRow } from "../../../lib/hostFacts";
import { TimeoutError } from "../../../lib/connection/transport";
import { CheckoutsDialog } from "./CheckoutsDialog";

/**
 * A computer's checkouts (L4): every linked project with its checkout there and his pick as a switch, kept on the box;
 * Clone for the picked ones it lacks and Pull for the picked ones behind, run on that computer.
 */

const project = (id: string, name: string, over: Partial<CheckoutProject> = {}): CheckoutProject => ({
  projectLinkId: id,
  workspaceLinkId: `ws-${id}`,
  name,
  branch: "master",
  mode: "local",
  callerWorkspacePath: `/srv/work/${name}`,
  callerProjectCwd: `/srv/work/${name}`,
  workspaceGithubRepo: `LandonDev/${name}`,
  ...over,
});
const noRepo = (id: string, name: string): CheckoutProject => {
  const { workspaceGithubRepo: _, ...rest } = project(id, name);
  return rest;
};
const row = (id: string, name: string, over: Partial<CheckoutRow> = {}): CheckoutRow => ({ project: id, name, branch: "master", ahead: 0, behind: 0, uncommitted: 0, fetchedAt: 1, ...over });

let list: CheckoutsList;
let fail: Error | string | null = null;
const requests: { method: string; params: unknown }[] = [];
const link = {
  environmentId: "local",
  connected: true,
  onOpen: () => () => {},
  onPush: () => () => {},
  onClose: () => () => {},
  request: (method: string, params: Record<string, unknown>) => {
    requests.push({ method, params });
    if (fail) return Promise.reject(typeof fail === "string" ? new Error(fail) : fail);
    if (method === "checkouts.list") return Promise.resolve(list);
    if (method === "checkouts.pick.set") {
      list = { ...list, picks: { ...list.picks, [params.host as string]: params.projects as string[] } };
      return Promise.resolve(list);
    }
    if (method === "project.cloneAll") return Promise.resolve({ results: [] });
    return Promise.resolve(null);
  },
} as unknown as Link;

beforeEach(() => {
  resetHostFactsForTest();
  Object.assign(registry, { primary: () => link, link: () => link, linkOf: () => link });
  list = { projects: [project("p1", "temp-code"), project("p2", "aliax"), project("p3", "lifeos")], picks: { env_pc: ["p1", "p2"] } };
});
afterEach(() => {
  cleanup();
  requests.length = 0;
  fail = null;
});
const flush = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
};

describe("CheckoutsDialog", () => {
  it("lists every linked project with its checkout there and his pick, and offers Clone and Pull for the picked ones", async () => {
    takeRow("env_box", { environmentId: "env_pc", name: "Gaming PC", link: "up", since: 0, facts: { checkouts: { at: 5, rows: [row("p1", "temp-code", { behind: 3, uncommitted: 2 }), row("p3", "lifeos", { behind: 1 })] } } } as never);
    render(<CheckoutsDialog environmentId="env_pc" name="Gaming PC" onClose={() => {}} />);
    await flush();
    const line = (id: string) => document.querySelector(`[data-checkout='${id}']`)!;
    expect(line("p1").textContent).toContain("master, 3 behind, 2 uncommitted");
    expect(line("p2").textContent).toContain("Not here");
    expect(screen.getByLabelText("Keep lifeos here").getAttribute("aria-checked")).toBe("false");
    // lifeos is behind but not picked: Pull takes temp-code alone; Clone takes the picked aliax it lacks.
    fireEvent.click(screen.getByRole("button", { name: "Pull temp-code" }));
    await flush();
    expect(requests.filter((r) => r.method === "checkouts.pull")).toEqual([{ method: "checkouts.pull", params: { project: "p1" } }]);
    fireEvent.click(screen.getByRole("button", { name: "Clone aliax" }));
    await flush();
    const clone = requests.find((r) => r.method === "project.cloneAll")!.params as { projects: CheckoutProject[] };
    expect(clone.projects.map((p) => p.projectLinkId)).toEqual(["p2"]);
  });

  it("keeps Clone busy and treats a lost answer as uncertain", async () => {
    takeOwn("local", { environmentId: "env_mac", facts: { checkouts: { at: 5, rows: [row("p1", "temp-code")] } } });
    render(<CheckoutsDialog environmentId="env_mac" name="This Mac" onClose={() => {}} />);
    await flush();
    fail = new TimeoutError("project.cloneAll", 7200000);
    const button = screen.getByRole("button", { name: "Clone 2 projects" });
    fireEvent.click(button);
    expect(button.hasAttribute("disabled")).toBe(true);
    await flush();
    expect(document.body.textContent).toContain("Cloning may still be running");
    expect(document.body.textContent).not.toContain("timed out");
  });

  it("sets his pick on the box from the switch, and says a refusal", async () => {
    takeOwn("local", { environmentId: "env_mac", facts: { checkouts: { at: 5, rows: [row("p1", "temp-code")] } } });
    render(<CheckoutsDialog environmentId="env_mac" name="This Mac" onClose={() => {}} />);
    await flush();
    // No pick yet: every project is kept, and the two it lacks are what Clone takes.
    expect(screen.getByRole("button", { name: "Clone 2 projects" })).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Keep lifeos here"));
    await flush();
    expect(requests.filter((r) => r.method === "checkouts.pick.set")).toEqual([{ method: "checkouts.pick.set", params: { host: "env_mac", projects: ["p1", "p2"] } }]);
    expect(screen.getByRole("button", { name: "Clone aliax" })).toBeTruthy();
    fail = "forbidden: this computer may not choose the projects of a giver computer";
    fireEvent.click(screen.getByLabelText("Keep aliax here"));
    await flush();
    expect(document.body.textContent).toContain("may not choose the projects");
  });

  it("has no verbs while nothing is to clone or pull, and says a computer not read yet", async () => {
    list = { projects: [project("p1", "temp-code")], picks: {} };
    render(<CheckoutsDialog environmentId="env_pc" name="Gaming PC" onClose={() => {}} />);
    await flush();
    expect(document.querySelector("[data-checkout='p1']")!.textContent).toContain("Not read yet");
    expect(screen.getByRole("button", { name: "Clone temp-code" }).hasAttribute("disabled")).toBe(true);
    cleanup();
    takeRow("env_box", { environmentId: "env_pc", name: "Gaming PC", link: "up", since: 0, facts: { checkouts: { at: 5, rows: [row("p1", "temp-code")] } } } as never);
    render(<CheckoutsDialog environmentId="env_pc" name="Gaming PC" onClose={() => {}} />);
    await flush();
    expect(document.querySelector("[data-slot='dialog-footer']")).toBeNull();
  });

  it("says on each line why a project cannot be cloned, and Clone takes only those it can", async () => {
    list = { projects: [project("p1", "temp-code"), noRepo("p2", "SchedUni"), project("p3", "CosmicClient", { notGit: true })], picks: {} };
    takeRow("env_box", { environmentId: "env_pc", name: "Gaming PC", link: "up", since: 0, facts: { checkouts: { at: 5, rows: [] } } } as never);
    render(<CheckoutsDialog environmentId="env_pc" name="Gaming PC" onClose={() => {}} />);
    await flush();
    const line = (id: string) => document.querySelector(`[data-checkout='${id}']`)!.textContent;
    expect(line("p1")).toContain("Not here");
    expect(line("p2")).toContain("Not here, no GitHub repo on record");
    expect(line("p3")).toContain("Not here, not a git project");
    fireEvent.click(screen.getByRole("button", { name: "Clone temp-code" }));
    await flush();
    const clone = requests.find((r) => r.method === "project.cloneAll")!.params as { projects: CheckoutProject[] };
    expect(clone.projects.map((p) => p.projectLinkId)).toEqual(["p1"]);
  });

  it("says a linked folder there that is no checkout is not a git project, with nothing to clone or pull", async () => {
    list = { projects: [project("p3", "CosmicClient", { notGit: true })], picks: {} };
    takeRow("env_box", { environmentId: "env_pc", name: "Gaming PC", link: "up", since: 0, facts: { checkouts: { at: 5, rows: [row("p3", "CosmicClient", { branch: null, ahead: null, behind: null, uncommitted: 0, fetchedAt: null, notGit: true })] } } } as never);
    render(<CheckoutsDialog environmentId="env_pc" name="Gaming PC" onClose={() => {}} />);
    await flush();
    expect(document.querySelector("[data-checkout='p3']")!.textContent).toContain("Not a git project");
    expect(document.querySelector("[data-slot='dialog-footer']")).toBeNull();
  });

  it("offers no Clone when nothing left can be cloned", async () => {
    list = { projects: [noRepo("p2", "SchedUni"), project("p3", "CosmicClient", { notGit: true })], picks: {} };
    takeRow("env_box", { environmentId: "env_pc", name: "Gaming PC", link: "up", since: 0, facts: { checkouts: { at: 5, rows: [] } } } as never);
    render(<CheckoutsDialog environmentId="env_pc" name="Gaming PC" onClose={() => {}} />);
    await flush();
    expect(screen.queryByRole("button", { name: /^Clone/ })).toBeNull();
    expect(document.querySelector("[data-slot='dialog-footer']")).toBeNull();
  });
});
