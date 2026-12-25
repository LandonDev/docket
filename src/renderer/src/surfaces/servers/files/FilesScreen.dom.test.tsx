import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServersState, ServerTransfer } from "@shared/contract-servers";
import { ConfirmHost } from "../../../chrome/ConfirmDialog";
import { CopiesList } from "./CopiesList";
import { mayLeave } from "../../../lib/lastWord";
import { saveFocused } from "../../../lib/saveKey";
import { letGo } from "../holds";
import { deskOf, resetDesks } from "./desk";
import { FilesScreen } from "./FilesScreen";
import { fakeComputer, fakeServers, OWNER, type FakeComputer } from "./files.testkit";
import { resetWatch } from "./watch";

let set: ReturnType<typeof fakeServers>;
let mac: FakeComputer;
const onTerminal = vi.fn();
const boxes = ["offsetHeight", "offsetWidth", "clientHeight"] as const;
const were = boxes.map((k) => Object.getOwnPropertyDescriptor(HTMLElement.prototype, k));
beforeAll(() => {
  for (const k of boxes) Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get: () => 600 });
});
afterAll(() => boxes.forEach((k, i) => (were[i] ? Object.defineProperty(HTMLElement.prototype, k, were[i]) : delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k])));

beforeEach(() => {
  localStorage.clear();
  resetDesks();
  resetWatch();
  onTerminal.mockClear();
  set = fakeServers();
  mac = fakeComputer({ "/Users/fake/site": null, "/Users/fake/notes.txt": "mine" });
  set.fake.file("server_a", "/home/fake/app/run.sh", "go");
  set.fake.file("server_a", "/home/fake/nginx.conf", "server {}\n");
  set.fake.file("server_a", "/home/fake/.env", "KEY=1");
});
afterEach(cleanup);

function Screen({ state }: { state: ServersState }) {
  return (
    <>
      <FilesScreen env="env_box" state={state} call={set.call} serverId="server_a" onServer={vi.fn()} seat="tab" onTerminal={onTerminal} computers={[mac.computer]} />
      <CopiesList state={state} computers={[mac.computer]} call={set.call} />
      <ConfirmHost />
    </>
  );
}
async function open() {
  const view = render(<Screen state={set.fake.state()} />);
  const stop = set.fake.onPush(() => act(() => view.rerender(<Screen state={set.fake.state()} />)));
  await screen.findByRole("option", { name: /nginx.conf/ });
  return { ...view, unmount: () => (stop(), view.unmount()) };
}
const list = (name: RegExp): HTMLElement => screen.getByRole("listbox", { name });
const left = (): HTMLElement => list(/^web-1/);
const right = (): HTMLElement => list(/^this Mac/);
const names = (of: HTMLElement): string[] => within(of).queryAllByRole("option").map((r) => r.querySelector("[data-files-name]")?.textContent ?? "");
const picked = (of: HTMLElement): string[] => within(of).queryAllByRole("option", { selected: true }).map((r) => r.querySelector("[data-files-name]")!.textContent!);
const key = (of: HTMLElement, k: string, more: object = {}): boolean => fireEvent.keyDown(of, { key: k, ...more });

