import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceLayout } from "@shared/workspaceLayout";
import type { WorkspaceMeta } from "./tcserver/types";

type Answer = { workspaceLayout: WorkspaceLayout; follow: boolean };
type Push = { push: string; workspaceLayout?: WorkspaceLayout; follow?: boolean };

/** A host link that answers as the server does: `get` the record, `set` merges a partial record. */
function hostLink(start: Answer | Error) {
  let host = start;
  const pushes: ((push: Push) => void)[] = [];
  const sets: WorkspaceLayout[] = [];
  const link = {
    connected: true,
    onOpen: () => () => {},
    onPush: (listener: (push: Push) => void) => (pushes.push(listener), () => {}),
    request: async (method: string, params: { workspaceLayout?: WorkspaceLayout }) => {
      if (method === "remote.status") return { environmentId: "env-mac" };
      if (host instanceof Error) throw host;
      if (method === "workspaceLayout.set") {
        sets.push(params.workspaceLayout!);
        const { mergeWorkspaceLayout } = await import("@shared/workspaceLayout");
        host = { ...host, workspaceLayout: mergeWorkspaceLayout(host.workspaceLayout, params.workspaceLayout!) };
      }
      return host;
    },
  };
  return { link, sets, push: (push: Push) => pushes.forEach((listener) => listener(push)) };
}

