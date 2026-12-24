import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const w = vi.hoisted(() => ({ tree: {} as Record<string, [string, boolean][]>, fails: false, opened: vi.fn(async () => undefined) }));
vi.mock("../lib/connection", () => ({
  registry: { linkOf: () => ({ connected: true, onOpen: () => () => {} }) },
  useEnvironments: () => [{ id: "box", name: "The box" }],
}));
vi.mock("../lib/fs", () => ({
  listDir: async (_host: string, path: string) => {
    if (w.fails) throw new Error("It would not be read.");
    return (w.tree[path] ?? []).map(([name, isDir]) => ({ name, path: `${path}/${name}`, isDir, ignored: false }));
  },
}));
vi.mock("../lib/links/open", () => ({ openLinked: w.opened }));

import { closeFolderLook, folderLook, lookAtFolder } from "../lib/links/folderLook";
import { FolderLookHost } from "./FolderLook";

const onOpenFile = vi.fn();
const look = async () => {
  render(<FolderLookHost />);
  act(() => lookAtFolder({ host: "box", path: "/tmp/runs", name: "runs", size: 0, isDir: true }, onOpenFile, true));
  await screen.findByRole("dialog", { name: "runs" });
};
beforeEach(() => {
  w.fails = false;
  w.opened.mockClear();
  w.tree = { "/tmp/runs": [["pictures", true], ["notes.pdf", false]], "/tmp/runs/pictures": [["shot.png", false]] };
});
afterEach(() => (cleanup(), closeFolderLook()));

it("names the folder and its computer, and walks in and back", async () => {
  await look();
  expect(screen.getByText("On the box, too big to copy here")).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: "pictures" }));
  await screen.findByRole("button", { name: "shot.png" });
  fireEvent.click(screen.getByRole("button", { name: "runs" }));
  await screen.findByRole("button", { name: "notes.pdf" });
});

it("opens a file as its link would, and closes", async () => {
  await look();
  fireEvent.click(await screen.findByRole("button", { name: "notes.pdf" }));
  await waitFor(() => expect(w.opened).toHaveBeenCalledWith({ path: "/tmp/runs/notes.pdf", computer: "box", onOpenFile }));
  expect(folderLook()).toBeNull();
});

it("says a read that failed, and reads again", async () => {
  w.fails = true;
  await look();
  const retry = await screen.findByRole("button", { name: "Retry" });
  w.fails = false;
  fireEvent.click(retry);
  await screen.findByRole("button", { name: "notes.pdf" });
});
