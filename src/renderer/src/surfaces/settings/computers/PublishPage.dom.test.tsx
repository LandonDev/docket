// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { PublishStatus } from "@server/shared/contract-host";
import { registry, type Link } from "../../../lib/connection";

/**
 * Publish (docs/agents/settings.md "The pages: computers"): it shows only where the release folder holds a Docket
 * checkout, and words a new release. Sync is the Computers place's view (surfaces/computers/SyncView.dom.test.tsx).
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

let stops = 0;
vi.mock("../../../lib/hostJobs", async (original) => ({
  ...(await original<typeof import("../../../lib/hostJobs")>()),
  watchJob: () => {},
  stopPublish: async () => void stops++,
}));
const { PublishPage, newReleaseWords, publishable, publishShown } = await import("./PublishPage");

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
  answers = {};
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
