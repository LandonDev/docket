// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("../../servers/ThreadWaits", () => ({ ThreadWaits: ({ threadId }: { threadId: string }) => <div data-testid="waits">{threadId}</div> }));

import { MasterRowView } from "./MasterRow";
import FIXTURES from "./MasterRow.fixtures";

const base = FIXTURES[0].props as Parameters<typeof MasterRowView>[0];
afterEach(cleanup);

it("an act on a server that waits for his press is answered on its thread's row, and on no other", async () => {
  const onOpen = vi.fn();
  const row = (serverAsks?: true) => <MasterRowView {...base} onOpen={onOpen} meta={{ ...base.meta, id: "c1", serverAsks }} agents={null} group={serverAsks ? "needs" : "working"} />;
  const { rerender } = render(row());
  expect(screen.queryByTestId("waits")).toBeNull();
  rerender(row(true));
  expect((await screen.findByTestId("waits")).textContent).toBe("c1");
  fireEvent.click(screen.getByText(base.meta.title!));
  expect(onOpen).toHaveBeenCalledWith("c1");
});
