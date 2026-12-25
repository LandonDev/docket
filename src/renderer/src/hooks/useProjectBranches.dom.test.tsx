/** Worktrees share one branch list, so the picker's list hears every checkout's change. */
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ names: ["main"] }));
vi.mock("../lib/fs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/fs")>()),
  gitBranches: async () => ({
    current: "main",
    detached: false,
    branches: h.names.map((name) => ({ name, current: name === "main", remote: null })),
  }),
}));

import { notifyGitChanged } from "../lib/gitChanged";
import { useProjectBranches } from "./useProjectBranches";

afterEach(cleanup);

it("a branch made in a worktree outside the project's folder appears", async () => {
  const { result } = renderHook(() => useProjectBranches("/w/app", true));
  const names = () => result.current?.branches.map((b) => b.name);
  await waitFor(() => expect(names()).toEqual(["main"]));
  h.names = ["main", "feature"];
  act(() => notifyGitChanged("/elsewhere/worktrees/feature"));
  await waitFor(() => expect(names()).toEqual(["main", "feature"]));
});