/** Answers wait on the record's schema, a lazy import (zod stays out of the first paint), and then on each other. */
const settle = async () => {
  await vi.dynamicImportSettled();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

/** A window's storage, kept across "windows" (module reloads) in one test. */
function storage() {
  const rows = new Map<string, string>();
  return {
    getItem: (key: string) => rows.get(key) ?? null,
    setItem: (key: string, value: string) => void rows.set(key, value),
    removeItem: (key: string) => void rows.delete(key),
  };
}

let mod: typeof import("./workspaceScheme");
beforeEach(async () => {
  vi.stubGlobal("localStorage", storage());
  vi.resetModules();
  mod = await import("./workspaceScheme");
});

describe("the rule", () => {
  it("is dark everywhere but Purdue's job, and dark for a place in no workspace", () => {
    expect(mod.defaultScheme("job:purdue")).toBe("light");
    expect(mod.defaultScheme("job:other")).toBe("dark");
    expect(mod.defaultScheme("code:repo")).toBe("dark");
    expect(mod.defaultScheme(null)).toBe("dark");
  });
});

describe("a workspace's choice", () => {
  it("is unknown until the host answers, then his choice or the rule", async () => {
    expect(mod.workspaceChoice("job:purdue")).toBeUndefined();
    expect(mod.workspaceChoice(null)).toBe("dark");
    const { link } = hostLink({ workspaceLayout: { workspaces: { "code:repo": { scheme: { value: "light", at: 5 } } } }, follow: false });
    mod.startWorkspaceSchemes(link as never);
    await settle();
    expect(mod.workspaceChoice("job:purdue")).toBe("light");
    expect(mod.workspaceChoice("job:other")).toBe("dark");
    expect(mod.workspaceChoice("code:repo")).toBe("light");
  });

  it("is his to change: sent to the host as one stamped field, newest wins", async () => {
    const { link, sets } = hostLink({ workspaceLayout: { workspaces: { "job:purdue": { scheme: { value: "light", at: 5 } } } }, follow: false });
    mod.startWorkspaceSchemes(link as never);
    await settle();
    const heard = vi.fn();
    mod.onWorkspaceSchemes(heard);
    expect(mod.schemeEditable("job:purdue")).toBe(true);
    mod.setWorkspaceScheme("job:purdue", "dark");
    expect(mod.workspaceChoice("job:purdue")).toBe("dark");
    expect(heard).toHaveBeenCalled();
    await settle();
    expect(sets).toHaveLength(1);
    const sent = sets[0].workspaces?.["job:purdue"]?.scheme;
    expect(sent?.value).toBe("dark");
    expect(sent!.at).toBeGreaterThan(5);
    // The same choice again sends nothing.
    mod.setWorkspaceScheme("job:purdue", "dark");
    await settle();
    expect(sets).toHaveLength(1);
  });

  it("takes a newer choice made on another computer, and keeps a newer one made here", async () => {
    const { link, push } = hostLink({ workspaceLayout: { workspaces: { "code:repo": { scheme: { value: "dark", at: 10 } } } }, follow: false });
    mod.startWorkspaceSchemes(link as never);
    await settle();
    push({ push: "workspaceLayout", workspaceLayout: { workspaces: { "code:repo": { scheme: { value: "light", at: 20 } } } }, follow: false });
    await settle();
    expect(mod.workspaceChoice("code:repo")).toBe("light");
    push({ push: "workspaceLayout", workspaceLayout: { workspaces: { "code:repo": { scheme: { value: "system", at: 15 } } } }, follow: false });
    await settle();
    expect(mod.workspaceChoice("code:repo")).toBe("light");
  });

  it("is followed, never written, on a given or managed computer", async () => {
    const { link, sets } = hostLink({ workspaceLayout: { workspaces: { "code:repo": { scheme: { value: "light", at: 3 } } } }, follow: true });
    mod.startWorkspaceSchemes(link as never);
    await settle();
    expect(mod.workspaceChoice("code:repo")).toBe("light");
    expect(mod.schemeEditable("code:repo")).toBe(false);
    mod.setWorkspaceScheme("code:repo", "dark");
    await settle();
    expect(sets).toHaveLength(0);
    expect(mod.workspaceChoice("code:repo")).toBe("light");
  });

  it("falls to the rule where the host refuses the record or clears it", async () => {
    const refused = hostLink(new Error("forbidden"));
    mod.startWorkspaceSchemes(refused.link as never);
    await settle();
    expect(mod.workspaceChoice("job:purdue")).toBe("light");
    expect(mod.schemeEditable("job:purdue")).toBe(false);

    vi.resetModules();
    mod = await import("./workspaceScheme");
    const cleared = hostLink({ workspaceLayout: { workspaces: { "job:purdue": { scheme: { value: "dark", at: 3 } } } }, follow: false });
    mod.startWorkspaceSchemes(cleared.link as never);
    await settle();
    expect(mod.workspaceChoice("job:purdue")).toBe("dark");
    cleared.push({ push: "workspaceLayout.clear" });
    await settle();
    expect(mod.workspaceChoice("job:purdue")).toBe("light");
  });

  it("cannot be set on a window's own key or with no key", async () => {
    const { link } = hostLink({ workspaceLayout: {}, follow: false });
    mod.startWorkspaceSchemes(link as never);
    await settle();
    expect(mod.schemeEditable("code:local:w1")).toBe(false);
    expect(mod.schemeEditable(null)).toBe(false);
  });
});

describe("a key that moves", () => {
  it("wears a choice made under a copy's wire key under its link's key (Classic: the record's link hints)", async () => {
    const { link } = hostLink({
      workspaceLayout: {
        workspaces: { "code:env-box:w1": { scheme: { value: "light", at: 5 } } },
        links: { "code:env-box:w1": { value: "code:L1", at: 6 } },
      },
      follow: false,
    });
    mod.startWorkspaceSchemes(link as never);
    await settle();
    expect(mod.workspaceChoice("code:L1")).toBe("light");
  });

  it("wears it through One Docket's moves, and a newer choice under the link's key wins", async () => {
    const { link, push, sets } = hostLink({
      workspaceLayout: { workspaces: { "code:env-box:w1": { scheme: { value: "light", at: 5 } } } },
      follow: false,
    });
    mod.startWorkspaceSchemes(link as never);
    await settle();
    expect(mod.workspaceChoice("code:L1")).toBe("dark");
    mod.moveSchemeKeys(new Map([["code:env-box:w1", "code:L1"]]));
    expect(mod.workspaceChoice("code:L1")).toBe("light");
    push({ push: "workspaceLayout", workspaceLayout: { workspaces: { "code:L1": { scheme: { value: "system", at: 9 } } } }, follow: false });
    await settle();
    expect(mod.workspaceChoice("code:L1")).toBe("system");
    // An older choice under the link's key loses to the copy's newer one.
    mod.moveSchemeKeys(new Map([["code:env-box:w2", "code:L2"]]));
    push({
      push: "workspaceLayout",
      workspaceLayout: { workspaces: { "code:L2": { scheme: { value: "dark", at: 1 } }, "code:env-box:w2": { scheme: { value: "light", at: 2 } } } },
      follow: false,
    });
    await settle();
    expect(mod.workspaceChoice("code:L2")).toBe("light");
    // A change is written under the key the choice is worn under.
    mod.setWorkspaceScheme("code:L2", "dark");
    await settle();
    expect(Object.keys(sets.at(-1)!.workspaces!)).toEqual(["code:L2"]);
    expect(mod.workspaceChoice("code:L2")).toBe("dark");
  });

  it("is undone when the copy is seen on its own again", async () => {
    const { link } = hostLink({
      workspaceLayout: {
        workspaces: { "code:env-box:w1": { scheme: { value: "light", at: 5 } } },
        links: { "code:env-box:w1": { value: "code:L1", at: 6 } },
      },
      follow: false,
    });
    mod.startWorkspaceSchemes(link as never);
    await settle();
    mod.moveSchemeKeys(new Map([["code:env-box:w1", "code:env-box:w1"]]));
    expect(mod.workspaceChoice("code:L1")).toBe("dark");
    expect(mod.workspaceChoice("code:env-box:w1")).toBe("light");
  });
});

describe("the window's copy of the choices", () => {
  const reopen = async () => {
    vi.resetModules();
    mod = await import("./workspaceScheme");
  };

  it("lets the next window wear a choice before the host answers", async () => {
    const { link } = hostLink({ workspaceLayout: { workspaces: { "code:L1": { scheme: { value: "light", at: 5 } } } }, follow: false });
    mod.startWorkspaceSchemes(link as never);
    await settle();
    await reopen();
    expect(mod.workspaceChoice("code:L1")).toBe("light");
    expect(mod.workspaceChoice("job:purdue")).toBe("light");
    expect(mod.workspaceChoice("job:other")).toBe("dark");
    // It is only a copy: nothing is written from it.
    expect(mod.schemeEditable("code:L1")).toBe(false);
  });

  it("is dropped when the host refuses or clears the record, and after thirty days", async () => {
    const first = hostLink({ workspaceLayout: { workspaces: { "job:purdue": { scheme: { value: "dark", at: 5 } } } }, follow: false });
    mod.startWorkspaceSchemes(first.link as never);
    await settle();
    first.push({ push: "workspaceLayout.clear" });
    await reopen();
    expect(mod.workspaceChoice("job:purdue")).toBeUndefined();

    const second = hostLink({ workspaceLayout: { workspaces: { "job:purdue": { scheme: { value: "dark", at: 5 } } } }, follow: false });
    mod.startWorkspaceSchemes(second.link as never);
    await settle();
    vi.useFakeTimers({ now: Date.now() + 31 * 24 * 60 * 60 * 1000 });
    await reopen();
    expect(mod.workspaceChoice("job:purdue")).toBeUndefined();
    vi.useRealTimers();
  });
});

describe("workspaceKeyOf", () => {
  const row = (extra: Partial<WorkspaceMeta>): WorkspaceMeta =>
    ({ environmentId: "local", id: "w1", name: "w1", path: "/w1", git: true, createdAt: 1, ...extra }) as WorkspaceMeta;

  it("names a job by its sector, a repo by its link, and either by its host's id once known", async () => {
    expect(mod.workspaceKeyOf(row({ kind: "work", sector: "purdue" } as Partial<WorkspaceMeta>))).toBe("job:purdue");
    expect(mod.workspaceKeyOf(row({ linkId: "L1" } as Partial<WorkspaceMeta>))).toBe("code:L1");
    expect(mod.workspaceKeyOf(row({ environmentId: "env-box" }))).toBe("code:env-box:w1");
    // A row of this window's own host waits for its id.
    expect(mod.workspaceKeyOf(row({}))).toBeNull();
    const { link } = hostLink({ workspaceLayout: {}, follow: false });
    mod.startWorkspaceSchemes(link as never);
    await settle();
    expect(mod.workspaceKeyOf(row({}))).toBe("code:env-mac:w1");
    expect(mod.workspaceKeyOf(row({ kind: "work" } as Partial<WorkspaceMeta>))).toBe("job:env-mac:w1");
  });
});
