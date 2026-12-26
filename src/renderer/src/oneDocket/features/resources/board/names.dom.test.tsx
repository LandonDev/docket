// @vitest-environment jsdom
/** A board's note, and the bar over it, say which thread wrote there. It may be archived, which no list holds: it is asked for. */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { createElement, type ComponentType } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../../../components/ui/tooltip";
import { registry } from "../../../../lib/connection";
import { sessionStore } from "../../../../lib/tcserver/store";

type Node = { id: string; type: string };
vi.mock("@xyflow/react", async (original) => ({
  ...(await original<object>()),
  // The canvas places nothing in jsdom: each item is drawn by its own part, as it draws them.
  ReactFlow: ({ nodes, nodeTypes }: { nodes: Node[]; nodeTypes: Record<string, ComponentType<Node>> }) => nodes.map((node) => createElement(nodeTypes[node.type]!, { key: node.id, ...node })),
  NodeResizer: () => null,
  Handle: () => null,
}));
const { Board } = await import("./Board");

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("asks for the threads its notes and its bar name, and not for him or a writer no window can name", async () => {
  const note = (id: string, by: string) => ({ id, x: 0, y: 0, text: id, by, at: 1 });
  const board = { format: 1, title: "Plan", rev: 1, boxes: [{ id: "x1", x: 0, y: 0, w: 1, h: 1, name: "", by: "t-box", at: Date.now() }], arrows: [], notes: [note("n1", "t-old"), note("n2", ""), note("n3", "~")] };
  vi.spyOn(registry, "linkOf").mockReturnValue({ request: async () => ({ board, readOnly: "", refused: [], log: [] }), onPush: () => () => {}, onOpen: () => () => {}, onClose: () => () => {} } as never);
  const hold = vi.spyOn(sessionStore, "hold").mockImplementation(() => () => {});
  render(
    <TooltipProvider>
      <Board board={{ environmentId: "box", id: "b1", title: "Plan" } as never} layout={"full" as never} narrow={false} chat={null} onClose={() => {}} />
    </TooltipProvider>,
  );
  await waitFor(() => expect(screen.getByText("Someone")).toBeTruthy());
  expect(hold.mock.calls.flat(2).sort()).toEqual(["t-box", "t-old"]);
});
