import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FsEntry } from "../lib/fs";

const fs = vi.hoisted(() => ({
  root: { root: "/srv/agents/work", home: "/srv/agents", hostname: "box", platform: "linux", exists: true },
  tree: {} as Record<string, string[]>,
  pending: null as null | Promise<void>,
  slow: {} as Record<string, Promise<void>>,
  created: [] as string[],
  silent: false,
  broken: new Set<string>(),
}));

vi.mock("../lib/connection", () => ({
  registry: { linkOf: () => ({ connected: true, onOpen: () => () => {}, request: () => (fs.silent ? new Promise(() => {}) : Promise.resolve(fs.root)) }) },
  useEnvironments: () => [{ id: "box", name: "The box" }],
}));

vi.mock("../lib/fs", () => ({
  listDir: async (_env: string, path: string): Promise<FsEntry[]> => {
    if (fs.pending) await fs.pending;
    if (fs.slow[path]) await fs.slow[path];
    if (fs.broken.has(path)) throw new Error("The box did not answer.");
    return (fs.tree[path] ?? []).map((name) => ({ name, path: `${path}/${name}`, isDir: true }) as FsEntry);
  },
  createPath: async (_env: string, parent: string, name: string) => {
    fs.created.push(`${parent}/${name}`);
    return `${parent}/${name}`;
  },
}));

import { RemoteFolderDialog } from "./RemoteFolderDialog";

const flush = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));