describe("the files screen", () => {
  it("shows a server beside this computer, and is walked with the keys alone", async () => {
    await open();
    await waitFor(() => expect(names(right())).toEqual(["site", "notes.txt"]));
    expect(names(left())).toEqual(["app", "nginx.conf"]);
    key(left(), "ArrowDown");
    key(left(), "ArrowDown", { shiftKey: true });
    expect(picked(left())).toEqual(["app", "nginx.conf"]);
    key(left(), "Escape");
    expect(picked(left())).toEqual([]);
    key(left(), "a");
    expect(picked(left())).toEqual(["app"]);
    key(left(), "Enter");
    await waitFor(() => expect(names(left())).toEqual(["run.sh"]));
    key(left(), "ArrowUp", { ctrlKey: true });
    await waitFor(() => expect(picked(left())).toEqual(["app"]));
    key(left(), ".", { ctrlKey: true, shiftKey: true, code: "Period" });
    expect(names(left())).toEqual(["app", ".env", "nginx.conf"]);
    left().focus();
    key(left(), "ArrowRight");
    expect(document.activeElement).toBe(right());
  });
  it("takes a path he types", async () => {
    await open();
    key(left(), "/");
    const field = screen.getByRole("textbox", { name: "Path" });
    fireEvent.change(field, { target: { value: "/etc" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(names(left())).toEqual(["hostname"]));
  });
  it("draws the rows he scrolls to in a long folder he went into", async () => {
    for (let i = 0; i < 400; i++) set.fake.file("server_a", `/srv/many/order-${String(i).padStart(3, "0")}.json`, "{}");
    await open();
    key(left(), "/");
    const field = screen.getByRole("textbox", { name: "Path" });
    fireEvent.change(field, { target: { value: "/srv/many" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(names(left())).toContain("order-000.json"));
    await waitFor(() => expect(left().getAttribute("aria-busy")).toBeNull());
    const box = left().querySelector<HTMLElement>(".overflow-y-auto")!;
    box.scrollTop = 200 * 28;
    fireEvent.scroll(box);
    await waitFor(() => expect(names(left())).toContain("order-205.json"));
    key(left(), "End");
    fireEvent.scroll(box);
    await waitFor(() => expect(names(left())).toContain("order-399.json"));
  });
  it("renames in place on F2, and copies to the other side on its key", async () => {
    await open();
    fireEvent.click(within(left()).getByRole("option", { name: /nginx.conf/ }));
    key(left(), "F2");
    const field = within(left()).getByRole("textbox");
    fireEvent.change(field, { target: { value: "site.conf" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(names(left())).toEqual(["app", "site.conf"]));
    key(left(), "Enter", { ctrlKey: true });
    await waitFor(() => expect(set.fake.state().transfers[0]).toMatchObject({ to: { at: "computer", env: "env_mac", file: "/Users/fake" } }));
    expect(screen.getByRole("listitem").textContent).toContain("web-1 to this Mac");
  });
  it("copies what is dragged from one side onto a folder of the other", async () => {
    await open();
    await waitFor(() => expect(names(right())).toEqual(["site", "notes.txt"]));
    const dataTransfer = { types: ["text/plain"], files: [], setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(within(left()).getByRole("option", { name: /nginx.conf/ }), { dataTransfer });
    const onto = within(right()).getByRole("option", { name: /site/ });
    fireEvent.dragOver(onto, { dataTransfer });
    expect(dataTransfer.dropEffect).toBe("copy");
    fireEvent.drop(onto, { dataTransfer });
    await waitFor(() => expect(set.fake.state().transfers[0]).toMatchObject({ from: [{ file: "/home/fake/nginx.conf" }], to: { file: "/Users/fake/site" } }));
  });
  it("offers a terminal in the folder he picked, and keeps his place while it is off screen", async () => {
    const view = await open();
    fireEvent.contextMenu(within(left()).getByRole("option", { name: /app/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Open a terminal here/ }));
    expect(onTerminal).toHaveBeenCalledWith("server_a", "/home/fake/app");
    key(left(), "/");
    const field = screen.getByRole("textbox", { name: "Path" });
    fireEvent.change(field, { target: { value: "/etc" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(names(left())).toEqual(["hostname"]));
    view.unmount();
    render(<Screen state={set.fake.state()} />);
    // drawn at once from what the tab holds
    expect(names(left())).toEqual(["hostname"]);
    // and after the app's restart it opens in the same folder
    resetDesks();
    const desk = deskOf("tab", { serverId: "server_a", folder: "/srv", state: set.fake.state(), computers: [mac.computer] });
    expect(desk.left.now.folder).toBe("/etc");
    // a closed tab leaves nothing, and one that opens anew starts where it is told to
    const closed = vi.fn();
    letGo("tab", closed);
    await waitFor(() => expect(closed).toHaveBeenCalled());
    expect(localStorage.getItem("docket.servers.files.tab")).toBeNull();
    expect(deskOf("tab", { serverId: "server_a", folder: "/srv", state: set.fake.state(), computers: [mac.computer] }).left.now.folder).toBe("/srv");
  });
  it("gives a file it opens his keys, and Escape goes back to the row he opened", async () => {
    set.fake.file("server_a", "/home/fake/core.bin", "\0\0\0");
    await open();
    left().focus();
    fireEvent.click(within(left()).getByRole("option", { name: /core.bin/ }));
    key(left(), "Enter");
    await screen.findByText("No preview");
    const file = document.querySelector<HTMLElement>("[data-servers-file]")!;
    expect(document.activeElement).toBe(file);
    key(file, "Escape");
    await waitFor(() => expect(picked(left())).toEqual(["core.bin"]));
    expect(document.activeElement).toBe(left());
  });
  it("does not close its tab over words he has not saved without asking", async () => {
    await open();
    const desk = deskOf("tab", { serverId: "server_a", state: set.fake.state(), computers: [mac.computer] });
    await act(() => desk.open(desk.left, desk.left.now.rows.find((r) => r.name === "nginx.conf")!));
    await waitFor(() => expect(desk.left.now.open?.now.face.is).toBe("text"));
    act(() => desk.left.now.open!.typedNow({ length: 3, read: () => "new" }));
    const closed = vi.fn();
    act(() => letGo("tab", closed));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull());
    expect([closed.mock.calls.length, desk.unsaved]).toEqual([0, ["nginx.conf"]]);
    act(() => letGo("tab", closed));
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
    expect(set.fake.readFile("server_a", "/home/fake/nginx.conf")).toBe("new");
  });
  it("saves on ⌘S as the app hears it: for what holds the focus, and nothing else", async () => {
    await open();
    const desk = deskOf("tab", { serverId: "server_a", state: set.fake.state(), computers: [mac.computer] });
    await act(() => desk.open(desk.left, desk.left.now.rows.find((r) => r.name === "nginx.conf")!));
    await waitFor(() => expect(desk.left.now.open?.now.face.is).toBe("text"));
    act(() => desk.left.now.open!.typedNow({ length: 3, read: () => "new" }));
    right().focus();
    expect(await saveFocused()).toBe("none");
    document.querySelector<HTMLElement>("[data-servers-file]")!.focus();
    await act(async () => expect(await saveFocused()).toBe("editor"));
    expect(set.fake.readFile("server_a", "/home/fake/nginx.conf")).toBe("new");
  });
  it("finds a name in the folder and all under it, opens what it found, and goes back to the folder", async () => {
    set.fake.file("server_a", "/home/fake/app/conf/nginx.conf", "inner");
    await open();
    key(left(), "f", { ctrlKey: true });
    const field = screen.getByRole("textbox", { name: "Find in fake" });
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: "NGINX" } });
    await waitFor(() => expect(within(left()).getAllByRole("option").map((r) => r.textContent)).toEqual([expect.stringContaining("nginx.confapp/conf"), expect.stringMatching(/^nginx\.confrw/)]));
    fireEvent.change(field, { target: { value: "nothing-like-it" } });
    expect(await screen.findByText("Nothing named “nothing-like-it” here")).toBeTruthy();
    fireEvent.change(field, { target: { value: "run" } });
    await waitFor(() => expect(names(left())).toEqual(["run.sh"]));
    // a name there is a path: it is not renamed from here, and its own menu acts on the file where it lies
    fireEvent.keyDown(field, { key: "Enter" });
    expect(picked(left())).toEqual(["run.sh"]);
    key(left(), "F2");
    expect(within(left()).queryByRole("textbox")).toBeNull();
    key(left(), "Enter", { ctrlKey: true });
    await waitFor(() => expect(set.fake.state().transfers[0]).toMatchObject({ from: [{ file: "/home/fake/app/run.sh" }] }));
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Find in fake" }), { key: "Escape" });
    await waitFor(() => expect(names(left())).toEqual(["app", "nginx.conf"]));
    expect(screen.queryByRole("textbox", { name: /Find/ })).toBeNull();
  });
  it("asks about words he has not saved before the window goes too", async () => {
    await open();
    const desk = deskOf("tab", { serverId: "server_a", state: set.fake.state(), computers: [mac.computer] });
    await act(() => desk.open(desk.left, desk.left.now.rows.find((r) => r.name === "nginx.conf")!));
    await waitFor(() => expect(desk.left.now.open?.now.face.is).toBe("text"));
    expect(await mayLeave()).toBe(true);
    await act(() => desk.open(desk.left, desk.left.now.rows.find((r) => r.name === "nginx.conf")!));
    await waitFor(() => expect(desk.left.now.open?.now.face.is).toBe("text"));
    act(() => desk.left.now.open!.typedNow({ length: 3, read: () => "new" }));
    const stays = mayLeave();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(await stays).toBe(false);
    expect(desk.unsaved).toEqual(["nginx.conf"]);
    const goes = mayLeave();
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    expect(await goes).toBe(true);
    expect(set.fake.readFile("server_a", "/home/fake/nginx.conf")).toBe("new");
  });
  it("asks who may do what, and sets it", async () => {
    await open();
    fireEvent.contextMenu(within(left()).getByRole("option", { name: /nginx.conf/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Permissions/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole<HTMLInputElement>("textbox", { name: "Mode" }).value).toBe("644");
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Everyone: read" }));
    expect(within(dialog).getByRole<HTMLInputElement>("textbox", { name: "Mode" }).value).toBe("640");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(set.asked.at(-2)).toEqual({ method: "servers.files.change", params: { serverId: "server_a", change: { op: "mode", at: "/home/fake/nginx.conf", mode: 0o640, all: false } } });
  });
  it("says what a folder that does not open is about, and tries it again", async () => {
    await open();
    set.fake.fail("server_a", "no-permission");
    key(left(), "F5");
    // the rows he had stay, with the reason under them
    expect((await screen.findByRole("alert")).textContent).toBeTruthy();
    expect(names(left())).toEqual(["app", "nginx.conf"]);
    key(left(), "ArrowDown");
    key(left(), "Enter");
    const again = await screen.findByRole("button", { name: "Try again" });
    set.fake.fail("server_a", null);
    fireEvent.click(again);
    await waitFor(() => expect(names(left())).toEqual(["run.sh"]));
  });
});

describe("the copies list", () => {
  const copy = (id: string, over: Partial<ServerTransfer>): ServerTransfer => ({
    id, from: [{ at: "server", serverId: "server_a", file: `/srv/${id}` }], to: { at: "server", serverId: "server_c", file: "/srv" }, route: "through", shape: "tar", state: "running", waitId: null, clash: "ask", clashes: [],
    bytes: 25, totalBytes: 100, files: 0, totalFiles: 1, now: null, bytesPerSecond: 5, error: null, by: OWNER, startedAt: 1, endedAt: null, ...over,
  });
  const draw = (transfers: ServerTransfer[], call = vi.fn(async () => null)) => {
    const page = (rows: ServerTransfer[]) => <CopiesList state={{ ...set.fake.state(), transfers: rows }} computers={[]} call={call as never} />;
    const view = render(page(transfers));
    return { call, now: (rows: ServerTransfer[]) => view.rerender(page(rows)) };
  };
  it("is nothing without a copy, and gives each its verbs", async () => {
    const { call, now } = draw([]);
    expect(screen.queryByRole("region", { name: "Copies" })).toBeNull();
    now([copy("a", {}), copy("b", { state: "paused" }), copy("c", { state: "failed", error: "The disk is full." })]);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("25");
    fireEvent.click(screen.getByRole("button", { name: "Pause a" }));
    fireEvent.click(screen.getByRole("button", { name: "Go on with b" }));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    fireEvent.click(screen.getByRole("button", { name: "Stop a" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear ended" }));
    expect(call.mock.calls.map((c) => (c as unknown[])[1])).toEqual([{ id: "a", act: "pause" }, { id: "b", act: "resume" }, { id: "c", act: "resume" }, { id: "a", act: "stop" }, { id: "c", act: "clear" }]);
  });
  it("makes one he stopped anew, in the old one's place", async () => {
    const { call } = draw([copy("a", { state: "stopped", clash: "both" })]);
    expect(screen.getByRole("region", { name: "Copies" }).textContent).toContain("1 stopped");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(call.mock.calls).toEqual([
      ["servers.transfers.start", { from: [{ at: "server", serverId: "server_a", file: "/srv/a" }], to: { at: "server", serverId: "server_c", file: "/srv" }, clash: "both" }],
      ["servers.transfers.act", { id: "a", act: "clear" }],
    ]);
  });
  it("asks once for every copy that meets a name, and for no more once it is answered", async () => {
    const rows = [copy("a", { state: "clash", clashes: ["a"] }), copy("b", { state: "clash", clashes: ["b"] })];
    const { call, now } = draw(rows);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("checkbox", { name: /the other copy/ }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep both" }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    now(rows.map((r) => ({ ...r, state: "running", clashes: [] })));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(call.mock.calls.map((c) => (c as unknown[])[1])).toEqual([{ id: "a", act: "answer", clash: "both" }, { id: "b", act: "answer", clash: "both" }]);
  });
  it("leaves a question he closed in the list, to answer later", async () => {
    draw([copy("a", { state: "clash", clashes: ["a"] })]);
    fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });
});
