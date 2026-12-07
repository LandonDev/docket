import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => [] as { env: string; method: string; params: unknown }[]);
vi.mock("./connection", () => ({
  registry: {
    environments: () => [
      { id: "mac", platform: "darwin" },
      { id: "box", platform: "linux" },
    ],
    primaryEnvironmentId: "mac",
    onLink: () => () => {},
    statusOf: () => ({ lastHello: null }),
    linkOf: (env: string) => ({
      // Only the counts: setting Work on reads the digest too.
      request: async (method: string, params: unknown) => void (method === "work.use.opened" && sent.push({ env, method, params })),
    }),
  },
}));
vi.mock("./tcserver/workspaces", () => ({
  workspaceStore: { workspace: (id: string) => (id === "w-mac" ? { id, environmentId: "mac" } : undefined) },
}));

const { openWorkView, setWorkOn, workSwitch } = await import("./workSwitch");
const { countWorkView } = await import("./workScreenUse");
const { shell } = await import("../stores/shell");
const { openDigestSheet } = await import("../work/digest/store");

beforeEach(() => {
  sent.length = 0;
  setWorkOn("mac", true);
  setWorkOn("box", true);
});
afterEach(() => {
  workSwitch.reset();
  shell.openWorkPlace(null);
  openDigestSheet(false);
});

// The recorder loads off the first paint: a count lands once that import settles.
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("screen use", () => {
  it("counts a view on its workspace's host, once a view, not when the same view takes its event", async () => {
    openWorkView({ workspaceId: "w-mac", view: "agenda" });
    await settled();
    openWorkView({ workspaceId: "w-mac", view: "agenda", event: "e1" });
    openWorkView({ workspaceId: "w-mac", view: "mail" });
    await settled();
    openWorkView(null);
    await settled();
    expect(sent).toEqual([
      { env: "mac", method: "work.use.opened", params: { kind: "view", what: "agenda", workspaceId: "w-mac" } },
      { env: "mac", method: "work.use.opened", params: { kind: "view", what: "mail", workspaceId: "w-mac" } },
    ]);
  });

  it("counts only the view that shows once the moment's moves settle: a saved view passed on the way is not counted", async () => {
    openWorkView({ workspaceId: "w-mac", view: "mail" });
    openWorkView({ workspaceId: "w-mac", view: "tasks" });
    await settled();
    expect(sent.map((s) => (s.params as { what: string }).what)).toEqual(["tasks"]);
  });

  it("counts a view brought back from under a page, though it never closed", async () => {
    openWorkView({ workspaceId: "w-mac", view: "mail" });
    await settled();
    countWorkView("w-mac", "mail");
    countWorkView("w-mac", "tasks");
    await settled();
    expect(sent.map((s) => (s.params as { what: string }).what)).toEqual(["mail", "mail"]);
  });

  it("counts a place and the Digest sheet once, on the Work home (the box), and not a place already open", async () => {
    shell.openWorkPlace("today");
    shell.openWorkPlace("today");
    shell.openWorkPlace(null);
    openDigestSheet(true);
    openDigestSheet(true);
    await settled();
    expect(sent).toEqual([
      { env: "box", method: "work.use.opened", params: { kind: "digest", what: "digest" } },
      { env: "box", method: "work.use.opened", params: { kind: "place", what: "today" } },
    ]);
  });

  it("sends nothing for a workspace this window does not know, and the open goes on", async () => {
    openWorkView({ workspaceId: "gone", view: "mail" });
    await settled();
    expect(sent).toEqual([]);
  });
});
