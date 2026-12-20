import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Keep } from "./Keep";
import { RowActions, Backfill, SavedReader } from "./actions";
import type { Made } from "./model";

const { request, session, toast } = vi.hoisted(() => ({ request: vi.fn(), session: vi.fn(), toast: vi.fn() }));
vi.mock("../../../lib/tcserver/store", () => ({ useSessionMeta: session }));
vi.mock("../../../lib/connection", () => ({ registry: { linkOf: () => ({ request }) } }));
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
it("offers Keep on workspace chats and sends the page identity", async () => {
  session.mockReturnValue({ workspaceId: "w" });
  const view = render(<Keep reference={reference} host="box" />);
  fireEvent.click(screen.getByText("Keep"));
  await screen.findByText("Kept");
  expect(request).toHaveBeenCalledWith("resources.made.change", { act: "keep", sessionId: "s", pageId: "p" }, { retry: false });
  session.mockReturnValue({ workspaceId: "w", masterId: "m" });
  view.rerender(<Keep reference={reference} host="box" />);
  expect(view.container.textContent).toBe("");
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
  const file = await screen.findByText("File 1 item");
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(file);
  await waitFor(() => expect(request.mock.calls[1][1]).toEqual({ act: "backfill", master: "m", confirm: "stamp" }));
});
it("keeps stored HTML inside an opaque frame and renders picture captions as text", () => {
  const view = render(<SavedReader title="A" value={{ html: "<p>page</p>" }} close={() => {}} />);
  expect(screen.getByTitle("A").getAttribute("sandbox")).toBe("");
  view.rerender(<SavedReader title="A" value={{ pictures: [{ caption: "<b>caption</b>", src: "data:," }] }} close={() => {}} />);
  expect(screen.getByText("<b>caption</b>")).toBeTruthy();
});
