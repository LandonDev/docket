import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PictureSetView } from "@shared/contract-resources-pictures";
import { NewPictureSet } from "./NewPictureSet";
import { numbersOf, pictureData, PictureSetBody, PicturesReader, showSet, shownOf, walkHeights } from "./PictureSet";

const { request, pushes, opens, toast, confirm } = vi.hoisted(() => ({
  request: vi.fn(),
  pushes: new Set<(p: unknown) => void>(),
  opens: new Set<() => void>(),
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
  confirm: vi.fn(),
}));
vi.mock("../../../../lib/connection", () => ({
  registry: {
    linkOf: () => ({
      request,
      onPush: (f: (p: unknown) => void) => (pushes.add(f), () => pushes.delete(f)),
      onOpen: (f: () => void) => (opens.add(f), () => opens.delete(f)),
    }),
  },
}));
vi.mock("../../../../components/ui/toaster", () => ({ loadToast: async () => toast }));
vi.mock("../../../../lib/workErrorWords", () => ({ workErrorWords: (e: unknown) => (e instanceof Error ? e.message : "") }));
vi.mock("../../../../chrome/confirmQueue", () => ({ confirmAction: confirm }));
vi.mock("../../../../components/tip", () => ({ Tip: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("../../../../components/bones", () => ({
  Region: ({ loading, children }: { loading: boolean; children: React.ReactNode }) => (loading ? <p>Loading</p> : children),
}));
vi.mock("../../../../chrome/menuRows", () => ({
  RowsMenu: ({ rows, onPick }: { rows: () => { id: string; label?: string; disabled?: boolean }[]; onPick: (id: string) => void }) => (
    <>
      {rows()
        .filter((r) => r.label)
        .map((r) => (
          <button key={r.id} disabled={r.disabled} onClick={() => onPick(r.id)}>
            {r.label}
          </button>
        ))}
    </>
  ),
}));
vi.mock("../../../../chrome/Modal", () => ({
  Modal: ({ title, children }: { title: string; children: React.ReactNode }) => (
    <div role="dialog" aria-label={title}>
      {children}
    </div>
  ),
  ModalBody: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../../../chrome/ConfirmDialog", () => ({
  DialogFooter: ({ confirmLabel, onConfirm, start, disabled }: { confirmLabel: string; onConfirm: () => void; start?: React.ReactNode; disabled?: boolean }) => (
    <>
      {start}
      <button disabled={disabled} onClick={onConfirm}>
        {confirmLabel}
      </button>
    </>
  ),
}));

const at = Date.UTC(2026, 11, 19, 18, 31);
const view = (over: Partial<PictureSetView> = {}): PictureSetView => ({
  id: "set",
  title: "Sign-in",
  rev: 3,
  layout: "one",
  private: false,
  pictures: [
    { id: "a", src: "tempcode-asset://t/a", label: "Before", caption: "<b>The old form</b>", by: "you", at, w: 400, h: 300 },
    { id: "b", src: "tempcode-asset://t/b", label: "After", by: "t1", at, w: 800, h: 600 },
  ],
  notes: [
    { id: "n1", picture: "a", x: 0.2, y: 0.3, text: "Too tight here", by: "you", at, rev: 1, answers: [{ text: "Fixed", by: "t1", at }] },
    { id: "n2", picture: "b", x: 0.5, y: 0.5, text: "Better", by: "t1", at, rev: 2, answers: [] },
  ],
  names: { t1: "Build the form" },
  ...over,
});

beforeEach(() => {
  request.mockReset();
  request.mockImplementation(() => new Promise(() => {}));
  toast.error.mockReset();
  confirm.mockReset();
  pushes.clear();
  opens.clear();
});
afterEach(cleanup);

it("numbers notes by their place in the set and keeps All's sizes true to each other", () => {
  const v = view();
  expect([...numbersOf(v.notes)]).toEqual([
    ["n1", 1],
    ["n2", 2],
  ]);
  expect(shownOf(v.pictures, "one", 1).map((p) => p.id)).toEqual(["b"]);
  expect(shownOf(v.pictures, "pair", 0).map((p) => p.id)).toEqual(["a", "b"]);
  expect(shownOf(v.pictures, "walk", 1)).toHaveLength(2);
  expect(walkHeights(v.pictures, 400)).toEqual([200, 400]);
  expect(walkHeights([{ ...v.pictures[0], h: undefined }], 400)).toEqual([400]);
});

it("reads a picture as base64 and refuses one past 20 MB", async () => {
  expect(await pictureData(new Blob([new Uint8Array([1, 2, 255])]))).toBe("AQL/");
  expect(await pictureData({ size: 21 * 1024 * 1024 } as Blob)).toBeNull();
});

it("shows the picture's caption as text, its notes with answers and who wrote them, and moves between pictures", () => {
  render(<PictureSetBody view={view()} edit={vi.fn()} />);
  expect(screen.getByText("<b>The old form</b>")).toBeTruthy();
  expect(screen.getByText("Too tight here")).toBeTruthy();
  expect(screen.getByText("Fixed")).toBeTruthy();
  expect(screen.getByText(/^Build the form, /)).toBeTruthy();
  expect(screen.queryByText("Better")).toBeNull();
  expect(screen.getByText("1/2")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Next picture"));
  expect(screen.getByText("2/2")).toBeTruthy();
  expect(screen.getByText("Better")).toBeTruthy();
  expect(screen.queryByText("Too tight here")).toBeNull();
  fireEvent.click(screen.getByLabelText("Before"));
  expect(screen.getByText("Too tight here")).toBeTruthy();
});

it("puts a note on the spot he points at", async () => {
  const edit = vi.fn().mockResolvedValue(true);
  render(<PictureSetBody view={view()} edit={edit} />);
  const field = screen.getByLabelText("New note") as HTMLTextAreaElement;
  expect(field.disabled).toBe(true);
  const spot = screen.getByLabelText("Point at a spot on Before for a note");
  spot.getBoundingClientRect = () => ({ left: 100, top: 50, width: 400, height: 300 }) as DOMRect;
  fireEvent.click(spot, { clientX: 200, clientY: 200 });
  expect(field.disabled).toBe(false);
  fireEvent.change(field, { target: { value: "  Align the label  " } });
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() => expect(edit).toHaveBeenCalledWith([{ op: "note", picture: "a", x: 0.25, y: 0.5, text: "Align the label" }]));
  await waitFor(() => expect(field.disabled).toBe(true));
});

it("answers, closes and deletes a note, and edits a picture's caption, order and layout", async () => {
  const edit = vi.fn().mockResolvedValue(true);
  render(<PictureSetBody view={view()} edit={edit} />);
  fireEvent.click(screen.getAllByText("Reply")[0]);
  const reply = screen.getByLabelText("Reply");
  fireEvent.change(reply, { target: { value: "On it" } });
  fireEvent.keyDown(reply, { key: "Enter" });
  await waitFor(() => expect(edit).toHaveBeenLastCalledWith([{ op: "answer", note: "n1", text: "On it" }]));
  fireEvent.click(screen.getByText("Done"));
  expect(edit).toHaveBeenLastCalledWith([{ op: "done", note: "n1", done: true }]);
  await waitFor(() => expect((screen.getByText("Delete") as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByText("Delete"));
  expect(edit).toHaveBeenLastCalledWith([{ op: "remove", note: "n1" }]);
  expect((screen.getByText("Move earlier") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByText("Move later"));
  expect(edit).toHaveBeenLastCalledWith([{ op: "order", pictures: ["b", "a"] }]);
  fireEvent.click(screen.getByText("Edit caption…"));
  fireEvent.change(screen.getByRole("textbox", { name: "Caption" }), { target: { value: "The new form" } });
  fireEvent.click(screen.getByText("Save"));
  await waitFor(() => expect(edit).toHaveBeenLastCalledWith([{ op: "caption", picture: "a", label: "Before", caption: "The new form" }]));
  fireEvent.click(screen.getByText("Side by side"));
  expect(edit).toHaveBeenLastCalledWith([{ op: "layout", layout: "pair" }]);
});

it("removes a picture only once he confirms", async () => {
  const edit = vi.fn().mockResolvedValue(true);
  render(<PictureSetBody view={view()} edit={edit} />);
  confirm.mockResolvedValueOnce(false);
  fireEvent.click(screen.getByText("Remove picture"));
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
  expect(edit).not.toHaveBeenCalled();
  confirm.mockResolvedValueOnce(true);
  fireEvent.click(screen.getByText("Remove picture"));
  await waitFor(() => expect(edit).toHaveBeenCalledWith([{ op: "remove", picture: "a" }]));
});

it("shows every picture in All and both of a pair side by side, each with its own notes", () => {
  const { rerender } = render(<PictureSetBody view={view({ layout: "walk" })} edit={vi.fn()} />);
  expect(screen.getAllByRole("img")).toHaveLength(2);
  expect(screen.getByText("Too tight here")).toBeTruthy();
  expect(screen.getByText("Better")).toBeTruthy();
  expect(screen.queryByLabelText("Next picture")).toBeNull();
  rerender(<PictureSetBody view={view({ layout: "pair" })} edit={vi.fn()} />);
  expect(screen.getByText("Before")).toBeTruthy();
  expect(screen.getByText("After")).toBeTruthy();
});

it("adds a picture he picks after the one he is on", async () => {
  const edit = vi.fn().mockResolvedValue(true);
  render(<PictureSetBody view={view()} edit={edit} />);
  fireEvent.change(screen.getByTestId("picture-file"), { target: { files: [new File([new Uint8Array([1, 2, 255])], "shot.png", { type: "image/png" })] } });
  await waitFor(() => expect(edit).toHaveBeenCalledWith([{ op: "add", data: "AQL/", at: 1 }]));
});

it("reads the set with a watch, reads it again on a newer push or a new socket, and keeps the newest edit", async () => {
  request.mockResolvedValueOnce(view());
  render(<PicturesReader />);
  act(() => showSet("box", "set", "Sign-in"));
  await screen.findByText("Too tight here");
  expect(request).toHaveBeenCalledWith("resources.pictures.get", { id: "set", watch: true }, { retry: false });
  request.mockClear();
  act(() => pushes.forEach((f) => f({ push: "resources-pictures", id: "other", rev: 9 })));
  act(() => pushes.forEach((f) => f({ push: "resources-pictures", id: "set", rev: 3 })));
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(view({ rev: 4, notes: [] }));
  act(() => pushes.forEach((f) => f({ push: "resources-pictures", id: "set", rev: 4 })));
  await waitFor(() => expect(screen.queryByText("Too tight here")).toBeNull());
  request.mockResolvedValueOnce(view({ rev: 4 }));
  act(() => opens.forEach((f) => f()));
  await screen.findByText("Too tight here");
  request.mockRejectedValueOnce(new Error("Picture sets are refused here."));
  fireEvent.click(screen.getByText("Side by side"));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Picture sets are refused here."));
});

it("says a set that is gone instead of loading forever", async () => {
  request.mockImplementation((_m: string, p: { id: string }) => (p.id === "gone" ? Promise.reject(new Error("This set is in the Trash.")) : new Promise(() => {})));
  render(<PicturesReader />);
  act(() => showSet("box", "gone", "Old"));
  await screen.findByText("This set is in the Trash.");
});

it("makes a new set in the scope he is looking at, with the pictures he picked, and opens it", async () => {
  const refresh = vi.fn();
  request.mockImplementation(async (m: string, p: { id?: string }) =>
    m === "resources.pictures.new" ? { id: "new.tcpics" } : p.id === "new.tcpics" ? view({ id: "new.tcpics", title: "Flows" }) : new Promise(() => {}),
  );
  render(
    <>
      <NewPictureSet asks={[{ environmentId: "box", scope: { master: "m1" } }]} refresh={refresh} />
      <PicturesReader />
    </>,
  );
  fireEvent.click(screen.getByLabelText("New picture set"));
  expect((screen.getByText("Create") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: " Flows " } });
  fireEvent.change(screen.getByTestId("picture-file"), { target: { files: [new File([new Uint8Array([1, 2, 255])], "one.png", { type: "image/png" })] } });
  await screen.findByText("one.png");
  fireEvent.click(screen.getByText("Create"));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith("resources.pictures.new", { scope: { master: "m1" }, title: "Flows", ops: [{ op: "add", data: "AQL/" }] }, { retry: false }),
  );
  expect(refresh).toHaveBeenCalled();
  await waitFor(() => expect(request).toHaveBeenLastCalledWith("resources.pictures.get", { id: "new.tcpics", watch: true }, { retry: false }));
});
