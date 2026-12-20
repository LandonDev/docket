// @vitest-environment jsdom
/**
 * A master's Resources face (ResourcesFace.tsx): bones while the Resources slot holds no ports, never an empty pane;
 * the body the moment the slot holds them, with no other push to redraw it.
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../../components/ui/tooltip";
import type { FramePorts } from "../../ports";
import { holdPorts } from "./place";
import ResourcesFace from "./ResourcesFace";

vi.mock("../../../lib/tcserver/store", async (original) => ({ ...(await original<typeof import("../../../lib/tcserver/store")>()), useSessionMetas: () => [] }));
vi.mock("./useMade", () => ({
  useMade: () => ({ rows: [], counts: {}, pending: false, answered: 1, unanswered: [], more: false, loadingMore: false, loadMore() {}, retry() {} }),
}));

afterEach(() => {
  holdPorts(null);
  cleanup();
});

it("waits in bones with no ports held, then draws its body when the slot holds them", () => {
  const { container } = render(
    <TooltipProvider>
      <ResourcesFace masterId="m1" environmentId="local" />
    </TooltipProvider>,
  );
  expect(container.childElementCount).toBeGreaterThan(0);
  expect(container.querySelector("[aria-busy=true]")).toBeTruthy();
  expect(screen.queryByText("Nothing made for you yet")).toBeNull();

  act(() => holdPorts({ getRoute: () => ({}) } as unknown as FramePorts));
  expect(screen.getByText("Nothing made for you yet")).toBeTruthy();
  expect(container.querySelector("[aria-busy=true]")).toBeNull();
  // Nothing to find, narrow or view another way: the head offers none of it.
  expect(screen.queryByLabelText("Find in Resources")).toBeNull();
  expect(screen.queryByLabelText("All kinds")).toBeNull();
  expect(screen.queryByRole("group", { name: "View" })).toBeNull();
});
