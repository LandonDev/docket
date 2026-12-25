// @vitest-environment jsdom
/** A board's note says which thread wrote it. That thread may be archived, which no list holds: it is asked for. */
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../../../components/ui/tooltip";
import { registry } from "../../../../lib/connection";
import { sessionStore } from "../../../../lib/tcserver/store";

vi.mock("@xyflow/react", async (original) => ({ ...(await original<object>()), ReactFlow: () => null }));
const { Board } = await import("./Board");

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("asks for the threads its notes name, and not for him or a writer no window can name", async () => {
  const note = (id: string, by: string) => ({ id, x: 0, y: 0, text: id, by, at: 1 });
  const board = { format: 1, title: "Plan", rev: 1, boxes: [], arrows: [], notes: [note("n1", "t-old"), note("n2", ""), note("n3", "~")] };
  vi.spyOn(registry, "linkOf").mockReturnValue({ request: async () => ({ board, readOnly: "", refused: [], log: [] }), onPush: () => () => {}, onOpen: () => () => {}, onClose: () => () => {} } as never);
  const want = vi.spyOn(sessionStore, "want").mockImplementation(() => {});
  render(
    <TooltipProvider>
      <Board board={{ environmentId: "box", id: "b1", title: "Plan" } as never} layout={"full" as never} narrow={false} chat={null} onClose={() => {}} />
    </TooltipProvider>,
  );
  await waitFor(() => expect(want.mock.calls).toEqual([[["t-old"]]]));
});
