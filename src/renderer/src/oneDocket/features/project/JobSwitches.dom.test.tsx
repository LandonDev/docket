// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { registry } from "../../../lib/connection";
import { JobSwitches } from "./JobSwitches";

let transport = "open";
vi.mock("../../../lib/connection", async (original) => ({
  ...(await original<typeof import("../../../lib/connection")>()),
  useEnvironmentStatuses: () => new Map([["home", { transport }]]),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const settings = (over: { oneKind?: boolean; keepThreads?: boolean } = {}) => ({ mayUseDesktop: [], voice: false, windowsVm: true, ...over });
function mount(request: ReturnType<typeof vi.fn>, sector = "cosmic") {
  const link = vi.spyOn(registry, "link").mockReturnValue({ connected: true, request } as never);
  render(<JobSwitches environmentId="home" workspaceId="ws" sector={sector} name="School" />);
  return link;
}
const KIND = "Keep work and code apart";
const KEEP = "Keep threads to this job";
const toggle = (name: string) => screen.findByRole("switch", { name });
const isOn = (el: HTMLElement) => el.getAttribute("aria-checked") === "true";
const set = (patch: object) => ["work.workspace.set", { workspaceId: "ws", patch }, { retry: false }];

it("reads both limits off in one read at the job's home, where nothing is stored, and sets each there", async () => {
  const request = vi.fn().mockResolvedValueOnce(settings()).mockResolvedValueOnce(settings({ oneKind: false })).mockResolvedValueOnce(settings({ oneKind: false, keepThreads: true }));
  const link = mount(request);
  const [kind, keep] = [await toggle(KIND), await toggle(KEEP)];
  expect(link).toHaveBeenCalledWith("home");
  expect(request).toHaveBeenCalledTimes(1);
  expect([isOn(kind), isOn(keep)]).toEqual([false, false]);
  expect(document.getElementById(keep.getAttribute("aria-describedby")!)?.textContent).toBe("Every thread can read them");
  // nothing stored is the default: every thread of the job does work and code, with no press
  expect(document.getElementById(kind.getAttribute("aria-describedby")!)?.textContent).toBe("Threads do work and code");
  fireEvent.click(kind);
  await screen.findByText("Saved");
  // the switch is his limit: on stores his off
  expect(request).toHaveBeenLastCalledWith(...set({ oneKind: false }));
  expect(document.getElementById(kind.getAttribute("aria-describedby")!)?.textContent).toBe("New threads do work or code");
  fireEvent.click(keep);
  await waitFor(() => expect(request).toHaveBeenLastCalledWith(...set({ keepThreads: true })));
  await screen.findByText("Only this job and its linked repos read them");
  expect([isOn(kind), isOn(keep)]).toEqual([true, true]);
});

it("Purdue shows the limit alone, on from the start, and asks once before it opens its threads", async () => {
  const request = vi.fn().mockResolvedValueOnce(settings()).mockResolvedValueOnce(settings({ keepThreads: false }));
  mount(request, "purdue");
  const keep = await toggle(KEEP);
  expect(isOn(keep)).toBe(true);
  // its wall stands both ways, and the line and the question say both
  expect(screen.getByText("Only this job and its linked repos read each other")).toBeTruthy();
  expect(screen.queryByRole("switch", { name: KIND })).toBeNull();
  fireEvent.click(keep);
  fireEvent.click(within(await screen.findByRole("alertdialog", { name: "Turn off Keep threads to this job?" })).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(isOn(keep)).toBe(true);
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(keep);
  expect((await screen.findByRole("alertdialog")).textContent).toContain("School’s threads and your others can then read each other, quoted mail included.");
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Turn off" }));
  await waitFor(() => expect(request).toHaveBeenLastCalledWith(...set({ keepThreads: false })));
  await waitFor(() => expect(isOn(keep)).toBe(false));
  expect(screen.getByText("Its threads and others read each other")).toBeTruthy();
});

it("two quick presses that both fail end on what the home has", async () => {
  const fails: (() => void)[] = [];
  const request = vi.fn().mockResolvedValueOnce(settings()).mockImplementation(() => new Promise((_, no) => fails.push(() => no(new Error("forbidden: only the owner decides")))));
  mount(request);
  const keep = await toggle(KEEP);
  await act(async () => void fireEvent.click(keep));
  await act(async () => void fireEvent.click(keep));
  expect(fails).toHaveLength(2);
  await act(async () => fails.forEach(fail => fail()));
  await screen.findByRole("alert");
  expect(isOn(keep)).toBe(false);
});

it("a home on an older version says what to do, and the switch goes back", async () => {
  mount(vi.fn().mockResolvedValue(settings()));
  const keep = await toggle(KEEP);
  fireEvent.click(keep);
  expect((await screen.findByRole("alert")).textContent).toBe("Update its home computer first.");
  expect(isOn(keep)).toBe(false);
});

it("a read that failed asks again by itself as the home comes back", async () => {
  transport = "closed";
  const request = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(settings({ keepThreads: true }));
  vi.spyOn(registry, "link").mockReturnValue({ connected: true, request } as never);
  const job = () => <JobSwitches environmentId="home" workspaceId="ws" sector="cosmic" name="School" />;
  const { rerender } = render(job());
  await screen.findByRole("button", { name: "Retry" });
  transport = "open";
  rerender(job());
  expect(isOn(await toggle(KEEP))).toBe(true);
});

it("a read that fails is one line with one Retry, and a retry reads again", async () => {
  const request = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(settings({ oneKind: false }));
  mount(request);
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  expect(isOn(await toggle(KIND))).toBe(true);
});

it("shows his stored off as the limit on, takes it away with one press, and names no kind of thread", async () => {
  const request = vi.fn().mockResolvedValueOnce(settings({ oneKind: false })).mockResolvedValueOnce(settings({ oneKind: true }));
  mount(request);
  const kind = await toggle(KIND);
  expect(isOn(kind)).toBe(true);
  fireEvent.click(kind);
  await waitFor(() => expect(request).toHaveBeenLastCalledWith(...set({ oneKind: true })));
  await waitFor(() => expect(isOn(kind)).toBe(false));
  expect(document.body.textContent).not.toMatch(/Work thread|code thread|project thread|kind of thread/i);
});
