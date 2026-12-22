// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { workspaceIdentity } from "../../identity";
import { threadKey } from "../../navigation/routes";
import type { FramePorts } from "../../ports";
import { useResultPlaces } from "./places";

it("joins Away and saved results by host and thread, including a host with no window link", () => {
  const identity = workspaceIdentity({
    primary: "box", box: "box", ownOrder: [], workOn: new Set(["box"]), reachable: new Set(["box"]),
    links: [], workspaces: [{ environmentId: "box", id: "work", kind: "work", sector: "lab", name: "Lab", path: "/lab", createdAt: 1, git: false }],
  });
  const here = { host: "box", sessionId: "same" };
  const far = { ...here, host: "unknown" };
  const rows = [
    { ref: here, workspace: { host: "box", workspaceId: "work" } },
    { ref: far, workspace: null, scope: "work" },
  ];
  let snapshot = { rows };
  const listeners = new Set<() => void>();
  const activity = {
    getSnapshot: () => snapshot,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  const ports = { identity, activity } as unknown as FramePorts;
  const { result, rerender, unmount } = renderHook(useResultPlaces, { initialProps: ports });
  const places = result.current;
  expect(places.get(threadKey(here))).toEqual({ workspaceKey: "job:lab", label: "Lab", mixed: false });
  expect(places.get(threadKey(far))).toMatchObject({ workspaceKey: "workChats", label: "Chats across jobs" });
  rerender({ ...ports, back: () => {} });
  expect(result.current).toBe(places);
  act(() => {
    snapshot = { rows: rows.slice(1) };
    listeners.forEach(fn => fn());
  });
  expect(result.current.has(threadKey(here))).toBe(false);
  expect(result.current.has(threadKey(far))).toBe(true);
  unmount();
  expect(listeners.size).toBe(0);
});