describe("RemoteFolderDialog", () => {
  beforeEach(() => {
    fs.tree = { "/srv/agents/work": ["temp-code", "cosmic", ".hidden"], "/srv/agents/work/temp-code": [] };
    fs.pending = null;
    fs.slow = {};
    fs.created = [];
    fs.silent = false;
    fs.broken = new Set();
  });
  afterEach(cleanup);

  it("shows the list's shape while it loads, then the folders without hidden ones, and walks into one", async () => {
    let release = () => {};
    fs.pending = new Promise<void>((r) => (release = r));
    render(<RemoteFolderDialog environmentId="box" title="Add workspace" onClose={() => {}} onPick={() => {}} />);
    await flush();
    const dialog = screen.getByRole("dialog", { name: "Add a workspace on the box" });
    const frame = dialog.querySelector("[data-remote-folders]")!;
    // The rows' own piece given three sample folders, unseen and inert, and the trail's crumb from a sample name.
    const wait = frame.querySelector("[data-region][data-bones] [skullet-loading]")!;
    expect(wait.getAttribute("aria-hidden")).toBe("true");
    expect([...wait.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["temp-code", "cosmic", "lifeos-backend"]);
    expect(within(frame as HTMLElement).queryAllByRole("button")).toHaveLength(0);
    expect(dialog.querySelector("[data-slot=skeleton]")).toBeNull();
    await act(async () => {
      release();
      fs.pending = null;
    });
    await flush();
    expect(within(frame as HTMLElement).getAllByRole("button").map((r) => r.textContent)).toEqual(["temp-code", "cosmic"]);
    expect(within(dialog).getByRole("button", { name: "work" }).getAttribute("aria-current")).toBe("location");
    // The trail is a list a reader can count, not loose buttons.
    const trail = within(dialog).getByRole("navigation", { name: "Folder" });
    expect(trail.querySelector("ol")).not.toBeNull();
    expect(within(trail).getAllByRole("listitem")).toHaveLength(1);

    fireEvent.click(within(frame as HTMLElement).getByRole("button", { name: "temp-code" }));
    await flush();
    expect(within(dialog).getByText("No folders")).toBeTruthy();
    expect((within(dialog).getByLabelText("Folder path") as HTMLInputElement).value).toBe("/srv/agents/work/temp-code");
    expect(within(dialog).getByRole("button", { name: "temp-code" }).getAttribute("aria-current")).toBe("location");
  });

  it("a slow listing for a folder already left never lands over the newer one", async () => {
    fs.tree["/srv/agents/work/cosmic"] = ["plugins"];
    let release = () => {};
    fs.slow["/srv/agents/work/temp-code"] = new Promise<void>((r) => (release = r));
    render(<RemoteFolderDialog environmentId="box" onClose={() => {}} onPick={() => {}} />);
    await flush();
    const frame = screen.getByRole("dialog").querySelector("[data-remote-folders]") as HTMLElement;
    fireEvent.click(within(frame).getByRole("button", { name: "temp-code" }));
    const path = screen.getByLabelText("Folder path");
    fireEvent.change(path, { target: { value: "/srv/agents/work/cosmic" } });
    fireEvent.keyDown(path, { key: "Enter" });
    await flush();
    await act(async () => release());
    await flush();
    expect((screen.getByLabelText("Folder path") as HTMLInputElement).value).toBe("/srv/agents/work/cosmic");
    expect(within(frame).getAllByRole("button").map((b) => b.textContent)).toEqual(["plugins"]);
  });

  // council-3 S F9.1: a subfolder that fails to list keeps the last good list, with Retry for that subfolder.
  it("keeps the last good list when a subfolder fails to list, and Retry beside the error reads that subfolder again", async () => {
    fs.tree["/srv/agents/work/cosmic"] = ["plugins"];
    fs.broken.add("/srv/agents/work/cosmic");
    render(<RemoteFolderDialog environmentId="box" onClose={() => {}} onPick={() => {}} />);
    await flush();
    const dialog = screen.getByRole("dialog");
    const frame = () => dialog.querySelector("[data-remote-folders]") as HTMLElement;
    fireEvent.click(within(frame()).getByRole("button", { name: "cosmic" }));
    await flush();
    expect(within(dialog).queryByText("No folders")).toBeNull();
    expect(within(frame()).getAllByRole("button").map((b) => b.textContent)).toEqual(["temp-code", "cosmic"]);
    expect((within(dialog).getByLabelText("Folder path") as HTMLInputElement).value).toBe("/srv/agents/work");
    expect(within(dialog).getByText("The box did not answer.")).toBeTruthy();
    fs.broken.clear();
    const retry = within(dialog).getByRole("button", { name: "Retry" });
    retry.focus();
    fireEvent.click(retry);
    // While his Retry's read is out: the line he pressed stays, its Retry spinning and focused; the list stands, no bones (R3-O1).
    expect(within(dialog).getByText("The box did not answer.")).toBeTruthy();
    expect(retry.querySelector("[data-slot=busy-label][data-busy]")).not.toBeNull();
    expect(document.activeElement).toBe(retry);
    expect(frame().querySelector("[data-region][data-bones]")).toBeNull();
    await flush();
    expect(within(frame()).getAllByRole("button").map((b) => b.textContent)).toEqual(["plugins"]);
    expect((within(dialog).getByLabelText("Folder path") as HTMLInputElement).value).toBe("/srv/agents/work/cosmic");
    expect(within(dialog).queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("a first listing that fails draws no list, only the error with Retry", async () => {
    fs.broken.add("/srv/agents/work");
    render(<RemoteFolderDialog environmentId="box" onClose={() => {}} onPick={() => {}} />);
    await flush();
    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector("[data-remote-folders]")).toBeNull();
    expect(within(dialog).queryByText("No folders")).toBeNull();
    fs.broken.clear();
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
    await flush();
    expect(within(dialog.querySelector("[data-remote-folders]") as HTMLElement).getAllByRole("button").map((b) => b.textContent)).toEqual(["temp-code", "cosmic"]);
  });

  it("Use this folder picks the typed path once the exit has played", async () => {
    const onPick = vi.fn();
    render(<RemoteFolderDialog environmentId="box" onClose={() => {}} onPick={onPick} />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Use this folder" }));
    await waitFor(() => expect(onPick).toHaveBeenCalledWith("/srv/agents/work"));
    expect(onPick).toHaveBeenCalledTimes(1);
  });

  it("New folder takes focus, Escape in it puts the path back without closing, and Create and use makes and picks it", async () => {
    const onPick = vi.fn();
    const onClose = vi.fn();
    render(<RemoteFolderDialog environmentId="box" onClose={onClose} onPick={onPick} />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "New folder" }));
    const name = screen.getByLabelText("New folder name");
    expect(document.activeElement).toBe(name);
    fireEvent.keyDown(name, { key: "Escape" });
    await flush();
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByLabelText("Folder path")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "New folder" }));
    expect((screen.getByRole("button", { name: "Create and use" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("New folder name"), { target: { value: "scratch" } });
    fireEvent.click(screen.getByRole("button", { name: "Create and use" }));
    await flush();
    expect(fs.created).toEqual(["/srv/agents/work/scratch"]);
    await waitFor(() => expect(onPick).toHaveBeenCalledWith("/srv/agents/work/scratch"));
  });

  // council-2 S F9.2: one footer. While a new folder is named, its Cancel goes back to the list and its confirm
  // says Create and use; no second Cancel in the body, and no Use this folder that could take the parent.
  it("keeps one footer while a new folder is named: Cancel goes back to the list, the confirm is Create and use", async () => {
    const onClose = vi.fn();
    const onPick = vi.fn();
    render(<RemoteFolderDialog environmentId="box" onClose={onClose} onPick={onPick} />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "New folder" }));
    expect(screen.getAllByRole("button", { name: "Cancel" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Use this folder" })).toBeNull();
    const footer = document.querySelector("[data-slot=dialog-footer]") as HTMLElement;
    expect(within(footer).getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(within(footer).getByRole("button", { name: "Create and use" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("New folder name"), { target: { value: "scratch" } });
    fireEvent.click(within(footer).getByRole("button", { name: "Cancel" }));
    await flush();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("New folder name")).toBeNull();
    expect(screen.getByLabelText("Folder path")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "New folder" }));
    expect(screen.getByRole("button", { name: "Use this folder" })).toBeTruthy();
    expect(fs.created).toEqual([]);
    expect(onPick).not.toHaveBeenCalled();
  });

  it("makes the folder on Enter in its name field", async () => {
    const onPick = vi.fn();
    render(<RemoteFolderDialog environmentId="box" onClose={() => {}} onPick={onPick} />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "New folder" }));
    const name = screen.getByLabelText("New folder name");
    fireEvent.change(name, { target: { value: "scratch" } });
    fireEvent.submit(name.closest("form")!);
    await flush();
    expect(fs.created).toEqual(["/srv/agents/work/scratch"]);
    await waitFor(() => expect(onPick).toHaveBeenCalledWith("/srv/agents/work/scratch"));
  });

  it("titles itself with the caller's act on the host, in words, and never the host's id", async () => {
    render(<RemoteFolderDialog environmentId="box" onClose={() => {}} onPick={() => {}} />);
    await flush();
    expect(screen.getByRole("dialog", { name: "Open a project on the box" })).toBeTruthy();
    cleanup();
    render(<RemoteFolderDialog environmentId="box" title="Choose folder" onClose={() => {}} onPick={() => {}} />);
    await flush();
    expect(screen.getByRole("dialog", { name: "Choose a folder on the box" })).toBeTruthy();
    cleanup();
    render(<RemoteFolderDialog environmentId="local" onClose={() => {}} onPick={() => {}} />);
    await flush();
    expect(screen.getByRole("dialog", { name: "Open a project on another computer" })).toBeTruthy();
  });

  it("a host that never answers says so past 10 s, with Retry, instead of loading for good", async () => {
    vi.useFakeTimers();
    fs.silent = true;
    render(<RemoteFolderDialog environmentId="box" onClose={() => {}} onPick={() => {}} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_100);
    });
    expect(screen.getByText("The box did not answer")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(screen.getByRole("dialog").querySelector("[data-remote-folders]")).toBeNull();
    vi.useRealTimers();
  });
});
