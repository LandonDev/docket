// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { PublishStatus } from "@server/shared/contract-host";
import type { SyncStatus } from "@server/shared/syncStatus";
import { registry, type Link } from "../../../lib/connection";

/**
 * Sync and Publish (docs/agents/settings.md "The pages: computers"): Sync names every computer it keeps the same, asks
 * before sending the agent settings, and opens the conflict copies only while there are any; Publish shows only where
 * the release folder holds a Docket checkout, and words a new release.
 */

const confirms: { title: string; body?: string }[] = [];
let answer = true;
vi.mock("../../../chrome/ConfirmDialog", async (original) => ({
  ...(await original<typeof import("../../../chrome/ConfirmDialog")>()),
  confirmAction: async (request: { title: string; body?: string }) => {
    confirms.push(request);
    return answer;
  },
}));

const { SyncLine, SyncPage, conflictWords, memoryWords, namesWords, noteName, syncRowWords } = await import("./SyncPage");
let stops = 0;
vi.mock("../../../lib/hostJobs", async (original) => ({
  ...(await original<typeof import("../../../lib/hostJobs")>()),
  watchJob: () => {},
  stopPublish: async () => void stops++,
}));
const { PublishPage, newReleaseWords, publishable, publishShown } = await import("./PublishPage");

const rec = (over: Partial<SyncStatus> = {}): SyncStatus => ({ kind: "memory", host: "local", state: "in-step", at: Date.now() - 120_000, tried: null, pending: null, detail: null, ...over });
const env = (id: string, name: string) => ({ id, name, connected: true, running: false, files: 3, sets: null, syncedAt: Date.now() - 120_000, lastAttemptAt: null, error: null });
let answers: Record<string, unknown> = {};
const requests: { method: string; params: unknown }[] = [];
const link = {
  environmentId: "local",
  connected: true,
  onOpen: () => () => {},
  onPush: () => () => {},
  onClose: () => () => {},
  request: (method: string, params: unknown) => {
    requests.push({ method, params });
    const value = answers[method];
    return value === undefined ? Promise.reject(new Error(`no ${method}`)) : Promise.resolve(typeof value === "function" ? value(params) : value);
  },
} as unknown as Link;
const ENVIRONMENTS = [
  { id: "local", name: "This Mac", routes: [] },
  { id: "env_box", name: "The box", routes: [] },
  { id: "env_pc", name: "PURDUE-LT", routes: [] },
];

beforeEach(() => {
  Object.assign(registry, { primary: () => link, link: () => link, linkOf: () => link, environmentsSnapshot: () => ENVIRONMENTS });
  answers = {
    "harness.status": { enabled: false, skipped: 2, environments: [env("env_box", "The box"), env("env_pc", "PURDUE-LT")], pathMap: { roots: {}, prefixes: {} } },
    "memory.status": { enabled: true, skipped: 0, environments: [{ ...env("env_box", "The box"), conflicts: 0 }], conflicts: [] },
    "harness.settings.set": (p: { enabled: boolean }) => ({ ...(answers["harness.status"] as object), enabled: p.enabled }),
    "sync.status": {
      computers: [
        { environmentId: "local", name: "This Mac", link: "up", records: [rec({ kind: "harness" }), rec({ kind: "memory", state: "behind" })] },
        { environmentId: "env_pc", name: "PURDUE-LT", link: "up", records: [rec({ kind: "accounts", host: "env_pc" })] },
        { environmentId: "env_box", name: "The box", link: "up", own: true, records: [] },
      ],
    },
  };
});
afterEach(() => {
  cleanup();
  confirms.length = 0;
  requests.length = 0;
  answer = true;
});
const flush = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
};

