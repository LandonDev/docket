// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { EnvLink } from "../../../lib/connection/link";
import { registry } from "../../../lib/connection/registry";
import { frameCovered } from "../../../lib/paneCover";
import type { FramePorts } from "../../ports";
import { openAwayHistory } from "./door";
import entry from "./entry";

const row = {
  sessionId: "a",
  seq: 9,
  ts: 1700000000000,
  title: "Renewals",
  workspace: "Finance",
  project: "Annual",
  threadType: "implementation",
  provider: "codex",
  model: "gpt-5.6-sol",
  away: { kind: "decision", text: "Kept the draft because the price changed." },
};
const results = {
  host: "box",
  rows: [row, { ...row, sessionId: "b", title: "Schedule", away: { kind: "approval", text: "Buy plan" } }],
  next: null,
};
const stop = () => () => {};
function setup(request = vi.fn().mockResolvedValue(results)) {
  const link = {
    environmentId: "box",
    connected: true,
    transport: { hello: { environmentId: "box", name: "Studio", features: ["away.history"] } },
    request,
    onOpen: stop,
    onClose: stop,
    onPush: stop,
  } as unknown as EnvLink;
  vi.spyOn(registry, "onLink").mockImplementation((fn) => {
    fn(link, "added");
    return () => {};
  });
  let route: ReturnType<FramePorts["getRoute"]> = { version: 2, kind: "chats", workspaceKey: "chats" };
  const openThread = vi.fn((thread: Parameters<FramePorts["openThread"]>[0]) => {
    route = { version: 2, kind: "thread", thread };
  });
  const Slot = entry.slots.awayHistory;
  render(
    <div className="one-window">
      <button className="one-pages">Pages</button>
      <Slot ports={{ openThread, getRoute: () => route } as unknown as FramePorts} />
      <textarea defaultValue="Draft" />
    </div>,
  );
  // Pages is the door. The top row holds no Away history control of its own.
  const trigger = screen.getByRole("button", { name: "Pages" });
  expect(screen.queryByRole("button", { name: /Away history/ })).toBeNull();
  expect(request).not.toHaveBeenCalled();
  open();
  return { trigger, request, openThread };
}
const open = () => act(() => openAwayHistory());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("opens only by request, searches the reason, host and workspace, and routes to the source", async () => {
  const { trigger, request, openThread } = setup();
  expect(trigger.closest("[data-show-away]")).toBeTruthy();
  const field = screen.getByRole("textbox", { name: "Search Away history" });
  expect(document.activeElement).toBe(field);
  expect(frameCovered()).toBe(true);
  await screen.findByText("Renewals");
  expect(screen.getAllByRole("time")).toHaveLength(2);
  expect(screen.getByText("Skipped while away")).toBeTruthy();
  fireEvent.change(field, { target: { value: "STUDIO changed finance renewals" } });
  expect(screen.queryByText("Skipped while away")).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(field, { key: "Enter", isComposing: true });
  expect(openThread).not.toHaveBeenCalled();
  fireEvent.keyDown(field, { key: "ArrowDown" });
  expect(document.activeElement?.textContent).toContain("Renewals");
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(document.activeElement).toBe(trigger);
  expect(trigger.closest("[data-show-away]")).toBeNull();
  expect(frameCovered()).toBe(false);
  expect(screen.getByDisplayValue("Draft")).toBeTruthy();
  open();
  fireEvent.click(await screen.findByText("Schedule"));
  expect(openThread).toHaveBeenCalledWith({ host: "box", sessionId: "b" });
  expect(trigger.closest("[data-show-away]")).toBeNull();
  expect(frameCovered()).toBe(false);
  expect(request.mock.calls.every((args) => args[0] === "away.history")).toBe(true);
});

it("distinguishes a failed read, no history and no matches, and retries without navigating", async () => {
  const { openThread } = setup(
    vi
      .fn()
      .mockRejectedValueOnce(Error("failed"))
      .mockResolvedValueOnce({ ...results, rows: [] })
      .mockResolvedValue(results),
  );
  expect((await screen.findByText(/did not answer/)).classList.contains("text-destructive")).toBe(true);
  fireEvent.click(await screen.findByText("Retry"));
  await screen.findByText("No decisions recorded yet.");
  fireEvent.click(screen.getByLabelText("Back from Away history"));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Pages" }));
  open();
  await screen.findByText("Renewals");
  const field = screen.getByLabelText("Search Away history");
  fireEvent.change(field, { target: { value: "missing" } });
  await screen.findByText("No matching decisions.");
  fireEvent.keyDown(field, { key: "Enter" });
  expect(openThread).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: "price" } });
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() => expect(openThread).toHaveBeenCalledWith({ host: "box", sessionId: "a" }));
});

it("restores the same search, row, scroll and focus on Back or safe Escape without another read", async () => {
  const { request } = setup();
  const field = screen.getByLabelText("Search Away history");
  await screen.findByText("Renewals");
  fireEvent.change(field, { target: { value: "price" } });
  const list = field.nextElementSibling!;
  const result = screen.getByText("Renewals").closest("button")!;
  expect(result.textContent).toContain(row.away.text);
  for (const back of ["button", "escape"]) {
    list.scrollTop = 202;
    fireEvent.click(result);
    expect(frameCovered()).toBe(false);
    expect(screen.queryByRole("region", { name: "Away history" })).toBeNull();
    list.scrollTop = 0;
    fireEvent.keyDown(screen.getByDisplayValue("Draft"), { key: "Escape" });
    const button = screen.getByLabelText("Back to Away history");
    if (back === "button") fireEvent.click(button);
    else fireEvent.keyDown(document.body, { key: "Escape" });
    expect(frameCovered()).toBe(true);
    expect(document.activeElement).toBe(result);
    expect(screen.getByDisplayValue("price")).toBe(field);
    expect(list.scrollTop).toBe(202);
    expect(request).toHaveBeenCalledTimes(1);
  }
});

it("returns focus on Back to what opened the page while that still stands", async () => {
  setup();
  fireEvent.click(screen.getByLabelText("Back from Away history"));
  const draft = screen.getByDisplayValue("Draft");
  draft.focus();
  open();
  await screen.findByText("Renewals");
  fireEvent.click(screen.getByLabelText("Back from Away history"));
  expect(document.activeElement).toBe(draft);
});
