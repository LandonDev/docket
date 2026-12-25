import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Keep } from "./Keep";
import { RowActions, Backfill, SavedReader } from "./actions";
import type { Made } from "./model";

const { request, session, root, toast } = vi.hoisted(() => ({ request: vi.fn(), session: vi.fn(), root: vi.fn(), toast: vi.fn() }));
vi.mock("../../../lib/tcserver/store", () => ({ useSessionMeta: session, useRootSessionMeta: root }));
const features = vi.hoisted(() => ({ list: [] as string[] }));
vi.mock("../../../lib/connection", () => ({ registry: { linkOf: () => ({ request }), holds: () => true, statusOf: () => ({ lastHello: { features: features.list } }) } }));
vi.mock("../../../components/ui/toaster", () => ({ loadToast: async () => toast }));
vi.mock("../../../lib/workErrorWords", () => ({ workErrorWords: () => "" }));
vi.mock("../../../chrome/menuRows", () => ({
  RowsMenu: ({ rows, onPick }: { rows: () => { id: string; label: string }[]; onPick: (id: string) => void }) => (
    <>
      {rows()
        .filter((r) => r.label)
        .map((r) => (
          <button key={r.id} onClick={() => onPick(r.id)}>
            {r.label}
          </button>
        ))}
    </>
  ),
}));
vi.mock("../../../chrome/Modal", () => ({
  useModalClose: () => null,
  Modal: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  ModalBody: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../../chrome/ConfirmDialog", () => ({
  DialogFooter: ({ confirmLabel, onConfirm }: { confirmLabel: string; onConfirm: () => void }) => <button onClick={onConfirm}>{confirmLabel}</button>,
}));
const reference = { sessionId: "s", pageId: "p", title: "My page", height: 300 };
const row = { id: "r", environmentId: "box", title: "Draft", filed: true } as Made;
beforeEach(() => {
  request.mockReset().mockResolvedValue({});
  toast.mockClear();
});
afterEach(cleanup);
it("offers Keep on any thread with a Resources and sends the page identity", async () => {
  root.mockImplementation(() => session());
  session.mockReturnValue({ workspaceId: "w" });
  const view = render(<Keep reference={reference} host="box" />);
  fireEvent.click(screen.getByText("Keep"));
  await screen.findByText("Kept");
  expect(request).toHaveBeenCalledWith("resources.made.change", { act: "keep", sessionId: "s", pageId: "p" }, { retry: false });
  session.mockReturnValue({ masterId: "m" });
  view.rerender(<Keep reference={reference} host="box" />);
  expect(view.container.textContent).not.toBe("");
  session.mockReturnValue({});
  view.rerender(<Keep reference={reference} host="box" />);
  expect(view.container.textContent).toBe("");
  // A subagent is housed by its top thread: none under a home chat, nor under a parent this window does not hold.
  session.mockReturnValue({ parentId: "chat" });
  root.mockReturnValue({});
  view.rerender(<Keep reference={reference} host="box" />);
  expect(view.container.textContent).toBe("");
  root.mockReturnValue(null);
  view.rerender(<Keep reference={reference} host="box" />);
  expect(view.container.textContent).toBe("");
  root.mockReturnValue({ projectId: "p" });
  view.rerender(<Keep reference={reference} host="box" />);
  expect(view.container.textContent).not.toBe("");
});
it("offers no Keep on a master's own page, which is listed by itself, unless its host is from before that", () => {
  const offered = () => {
    const text = render(<Keep reference={reference} host="box" />).container.textContent;
    cleanup();
    return text;
  };
  root.mockImplementation(() => session());
  session.mockReturnValue({ isMaster: true, workspaceId: "w" });
  features.list = ["resources.made"];
  expect(offered()).toBe("Keep");
  features.list = ["resources.made", "resources.shown"];
  expect(offered()).toBe("");
  // Its worker's page, and its subagent's, are kept as before.
  session.mockReturnValue({ masterId: "m", workspaceId: "w" });
  expect(offered()).toBe("Keep");
  session.mockReturnValue({ isMaster: true, parentId: "m", workspaceId: "w" });
  expect(offered()).toBe("Keep");
  features.list = [];
});
it("offers file actions only for filed rows and restores through the Undo action", async () => {
  const view = render(<RowActions row={{ ...row, filed: false }} />);
  expect(view.container.textContent).toBe("");
  view.rerender(<RowActions row={row} />);
  fireEvent.click(screen.getByText("Delete"));
  await waitFor(() => expect(toast).toHaveBeenCalled());
  expect(request.mock.calls[0][1]).toEqual({ act: "trash", id: "r" });
  toast.mock.calls[0][1].action.onClick();
  expect(request.mock.calls[1][1]).toEqual({ act: "undo", id: "r" });
});
it("submits only the chosen destination and a typed title", async () => {
  request.mockResolvedValueOnce([{ id: "dest", title: "Batch" }]);
  render(<RowActions row={row} />);
  fireEvent.click(screen.getByText("Move…"));
  fireEvent.click(await screen.findByText("Batch"));
  await waitFor(() => expect(request.mock.calls[1][1]).toEqual({ act: "move", id: "r", to: "dest" }));
  fireEvent.click(screen.getByText("Rename…"));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Final" } });
  fireEvent.click(screen.getByText("Rename"));
  await waitFor(() => expect(request.mock.calls[2][1]).toEqual({ act: "rename", id: "r", title: "Final" }));
});
it("lists first and sends the host estimate only after a press", async () => {
  request.mockResolvedValue({ count: 1, bytes: 512, token: "stamp", groups: [{ title: "Batch", count: 1, bytes: 512 }] });
  render(<Backfill asks={[{ environmentId: "box", scope: { master: "m" } }]} refresh={() => {}} />);
  fireEvent.click(screen.getByText("Review older files…"));
  const file = await screen.findByText("Save 1 item");
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(file);
  await waitFor(() => expect(request.mock.calls[1][1]).toEqual({ act: "backfill", master: "m", confirm: "stamp" }));
});
it("keeps stored HTML inside an opaque frame", () => {
  render(<SavedReader title="A" value={{ html: "<p>page</p>" }} close={() => {}} />);
  expect(screen.getByTitle("A").getAttribute("sandbox")).toBe("");
});