describe("Sync", () => {
  it("names the computers it keeps the same, in its line and in the agent settings' row", async () => {
    render(
      <>
        <SyncLine />
        <SyncPage />
      </>,
    );
    await flush();
    expect(screen.getByText("This Mac keeps the box and PURDUE-LT the same as itself.")).toBeTruthy();
    // The page's line names the computers; the row does not say them again.
    expect(screen.getByText("This Mac's Claude Code, Codex and Muse settings, the newest of each file. 2 files stay here.")).toBeTruthy();
    // no conflict copies and nothing held: no row for them
    expect(document.querySelector("[data-setting='sync.conflicts']")).toBeNull();
    expect(document.querySelector("[data-setting='sync.held']")).toBeNull();
    expect(document.querySelectorAll("[data-synced]")).toHaveLength(2);
  });


  it("on the giver, says what another computer changed and lands it on Take", async () => {
    const held = { ...(answers["harness.status"] as { environments: object[] }) };
    answers["harness.status"] = { ...held, environments: [{ ...env("env_box", "The box"), held: { files: 3, from: ["Mac mini"] } }] };
    answers["harness.take"] = { ...held, environments: [{ ...env("env_box", "The box"), held: { files: 0, from: [] } }] };
    render(<SyncPage />);
    await flush();
    const row = document.querySelector("[data-setting='sync.held']")!;
    expect(row.textContent).toContain("3 files from Mac mini");
    await act(async () => fireEvent.click(within(row as HTMLElement).getByRole("button", { name: "Take" })));
    await flush();
    expect(requests.filter((r) => r.method === "harness.take")).toHaveLength(1);
    expect(document.querySelector("[data-setting='sync.held']")).toBeNull();
  });

  it("asks before sending the agent settings, naming every computer that receives them", async () => {
    answer = false;
    render(<SyncPage />);
    await flush();
    fireEvent.click(screen.getByLabelText("Agent settings"));
    await flush();
    expect(confirms[0]).toEqual(expect.objectContaining({ title: "Keep agent settings the same as the box and PURDUE-LT?" }));
    expect(requests.some((r) => r.method === "harness.settings.set")).toBe(false);
    answer = true;
    fireEvent.click(screen.getByLabelText("Agent settings"));
    await flush();
    expect(requests.filter((r) => r.method === "harness.settings.set")).toEqual([{ method: "harness.settings.set", params: { enabled: true } }]);
  });

  it("keeps Agents' memory in view: bones while its own read is out, its failure with Retry, absent only without memory sync", async () => {
    answers["memory.status"] = () => new Promise(() => {});
    render(<SyncPage />);
    await act(async () => {});
    const waiting = document.querySelector("[data-setting='sync.memory']")!;
    expect(waiting.textContent).toContain("Agents' memory");
    expect(waiting.querySelector("[data-region][data-bones] [skullet-loading] [role=switch]")).not.toBeNull();
    expect(screen.getByLabelText("Agent settings")).toBeTruthy();
    cleanup();
    // Refused: the row stays, says so, and its Retry reads again.
    answers["memory.status"] = () => Promise.reject(new Error("The computer did not answer"));
    render(<SyncPage />);
    await act(async () => {});
    await act(async () => {});
    const failed = document.querySelector("[data-setting='sync.memory']")!;
    expect(failed.textContent).toContain("did not answer.");
    answers["memory.status"] = { enabled: true, skipped: 0, environments: [], conflicts: [] };
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Retry" })));
    await act(async () => {});
    expect(screen.getByLabelText("Agents' memory")).toBeTruthy();
    cleanup();
    // A server from before memory sync: no row at all.
    answers["memory.status"] = () => Promise.reject(new Error("unknown method memory.status"));
    render(<SyncPage />);
    await act(async () => {});
    await act(async () => {});
    expect(document.querySelector("[data-setting='sync.memory']")).toBeNull();
  });

  it("names each conflict copy as its note, in the row's face, with a plain Reveal and no path anywhere", async () => {
    const of = ".claude/projects/-srv-agents-work-temp-code/memory/box-dev-loop.md";
    answers["memory.status"] = {
      enabled: true,
      skipped: 0,
      environments: [{ ...env("env_box", "The box"), conflicts: 1 }],
      conflicts: [{ path: `/Users/landon/${of}.box-conflict`, of, host: "The box", at: Date.now() - 60_000 }],
    };
    render(<SyncPage />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Conflict copies" }));
    const dialog = await screen.findByRole("dialog", { name: "Conflict copies" });
    const title = within(dialog).getByText("box-dev-loop");
    expect(title.className).not.toContain("font-mono");
    expect(dialog.textContent).not.toContain(".claude");
    expect(dialog.querySelector(".font-mono")).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Reveal" })).toBeTruthy();
    expect(noteName("notes\\Plan.MD")).toBe("Plan");
  });

  it("hides Agents' memory only for an unknown method: a bad request is said with Retry", async () => {
    answers["memory.status"] = () => Promise.reject(new Error("bad request"));
    render(<SyncPage />);
    await act(async () => {});
    await act(async () => {});
    expect(document.querySelector("[data-setting='sync.memory']")?.textContent).toContain("Bad request");
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("lists every computer that keeps a sync record, from the box's answer, and Sync now asks for that computer (L1a)", async () => {
    answers["sync.now"] = (p: { host: string }) => ({ computers: [{ environmentId: p.host, name: "PURDUE-LT", link: "up", records: [rec({ kind: "accounts", host: p.host, state: "syncing" })] }] });
    render(<SyncPage />);
    await flush();
    const rows = [...document.querySelectorAll("[data-synced]")];
    expect(rows.map((r) => r.getAttribute("data-synced"))).toEqual(["local", "env_pc"]);
    expect(rows[0].textContent).toContain("This Mac, agents' memory behind");
    expect(rows[1].textContent).toContain("In step, synced 2m ago");
    fireEvent.click(within(rows[1] as HTMLElement).getByRole("button", { name: "Sync now" }));
    await flush();
    expect(requests.filter((r) => r.method === "sync.now")).toEqual([{ method: "sync.now", params: { host: "env_pc" } }]);
    expect(document.querySelector("[data-synced='env_pc']")?.textContent).toContain("Syncing…");
  });

  it("opens a computer's checkouts from its row, only where it keeps them (L4)", async () => {
    answers["sync.status"] = {
      computers: [
        { environmentId: "local", name: "This Mac", link: "up", records: [rec({ kind: "checkouts", state: "behind", pending: 1 })] },
        { environmentId: "env_pc", name: "PURDUE-LT", link: "up", records: [rec({ kind: "accounts", host: "env_pc" }), rec({ kind: "checkouts", host: "env_pc", state: "off" })] },
      ],
    };
    answers["checkouts.list"] = { projects: [], picks: {} };
    render(<SyncPage />);
    await flush();
    expect(document.querySelector("[data-synced='local']")?.textContent).toContain("checkouts behind");
    expect(screen.queryByRole("button", { name: "PURDUE-LT's checkouts" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "This Mac's checkouts" }));
    await flush();
    expect(screen.getByRole("dialog").textContent).toContain("No project is linked across computers yet");
  });

  it("stands in its rows' shape while the box's answer is out, and says a failed read with Retry", async () => {
    answers["sync.status"] = () => new Promise(() => {});
    render(<SyncPage />);
    await flush();
    expect(document.querySelectorAll("[data-synced]")).toHaveLength(0);
    expect(screen.queryByText("No other computer is linked")).toBeNull();
    expect(screen.queryByRole("button", { name: "Sync now" })).toBeNull();
    cleanup();
    answers["sync.status"] = () => Promise.reject(new Error("The computer did not answer"));
    render(<SyncPage />);
    await flush();
    expect(screen.getAllByRole("button", { name: "Retry" }).length).toBeGreaterThan(0);
  });

  it("counts the computers the memory is kept the same on", () => {
    expect(memoryWords(2)).toBe("Kept the same both ways.");
    expect(memoryWords(3)).toBe("Kept the same on all three, both ways.");
  });

  it("says a computer's sync as one line: the worst state leads, a failure is the red line by its kind", () => {
    const now = 1_000_000;
    const r = (over: Partial<SyncStatus>) => rec({ at: now - 60_000, ...over });
    expect(syncRowWords([r({ kind: "harness" }), r({ kind: "skills", at: now - 120_000 })], now)).toEqual({ words: "In step, synced 1m ago", error: null });
    expect(syncRowWords([r({ kind: "harness", state: "off" })], now).words).toBe("Nothing syncs");
    expect(syncRowWords([r({ kind: "harness", state: "behind" }), r({ kind: "skills", state: "behind" })], now).words).toBe("Agent settings and skills behind");
    expect(syncRowWords([r({ state: "conflict", pending: 2 }), r({ kind: "skills", state: "syncing" })], now).words).toBe("Syncing…");
    expect(syncRowWords([r({ state: "conflict", pending: 1 })], now).words).toBe("1 note differs. Both copies are kept.");
    expect(syncRowWords([r({ state: "offline" }), r({ kind: "skills", state: "offline" })], now).words).toBe("Offline");
    expect(syncRowWords([r({ state: "failed", detail: "ENOSPC" }), r({ kind: "skills" })], now)).toEqual({ words: "In step, synced 1m ago", error: "Agents' memory: ENOSPC" });
    expect(syncRowWords([r({ kind: "harness", state: "not-allowed" })], now)).toEqual({ words: null, error: "Agent settings: the box does not allow it" });
    expect(conflictWords(1)).toBe("1 note differs. Both copies are kept.");
  });

  it("joins names as a sentence does", () => {
    expect(namesWords(["the box"])).toBe("the box");
    expect(namesWords(["the box", "PURDUE-LT", "MacBook Air"])).toBe("the box, PURDUE-LT and MacBook Air");
  });
});

describe("Publish", () => {
  const status = (over: Partial<PublishStatus> = {}): PublishStatus =>
    ({ job: "publish", phase: "idle", checkout: "~/x", readable: true, branch: "master", dirty: false, version: "1.0.400", masterVersion: "1.0.400", publishedVersion: "1.0.399", commits: [], notes: "", refusal: null, ...over }) as PublishStatus;

  it("shows only where the release folder holds a Docket checkout", () => {
    expect(publishable(status())).toBe(true);
    expect(publishable(status({ readable: false }))).toBe(false);
    expect(publishable(status({ version: null }))).toBe(false);
    expect(publishable(null)).toBe(false);
    // A Mac that never had a checkout has no Publish; one that had keeps the page when the folder is set wrong,
    // since the field that mends it is on the page.
    expect(publishShown(status({ readable: false }), false)).toBe(false);
    expect(publishShown(status({ readable: false }), true)).toBe(true);
    expect(publishShown(status(), false)).toBe(true);
    expect(publishShown(null, true)).toBe(false);
  });

  it("words a new release", () => {
    expect(newReleaseWords(status())).toBe("1.0.400, last published 1.0.399");
    expect(newReleaseWords(status({ dirty: true, branch: "fix" }))).toBe("1.0.400, last published 1.0.399, from a side branch, with changes not committed");
    expect(newReleaseWords(status({ readable: false, refusal: null }))).toBe("~/x is not a Docket checkout");
  });

  it("stands in its shape while it reads, and a failed read is one line with Retry and no field", async () => {
    answers["host.publishStatus"] = () => new Promise(() => {});
    const { container, unmount } = render(<PublishPage />);
    expect(container.querySelectorAll("[data-slot=page-row-skeleton]")).toHaveLength(2);
    expect(screen.queryByLabelText("Release folder")).toBeNull();
    unmount();
    answers["host.publishStatus"] = () => Promise.reject(new Error("The computer did not answer"));
    render(<PublishPage />);
    await flush();
    expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(1);
    expect(screen.queryByLabelText("Release folder")).toBeNull();
    expect(screen.queryByText("Publish…")).toBeNull();
  });

  it("says a running publish on its row, whose press is Stop…, which asks first", async () => {
    answers["host.publishStatus"] = status({ phase: "running", target: "1.0.400", stoppable: true } as Partial<PublishStatus>);
    render(<PublishPage />);
    await flush();
    expect(screen.getByText("Publishing 1.0.400…")).toBeTruthy();
    expect(screen.queryByText("Publish…")).toBeNull();
    answer = false;
    fireEvent.click(screen.getByText("Stop…"));
    await flush();
    expect(confirms.at(-1)).toEqual(expect.objectContaining({ title: "Stop the publish?", body: "The release is left half made." }));
    expect(stops).toBe(0);
  });

  it("leaves what runs to the log's own line once the log is drawn, keeping Stop… on the row", async () => {
    const { hostJobsStore } = await import("../../../lib/hostJobs");
    const running = { job: "publish", phase: "running", target: "1.0.400", startedAt: 1, finishedAt: null, exit: null, stoppable: true };
    hostJobsStore.setState({ jobs: { "local:publish": { environmentId: "local", job: "publish", status: running, text: "Signing Docket.app\n" } } } as never);
    answers["host.publishStatus"] = status({ phase: "running", target: "1.0.400", stoppable: true } as Partial<PublishStatus>);
    render(<PublishPage />);
    await flush();
    expect(document.querySelector("[data-setting='publish.new']")?.textContent).not.toContain("Publishing 1.0.400…");
    expect(screen.getByText("Stop…")).toBeTruthy();
    hostJobsStore.setState({ jobs: {} } as never);
  });

  it("says where releases run from New threads' row, and goes there, only with a Mac among two computers", async () => {
    const { OPEN_SETTINGS_EVENT } = await import("../../../lib/monaco/debugTab");
    const mac = { id: "env_mac", name: "MacBook Pro", platform: "darwin", online: true };
    const box = { id: "env_box", name: "The box", platform: "linux", online: true };
    answers["host.publishStatus"] = status();
    answers["hosts.get"] = { settings: { order: [], releaseMac: "env_mac" }, overridden: true, computers: [mac, box] };
    render(<PublishPage />);
    await flush();
    const row = document.querySelector("[data-setting='publish.releaseMac']");
    expect(row?.textContent).toContain("MacBook Pro");
    const opened: unknown[] = [];
    const hear = (e: Event) => opened.push((e as CustomEvent).detail);
    window.addEventListener(OPEN_SETTINGS_EVENT, hear);
    fireEvent.click(screen.getByRole("button", { name: "Choose where releases run, in New threads" }));
    window.removeEventListener(OPEN_SETTINGS_EVENT, hear);
    expect(opened).toEqual(["defaults"]);
    cleanup();
    answers["hosts.get"] = { settings: { order: [], releaseMac: null }, overridden: false, computers: [box, { ...box, id: "env_pc", name: "PURDUE-LT", platform: "win32" }] };
    render(<PublishPage />);
    await flush();
    expect(document.querySelector("[data-setting='publish.releaseMac']")).toBeNull();
  });
});
