// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { registry } from "../../lib/connection";
import { workspaceIdentity } from "../identity";
import { workspaceLayout } from "../features/layout";
import { useWorkspaceLayout } from "./useWorkspaceLayout";

afterEach(() => vi.restoreAllMocks());

it("binds the layout to the local host once, hears pushes and waits for the catalog before moving keys", () => {
  const identity = workspaceIdentity({
    workspaces: [], links: [], primary: "local", box: null, ownOrder: [], workOn: new Set(), reachable: new Set(),
  });
  let push!: (value: unknown) => void;
  const off = vi.fn();
  const link = {
    environmentId: registry.primaryEnvironmentId, connected: false,
    onOpen: () => off, onPush: (fn: typeof push) => { push = fn; return off; },
  };
  const unsubscribe = vi.fn();
  vi.spyOn(registry, "onLink").mockImplementation(add => {
    add({ environmentId: "other" } as never, "added");
    add(link as never, "added");
    return unsubscribe;
  });
  const start = vi.spyOn(workspaceLayout, "start");
  const move = vi.spyOn(workspaceLayout, "moveKeys");
  const view = renderHook(loaded => useWorkspaceLayout(identity, loaded), { initialProps: false });
  expect(start).toHaveBeenCalledTimes(1);
  expect(move).not.toHaveBeenCalled();
  view.rerender(true);
  expect(move).toHaveBeenCalledWith(identity.moves, identity.wireHost, expect.anything());
  act(() => push({ push: "workspaceLayout", follow: true, workspaceLayout: {
    order: { value: ["code:wl_test", "job:ops"], at: 1 },
    workspaces: { "job:ops": { hidden: { at: 1, value: true } } },
  } }));
  expect(view.result.current.order).toEqual(["code:wl_test", "job:ops"]);
  expect(view.result.current.hidden.has("job:ops")).toBe(true);
  expect(view.result.current.follow).toBe(true);
  view.unmount();
  expect(off).toHaveBeenCalledTimes(2);
  expect(unsubscribe).toHaveBeenCalledOnce();
});
