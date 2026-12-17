// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { EnvLink } from "../../../lib/connection/link";
import { registry } from "../../../lib/connection/registry";
import { frameCovered } from "../../switch/cover";
import type { FramePorts } from "../../ports";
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
  const openThread = vi.fn();
  const Slot = entry.slots.awayHistory;
  render(
    <div className="one-window">
      <Slot ports={{ openThread } as unknown as FramePorts} />
      <textarea defaultValue="Draft" />
    </div>,
  );
  const trigger = screen.getByRole("button", { name: "Away history" });
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(trigger);
  return { trigger, request, openThread };
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("opens only by request, searches the reason, host and workspace, and routes to the source", async () => {
  const { trigger, request, openThread } = setup();
  const field = screen.getByRole("textbox", { name: "Search Away history" });
  expect(document.activeElement).toBe(field);
  expect(frameCovered()).toBe(true);
  await screen.findByText("Renewals");
  expect(screen.getAllByRole("time")).toHaveLength(2);
  expect(screen.getByText("Denied")).toBeTruthy();
  fireEvent.change(field, { target: { value: "STUDIO changed finance renewals" } });
  expect(screen.queryByText("Denied")).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(field, { key: "Enter", isComposing: true });
  expect(openThread).not.toHaveBeenCalled();
  fireEvent.keyDown(field, { key: "ArrowDown" });
  expect(document.activeElement?.textContent).toContain("Renewals");
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(document.activeElement).toBe(trigger);
  expect(frameCovered()).toBe(false);
  expect(screen.getByDisplayValue("Draft")).toBeTruthy();
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByText("Schedule"));
  expect(openThread).toHaveBeenCalledWith({ host: "box", sessionId: "b" });
  expect(frameCovered()).toBe(false);
  expect(request.mock.calls.every((args) => args[0] === "away.history")).toBe(true);
});

it("distinguishes a failed read, no history and no matches, and retries without navigating", async () => {
  const { openThread, trigger } = setup(
    vi
      .fn()
      .mockRejectedValueOnce(Error("failed"))
      .mockResolvedValueOnce({ ...results, rows: [] })
      .mockResolvedValue(results),
  );
  fireEvent.click(await screen.findByText("Retry"));
  await screen.findByText("No decisions recorded yet.");
  fireEvent.click(screen.getByLabelText("Back from Away history"));
  fireEvent.click(trigger);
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
