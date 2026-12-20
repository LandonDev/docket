import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PictureSetView } from "@shared/contract-resources-pictures";
import { NewPictureSet } from "./NewPictureSet";
import { numbersOf, pictureData, PictureSetBody, PicturesReader, SAMPLE_SET, showSet, shownOf, walkHeights } from "./PictureSet";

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
vi.mock("../../../../components/bones", async () => {
  const { createContext, useContext } = await import("react");
  const InBones = createContext(false);
  return {
    // A wait is its bones: the drawing the region was given, as the engine lays it out unseen.
    Region: ({ loading, bones, children }: { loading: boolean; bones: React.ReactNode | (() => React.ReactNode); children: React.ReactNode }) =>
      loading ? (
        <InBones.Provider value>
          <div data-testid="bones">{typeof bones === "function" ? bones() : bones}</div>
        </InBones.Provider>
      ) : (
        children
      ),
    Bone: (props: { className?: string; style?: React.CSSProperties }) => <span data-bone="" {...props} />,
    useInBones: () => useContext(InBones),
  };
});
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
  editable: true,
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

it("answers, closes and deletes a note, and edits a picture's caption and order", async () => {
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
});

const frameOf = (id: string) => document.querySelector<HTMLElement>(`[data-picture="${id}"]`);

it("switches layouts in the window alone, from the set's own, and never writes one", () => {
  const edit = vi.fn().mockResolvedValue(true);
  render(<PictureSetBody view={view({ layout: "pair" })} edit={edit} />);
  expect(frameOf("a")).toBeTruthy();
  expect(frameOf("b")).toBeTruthy();
  fireEvent.click(screen.getByText("One"));
  expect(frameOf("b")).toBeNull();
  expect(screen.getByText("1/2")).toBeTruthy();
  fireEvent.click(screen.getByText("All"));
  expect(frameOf("b")).toBeTruthy();
  expect(screen.queryByLabelText("Next picture")).toBeNull();
  expect(edit).not.toHaveBeenCalled();
});

it("offers no edit on a set that cannot be written, and still switches layouts without one", () => {
  const edit = vi.fn().mockResolvedValue(true);
  render(<PictureSetBody view={view({ editable: false })} edit={edit} />);
  for (const name of ["Add picture", "New note", "More for this picture", "Point at a spot on Before for a note"]) expect(screen.queryByLabelText(name)).toBeNull();
  for (const word of ["Reply", "Done", "Delete", "Edit caption…", "Move earlier", "Move later", "Remove picture"]) expect(screen.queryByText(word)).toBeNull();
  expect(screen.queryByTestId("picture-file")).toBeNull();
  // What he can read is all there: the picture, its notes and their pins.
  expect(frameOf("a")!.querySelector("img")).toBeTruthy();
  expect(screen.getByText("Too tight here")).toBeTruthy();
  expect(frameOf("a")!.textContent).toBe("1");
  fireEvent.click(screen.getByText("Side by side"));
  expect(frameOf("a")).toBeTruthy();
  expect(frameOf("b")).toBeTruthy();
  expect(screen.getByText("Better")).toBeTruthy();
  expect(edit).not.toHaveBeenCalled();
});

it("shows no way to add to an empty set that cannot be written, and says who wrote a note the host cannot vouch for", () => {
  const { unmount } = render(<PictureSetBody view={view({ pictures: [], notes: [], editable: false })} edit={vi.fn()} />);
  expect(screen.queryByText("Add picture")).toBeNull();
  expect(screen.getByText("No pictures")).toBeTruthy();
  unmount();
  const v = view();
  render(<PictureSetBody view={{ ...v, notes: [{ ...v.notes[0], by: "someone", answers: [] }] }} edit={vi.fn()} />);
  expect(screen.getByText(/^Someone, /)).toBeTruthy();
});

it("holds a bone in the picture's own shape until it loads, and says a picture that does not come is gone", () => {
  render(<PictureSetBody view={view()} edit={vi.fn()} />);
  const frame = frameOf("a")!;
  expect(frame.querySelector("[data-bone]")).toBeTruthy();
  expect(frame.style.aspectRatio).toBe("400 / 300");
  fireEvent.load(frame.querySelector("img")!);
  expect(frame.querySelector("[data-bone]")).toBeNull();
  expect(frame.textContent).toBe("1");
  // The next picture's bytes do not come: its line, in its own box, with no broken image and no pins.
  fireEvent.click(screen.getByLabelText("Next picture"));
  const next = frameOf("b")!;
  expect(next.textContent).toBe("2");
  fireEvent.error(next.querySelector("img")!);
  const gone = frameOf("b")!;
  expect(gone.textContent).toBe("This picture is gone.");
  expect(gone.querySelector("img")).toBeNull();
  expect(gone.querySelector("[data-bone]")).toBeNull();
  expect(gone.style.aspectRatio).toBe("800 / 600");
  // A thumb whose bytes do not come leaves its place empty, never a broken image.
  const thumbs = screen.getByRole("list", { name: "Pictures" });
  expect(thumbs.querySelectorAll("img")).toHaveLength(2);
  fireEvent.error(thumbs.querySelectorAll("img")[1]);
  expect(thumbs.querySelectorAll("img")).toHaveLength(1);
});

it("asks for the strip's and All's pictures only as they near the view", () => {
  render(<PictureSetBody view={view()} edit={vi.fn()} />);
  for (const img of screen.getByRole("list", { name: "Pictures" }).querySelectorAll("img")) expect([img.getAttribute("loading"), img.getAttribute("decoding")]).toEqual(["lazy", "async"]);
  expect(frameOf("a")!.querySelector("img")!.getAttribute("loading")).toBeNull();
  fireEvent.click(screen.getByText("All"));
  for (const id of ["a", "b"]) expect([frameOf(id)!.querySelector("img")!.getAttribute("loading"), frameOf(id)!.querySelector("img")!.getAttribute("decoding")]).toEqual(["lazy", "async"]);
});

it("waits as bones drawn from the sample set, in the screen's own shape", () => {
  render(<PicturesReader />);
  act(() => showSet("box", "set", "Sign-in"));
  const bones = screen.getByTestId("bones");
  expect(within(bones).getAllByText(SAMPLE_SET.pictures[0].label!).length).toBeGreaterThan(0);
  expect(within(bones).getByText(SAMPLE_SET.notes[0].text)).toBeTruthy();
  // A bone for the picture and each of the strip's, no picture asked for, and the sample at rest: no edits offered.
  expect(bones.querySelectorAll("[data-bone]")).toHaveLength(1 + SAMPLE_SET.pictures.length);
  expect(bones.querySelector("img")).toBeNull();
  expect(within(bones).queryByLabelText("New note")).toBeNull();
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
  expect(document.querySelectorAll("[data-picture] img")).toHaveLength(2);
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
  // A layout is the window's own: no request. An edit his host refuses says why.
  request.mockClear();
  fireEvent.click(screen.getByText("Side by side"));
  expect(request).not.toHaveBeenCalled();
  request.mockRejectedValueOnce(new Error("Picture sets are refused here."));
  fireEvent.click(screen.getAllByText("Done")[0]);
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
