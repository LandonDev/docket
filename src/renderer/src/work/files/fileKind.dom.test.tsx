// @vitest-environment jsdom
/**
 * A file open as itself (docs/DESIGN.md "The Files place"): the `file` kind's body in a Files tab under the file's
 * header, against a stand-in host that keeps one folder of files. The editor itself is CodeMirror, which needs a
 * layout jsdom has not: a plain field stands in for it here, and the session under it is the real one.
 */
import { act, cleanup, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FileBytes, FileSaved, FileTab } from "@shared/contract-work-files";
import type { CanvasItem, CanvasSource } from "@shared/work";
import type { FileEntry } from "@shared/work/files";
import type { WorkspaceMeta } from "../../lib/tcserver/types";
import { makeZip } from "../../../../main/server/work/templates/zip";

// The whole suite runs these beside a hundred other files: a wait for the screen is given room.
configure({ asyncUtilTimeout: 5000 });

interface Kept {
  text: string;
  version: number;
  changed: number;
  gone?: boolean;
  locked?: string;
  archive?: Uint8Array;
  unlisted?: boolean;
}
const disk = vi.hoisted(() => ({ files: new Map<string, unknown>(), calls: [] as { method: string; params: Record<string, unknown> }[], pushes: new Set<(push: Record<string, unknown>) => void>(), opens: new Set<() => void>(), down: false, platform: "darwin" }));
const kept = (path: string): Kept => disk.files.get(path) as Kept;

vi.mock("../../lib/connection", async (original) => {
  const pathOf = (ref: unknown): string => (ref as { path: string }).path;
  const b64 = (text: string): string => btoa(String.fromCharCode(...new TextEncoder().encode(text)));
  const linkOf = (id: string) => ({
    environmentId: id,
    connected: true,
    request: async (method: string, params: Record<string, unknown> = {}) => {
      disk.calls.push({ method, params });
      if (disk.down) throw new Error("not connected");
      if (method === "work.files.read") {
        const file = disk.files.get(pathOf(params.ref)) as Kept | undefined;
        if (!file || file.gone) throw new Error("Notes.md is not there any more.");
        if (file.unlisted && params.itemId !== "i1") throw new Error("That tab holds no copy to read.");
        if (file.archive) {
          const offset = Number(params.offset);
          const bytes = file.archive.subarray(offset, offset + Number(params.length));
          return { data: Buffer.from(bytes).toString("base64"), size: file.archive.length, version: `v${file.version}`, changed: file.changed, end: offset + bytes.length >= file.archive.length } satisfies FileBytes;
        }
        return { data: b64(file.text), size: file.text.length, version: `v${file.version}`, changed: file.changed, end: true, ...(file.locked ? { locked: file.locked } : {}) } satisfies FileBytes;
      }
      if (method === "work.files.stat") {
        // A Drive file picked in Google: its facts as Drive says them.
        if ((params.refs as { at: string }[])[0]?.at === "google") return { entries: [{ key: "google:pScan", ref: (params.refs as CanvasSource[])[0]!, folder: null, name: "Scan.pdf", kind: "other", size: 2048, changed: AT, shared: true } satisfies FileEntry] };
        return {
          entries: (params.refs as unknown[]).map((ref) => {
            const file = disk.files.get(pathOf(ref)) as Kept | undefined;
            const name = pathOf(ref).split("/").pop()!;
            return file && !file.gone && !file.unlisted ? ({ key: pathOf(ref), ref: ref as CanvasSource, folder: null, name, kind: name.endsWith(".zip") ? "archive" : name.endsWith(".mp3") ? "audio" : "text", size: 2_400_000, changed: file.changed } satisfies FileEntry) : null;
          }),
        };
      }
      if (method === "work.files.write") {
        const file = disk.files.get(pathOf(params.ref)) as Kept;
        if (params.copy) return { copy: { key: "c", ref: null, folder: null, name: "Notes (mine).md", kind: "text" } } satisfies FileSaved;
        if (file.gone) return { conflict: { gone: true } } satisfies FileSaved;
        if (params.version !== `v${file.version}`) return { conflict: { version: `v${file.version}`, changed: file.changed } } satisfies FileSaved;
        Object.assign(file, { text: params.text, version: file.version + 1, changed: file.changed + 60_000 });
        return { version: `v${file.version}`, changed: file.changed } satisfies FileSaved;
      }
      if (method === "work.files.copyBack") return { is: "ok" };
      if (method === "work.files.archive") return { entries: [{ name: "art/", size: 0, dir: true }, { name: "art/poster.png", size: 2048, dir: false }], more: true };
      if (method === "work.office.filesOpen") return null;
      if (method === "work.canvas.keep") return { path: "/w/kept.pdf", name: "kept.pdf" };
      // A document's History, as the host keeps it.
      if (method === "work.history.versions") return { versions: [{ id: "v2", at: AT, cause: "idle", by: ["owner"], kept: "snapshot" }, { id: "v1", at: AT - 3_600_000, cause: "named", label: "Practice is on Tuesday", by: ["owner"], kept: "snapshot" }], shared: false, names: { owner: "You" } };
      if (method === "work.history.branches") return { branches: [], names: {} };
      throw new Error(`unexpected ${method}`);
    },
    onPush: (listener: (push: Record<string, unknown>) => void) => (disk.pushes.add(listener), () => disk.pushes.delete(listener)),
    onOpen: (listener: () => void) => (disk.opens.add(listener), () => disk.opens.delete(listener)),
    onClose: () => () => undefined,
  });
  return { ...(await original<typeof import("../../lib/connection")>()), registry: { linkOf, link: linkOf, has: (id: string) => id !== "desk", environment: (id: string) => (id === "box" ? { name: "The box" } : undefined), environments: () => [], onLink: () => () => undefined } };
});
vi.mock("../../lib/hostPlatform", async (original) => ({ ...(await original<typeof import("../../lib/hostPlatform")>()), platformOf: () => disk.platform }));
// Open in Drive goes to the system's browser.
const opened = vi.hoisted(() => [] as string[]);
vi.mock("../../lib/native", async (original) => ({ ...(await original<typeof import("../../lib/native")>()), openUrl: async (url: string) => void opened.push(url) }));
// The editor's stand-in: a field that shows the text it was given and reports what is typed, read only when told.
vi.mock("./FileTextEditor", () => ({
  FileTextEditor: ({ name, text, readOnly, onChange }: { name: string; text: string; readOnly: boolean; onChange(text: string): void }) => (
    <textarea aria-label={name} defaultValue={text} readOnly={readOnly} onChange={(event) => onChange(event.target.value)} />
  ),
}));

const { FileTabView } = await import("./FileTabView");
const { JOURNAL_MS, SAVE_AFTER_MS } = await import("./fileSession");
const { flushItem } = await import("../canvas/flush");
const { dropKeptSessions } = await import("./FileKind");
const { tellOrigin } = await import("./saveAsPort");

const workspace = { id: "w1", environmentId: "box", path: "/w" } as Pick<WorkspaceMeta, "id" | "environmentId" | "path">;
const AT = new Date(2026, 10, 23, 13, 52).getTime();
const item = (path: string, over: Partial<CanvasItem> = {}): CanvasItem => ({ id: "i1", sessionId: "filespane_w1", workspaceId: "w1", kind: "file", title: path.split("/").pop()!, source: { at: "file", host: "env_box", path }, state: "open", position: 0, rev: 0, createdAt: 1, updatedAt: 1, ...over }) as CanvasItem;
const tab = (name: string, over: Partial<FileTab> = {}): FileTab => ({ id: "t1", kind: "file", name, itemId: "i1", key: name, ...over });
const line = (): string | null => document.querySelector("[data-files-save-line]")?.textContent ?? null;
const writes = (): Record<string, unknown>[] => disk.calls.filter((c) => c.method === "work.files.write").map((c) => c.params);

function show(path: string, over: { tab?: Partial<FileTab>; item?: Partial<CanvasItem>; copy?: { host: string; openThere?(): void; send?(): Promise<unknown>; reload?(): Promise<void>; keepBoth?(): Promise<void> } | null; onShowFolder?(): void } = {}) {
  const name = path.split("/").pop()!;
  return render(<FileTabView tab={tab(name, over.tab)} item={item(path, over.item)} panelId="p" workspace={workspace} where="Events" copy={over.copy ?? null} onClose={() => undefined} onShowFolder={over.onShowFolder} />);
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 10, 23, 14, 30), toFake: ["Date"] });
  disk.files.clear();
  disk.calls.length = 0;
  disk.pushes.clear();
  disk.opens.clear();
  disk.down = false;
  disk.platform = "darwin";
  disk.files.set("/w/Events/Notes.md", { text: "first line\n", version: 1, changed: AT } satisfies Kept);
});
afterEach(() => {
  cleanup();
  dropKeptSessions();
  tellOrigin("i1", null);
  vi.useRealTimers();
});

describe("a text file in a tab", () => {
  it("opens in the editor, and the line under its name says when it was saved and where: the folder is a press", async () => {
    const onShowFolder = vi.fn();
    show("/w/Events/Notes.md", { onShowFolder });
    const field = (await screen.findByRole("textbox", { name: "Notes.md" })) as HTMLTextAreaElement;
    expect(field.value).toBe("first line\n");
    await waitFor(() => expect(line()).toBe("Saved 1:52 PM in Events"));
    fireEvent.click(screen.getByRole("button", { name: "Events" }));
    expect(onShowFolder).toHaveBeenCalledTimes(1);
    // There is no save press anywhere.
    expect(screen.queryByRole("button", { name: /save/i })).toBeNull();
  });

  it("saves what he types after a pause, naming the version it read", async () => {
    show("/w/Events/Notes.md");
    const field = await screen.findByRole("textbox", { name: "Notes.md" });
    await waitFor(() => expect(line()).toContain("Saved"));
    fireEvent.change(field, { target: { value: "first line\nsecond\n" } });
    // Inside the pause the last Saved line stays (canvas/calm.ts).
    expect(line()).toBe("Saved 1:52 PM in Events");
    expect(writes()).toEqual([]);
    await waitFor(() => expect(writes()).toHaveLength(1), { timeout: SAVE_AFTER_MS + 1500 });
    expect(writes()[0]).toMatchObject({ workspaceId: "w1", text: "first line\nsecond\n", version: "v1" });
    await waitFor(() => expect(line()).toBe("Saved 1:53 PM in Events"));
    expect(kept("/w/Events/Notes.md").text).toBe("first line\nsecond\n");
  });

  it("never writes over a second writer: the line takes the foreground with Reload and Keep Both", async () => {
    show("/w/Events/Notes.md");
    const field = await screen.findByRole("textbox", { name: "Notes.md" });
    await waitFor(() => expect(line()).toContain("Saved"));
    Object.assign(kept("/w/Events/Notes.md"), { text: "theirs\n", version: 2, changed: new Date(2026, 10, 23, 14, 4).getTime() });
    fireEvent.change(field, { target: { value: "mine\n" } });
    await waitFor(() => expect(line()).toBe("This file changed at 2:04 PM"), { timeout: SAVE_AFTER_MS + 1500 });
    expect(document.querySelector("[data-files-save-line]")).toMatchObject({ className: expect.stringContaining("text-foreground") });
    expect(document.querySelector("[data-files-save-line]")!.getAttribute("role")).toBe("status");
    expect(kept("/w/Events/Notes.md").text).toBe("theirs\n");
    expect(screen.getByRole("button", { name: "Keep Both" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Notes.md" }) as HTMLTextAreaElement).value).toBe("theirs\n"));
    await waitFor(() => expect(line()).toBe("Saved 2:04 PM in Events"));
  });

  it("keeps his text as a copy beside the file on that press", async () => {
    show("/w/Events/Notes.md");
    const field = await screen.findByRole("textbox", { name: "Notes.md" });
    await waitFor(() => expect(line()).toContain("Saved"));
    Object.assign(kept("/w/Events/Notes.md"), { text: "theirs\n", version: 2, changed: AT + 720_000 });
    fireEvent.change(field, { target: { value: "mine\n" } });
    fireEvent.click(await screen.findByRole("button", { name: "Keep Both" }, { timeout: SAVE_AFTER_MS + 1500 }));
    await waitFor(() => expect(writes().at(-1)).toMatchObject({ copy: true, text: "mine\n" }));
    expect(kept("/w/Events/Notes.md").text).toBe("theirs\n");
  });

  it("answers a close whose words did not go in as failed, and one whose words went as sent", async () => {
    show("/w/Events/Notes.md");
    const field = await screen.findByRole("textbox", { name: "Notes.md" });
    await waitFor(() => expect(line()).toContain("Saved"));
    fireEvent.change(field, { target: { value: "sent at the close\n" } });
    await expect(flushItem("i1")).resolves.toBe("sent");
    expect(kept("/w/Events/Notes.md").text).toBe("sent at the close\n");
    // A second writer changed the file: his words stay here, and the close is told so.
    Object.assign(kept("/w/Events/Notes.md"), { text: "theirs\n", version: 9 });
    fireEvent.change(field, { target: { value: "not in the file\n" } });
    await expect(flushItem("i1")).resolves.toBe("failed");
    expect(kept("/w/Events/Notes.md").text).toBe("theirs\n");
  });

  it("sends what waits when the tab closes under the editor", async () => {
    const shown = show("/w/Events/Notes.md");
    const field = await screen.findByRole("textbox", { name: "Notes.md" });
    await waitFor(() => expect(line()).toContain("Saved"));
    fireEvent.change(field, { target: { value: "typed, then closed\n" } });
    shown.unmount();
    await waitFor(() => expect(kept("/w/Events/Notes.md").text).toBe("typed, then closed\n"));
  });

  it("sends the words typed while the link was down once it opens again", async () => {
    show("/w/Events/Notes.md");
    const field = await screen.findByRole("textbox", { name: "Notes.md" });
    await waitFor(() => expect(line()).toContain("Saved"));
    disk.down = true;
    fireEvent.change(field, { target: { value: "typed while away\n" } });
    // The line names the computer that is not answering, as every line of its family does.
    await waitFor(() => expect(line()).toBe("The box is not answering. Changes wait here"), { timeout: SAVE_AFTER_MS + 1500 });
    disk.down = false;
    act(() => disk.opens.forEach((listener) => listener()));
    await waitFor(() => expect(line()).toBe("Saved 1:53 PM in Events"));
    expect(kept("/w/Events/Notes.md").text).toBe("typed while away\n");
  });

  it("follows a rename made while it is open: the next words go to the renamed file", async () => {
    const shown = show("/w/Events/Notes.md");
    const field = await screen.findByRole("textbox", { name: "Notes.md" });
    await waitFor(() => expect(line()).toContain("Saved"));
    // The host renamed it and re-pointed the item (files/moved.ts).
    disk.files.set("/w/Events/Practice.md", kept("/w/Events/Notes.md"));
    disk.files.delete("/w/Events/Notes.md");
    shown.rerender(<FileTabView tab={tab("Practice.md")} item={item("/w/Events/Practice.md", { title: "Practice.md" })} panelId="p" workspace={workspace} where="Events" copy={null} onClose={() => undefined} />);
    fireEvent.change(field, { target: { value: "typed after the rename\n" } });
    await waitFor(() => expect(kept("/w/Events/Practice.md").text).toBe("typed after the rename\n"), { timeout: SAVE_AFTER_MS + 1500 });
    expect(writes().at(-1)).toMatchObject({ ref: { path: "/w/Events/Practice.md" }, version: "v1" });
    await waitFor(() => expect(line()).toBe("Saved 1:53 PM in Events"));
  });

  it("is read only where the host would refuse a save, and says why in the line", async () => {
    disk.files.set("/cloud/General/Agenda.md", { text: "team text\n", version: 1, changed: AT, locked: "Files in the Windows VM cannot be changed from here yet. Open it there." } satisfies Kept);
    show("/cloud/General/Agenda.md");
    const field = (await screen.findByRole("textbox", { name: "Agenda.md" })) as HTMLTextAreaElement;
    expect(field.readOnly).toBe(true);
    await waitFor(() => expect(line()).toBe("Read only. Files in the Windows VM cannot be changed from here yet. Open it there"));
  });

  it("takes a change made elsewhere when the folder says something changed and nothing waits here", async () => {
    show("/w/Events/Notes.md");
    await screen.findByRole("textbox", { name: "Notes.md" });
    await waitFor(() => expect(line()).toContain("Saved"));
    Object.assign(kept("/w/Events/Notes.md"), { text: "changed by a thread\n", version: 2, changed: AT + 120_000 });
    act(() => disk.pushes.forEach((listener) => listener({ push: "work.files", workspaceId: "w1", at: "file:env_box:/w/Events" })));
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Notes.md" }) as HTMLTextAreaElement).value).toBe("changed by a thread\n"));
  });
});

describe("words the host has not taken, when the editor goes", () => {
  it("keeps a switched-away editor's send for a close and the link's return, and shows its words when drawn again", async () => {
    const shown = show("/w/Events/Notes.md");
    const field = await screen.findByRole("textbox", { name: "Notes.md" });
    await waitFor(() => expect(line()).toContain("Saved"));
    disk.down = true;
    fireEvent.change(field, { target: { value: "typed, then another tab\n" } });
    // Another tab chosen: the body goes, its words are not in the file.
    shown.unmount();
    await expect(flushItem("i1")).resolves.toBe("failed");
    const back = show("/w/Events/Notes.md");
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Notes.md" }) as HTMLTextAreaElement).value).toBe("typed, then another tab\n"));
    back.unmount();
    disk.down = false;
    act(() => disk.opens.forEach((listener) => listener()));
    await waitFor(() => expect(kept("/w/Events/Notes.md").text).toBe("typed, then another tab\n"));
    // Landed: nothing is held for the item any more.
    await expect(flushItem("i1")).resolves.toBe("sent");
  });

  it("sends the first window's words when a second window closes the shared tab while its link is down", async () => {
    const shown = show("/w/Events/Notes.md");
    const field = await screen.findByRole("textbox", { name: "Notes.md" });
    await waitFor(() => expect(line()).toContain("Saved"));
    disk.down = true;
    fireEvent.change(field, { target: { value: "typed here, closed there\n" } });
    // The other window's close takes the item from this one (handle.ts tabClose).
    shown.unmount();
    disk.down = false;
    act(() => disk.opens.forEach((listener) => listener()));
    await waitFor(() => expect(kept("/w/Events/Notes.md").text).toBe("typed here, closed there\n"));
  });

  it("offers an unsent draft after the app went with no word, and Restore puts it in the file by its version", async () => {
    const { DraftStore } = await import("../../../../main/drafts");
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const dir = join(mkdtempSync(join(tmpdir(), "tc-drafts-")), "drafts");
    const portOf = (store: InstanceType<typeof DraftStore>) => ({ put: (d: never) => store.put(d, 1), drop: (k: never) => store.drop(k), release: (k: never) => store.release(k), list: (k: never) => store.list(k) });
    const first = new DraftStore(dir);
    const second = new DraftStore(dir);
    Object.assign(window, { api: { drafts: portOf(first) } });
    try {
      const shown = show("/w/Events/Notes.md");
      const field = await screen.findByRole("textbox", { name: "Notes.md" });
      await waitFor(() => expect(line()).toContain("Saved"));
      disk.down = true;
      fireEvent.change(field, { target: { value: "first line\none\n" } });
      fireEvent.change(field, { target: { value: "first line\none\ntwo\n" } });
      // The journal's span ends: the last key is written (a kill inside the span keeps the key before it).
      await new Promise((r) => setTimeout(r, JOURNAL_MS + 20));
      await first.settled();
      // Killed: no close, no send, and the app starts again on the same folder.
      shown.unmount();
      dropKeptSessions();
      disk.down = false;
      Object.assign(window, { api: { drafts: portOf(second) } });
      show("/w/Events/Notes.md");
      await waitFor(() => expect(line()).toBe("Edits from 2:30 PM were not saved"));
      expect((screen.getByRole("textbox", { name: "Notes.md" }) as HTMLTextAreaElement).readOnly).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Restore" }));
      await waitFor(() => expect(kept("/w/Events/Notes.md").text).toBe("first line\none\ntwo\n"));
      expect(writes().at(-1)).toMatchObject({ version: "v1" });
      await waitFor(() => expect((screen.getByRole("textbox", { name: "Notes.md" }) as HTMLTextAreaElement).readOnly).toBe(false));
    } finally {
      Object.assign(window, { api: undefined });
      await Promise.all([first.settled(), second.settled()]);
      rmSync(join(dir, ".."), { recursive: true, force: true });
    }
  });
});

describe("a file no editor here shows", () => {
  it("shows its facts with Download, and nothing says there is no viewer", async () => {
    disk.files.set("/w/Events/Assets.zip", { text: "PK", version: 1, changed: AT } satisfies Kept);
    show("/w/Events/Assets.zip");
    const facts = await waitFor(() => {
      const el = document.querySelector("[data-file-facts]");
      expect(el).toBeTruthy();
      return el!;
    });
    // The header names the file; the page under it says its facts in one sentence and never the name again.
    expect(facts.textContent).not.toContain("Assets.zip");
    expect(facts.querySelector("h3")).toBeNull();
    expect(facts.textContent).toContain("Archive, 2 MB, changed 1:52 PM");
    expect(screen.getByRole("button", { name: "Download" })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/no viewer/i);
    // Its bytes are not read to show its facts, and the header keeps the frame's own line.
    expect(disk.calls.map((c) => c.method).filter((m) => m !== "work.files.archive")).toEqual(["work.files.stat"]);
    expect(document.querySelector("[data-files-header]")!.textContent).toContain("In Events");
  });

  it("shows a picked Drive PDF as its facts with Open in Drive alone, and reads none of its bytes", async () => {
    opened.length = 0;
    show("/w/Scan.pdf", { item: { source: { at: "google", account: "landon@example.com", fileId: "pScan", mime: "application/pdf" } } });
    const facts = await waitFor(() => {
      const el = document.querySelector("[data-file-facts]");
      expect(el).toBeTruthy();
      return el!;
    });
    expect(facts.textContent).toContain("2 KB");
    expect([...facts.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Open in Drive"]);
    fireEvent.click(screen.getByRole("button", { name: "Open in Drive" }));
    expect(opened).toEqual(["https://drive.google.com/file/d/pScan/view"]);
    expect(disk.calls.map((c) => c.method)).toEqual(["work.files.stat"]);
  });

  it("lists what a zip holds under its facts, from its directory alone, and says when it holds more", async () => {
    disk.files.set("/w/Events/Assets.zip", { text: "PK", version: 1, changed: AT } satisfies Kept);
    show("/w/Events/Assets.zip");
    const listing = await screen.findByRole("list", { name: "In this archive" });
    expect([...listing.querySelectorAll("[role=listitem]")].map((row) => row.textContent)).toEqual(["art", "poster.png2 KB"]);
    expect(listing.textContent).toContain("It holds more than are listed here.");
    expect(disk.calls.some((c) => c.method === "work.files.read")).toBe(false);
  });

  it("lists the zip from the tab's own copy when the path is outside the listed places", async () => {
    disk.files.set("/copies/Assets.zip", { text: "", version: 1, changed: AT, unlisted: true, archive: makeZip({ "art/poster.png": "poster" }) } satisfies Kept);
    show("/copies/Assets.zip");
    expect((await screen.findByRole("list", { name: "In this archive" })).textContent).toContain("poster.png");
    expect(screen.queryByText("It is not where it was.")).toBeNull();
    expect(disk.calls.filter((c) => c.method === "work.files.read").map((c) => c.params.itemId)).toEqual(["i1", "i1"]);
    expect(disk.calls.some((c) => c.method === "work.files.archive")).toBe(false);
  });

  it.each([["desk", "darwin", false], ["box", "linux", false], ["box", "darwin", true]] as const)(
    "matches the row's native app capability for %s on %s",
    async (link, platform, available) => {
      disk.platform = platform;
      const root = { at: "file", host: "desk", path: "/library" } as const;
      const file = { ...root, path: "/library/Assets.zip" };
      const copy = { link, host: "Desk PC", wire: "files", place: { id: "lib", kind: "teams", name: "General", host: "Desk PC", env: "desk", shared: true, can: [], state: { state: "ok" }, root } } as const;
      tellOrigin("i1", { folder: { copy: { ...copy, place: { ...copy.place, can: [] } }, at: root, name: "General", where: "General" }, name: "Assets.zip", file });
      disk.files.set("/w/Events/Assets.zip", { text: "PK", version: 1, changed: AT } satisfies Kept);
      show("/w/Events/Assets.zip");
      await screen.findByRole("list", { name: "In this archive" });
      const button = screen.queryByRole("button", { name: "Open in its app" });
      expect(Boolean(button)).toBe(available);
      if (button) {
        fireEvent.click(button);
        await waitFor(() => expect(disk.calls).toContainEqual({ method: "work.office.filesOpen", params: { source: file } }));
      }
    },
  );

  it("plays a sound here on a press: nothing of it is read before, and its bytes come by the tab's own item", async () => {
    const made: Blob[] = [];
    Object.assign(URL, { createObjectURL: (blob: Blob) => (made.push(blob), "blob:sound"), revokeObjectURL: () => undefined });
    disk.files.set("/w/Events/theme.mp3", { text: "ID3", version: 1, changed: AT } satisfies Kept);
    show("/w/Events/theme.mp3");
    const play = await screen.findByRole("button", { name: "Play" });
    expect(document.querySelector("[data-file-facts='audio']")).toBeTruthy();
    expect(disk.calls.some((c) => c.method === "work.files.read")).toBe(false);
    await act(async () => void fireEvent.click(play));
    await waitFor(() => expect(document.querySelector("audio")?.getAttribute("src")).toBe("blob:sound"));
    expect(disk.calls.filter((c) => c.method === "work.files.read").map((c) => c.params.itemId)).toEqual(["i1"]);
    expect(made[0]!.type).toBe("audio/mpeg");
    expect(screen.getByRole("button", { name: "Download" })).toBeTruthy();
  });
});

describe("two files in one tab", () => {
  it("shows the second file at the side under a head of its own, and its close leaves the tab's own file", async () => {
    disk.files.set("/w/Events/Rules.md", { text: "no outside food\n", version: 1, changed: AT } satisfies Kept);
    const onCloseSide = vi.fn();
    render(
      <FileTabView
        tab={tab("Notes.md", { side: { itemId: "i2", key: "Rules.md", name: "Rules.md" } })}
        item={item("/w/Events/Notes.md")}
        sideItem={item("/w/Events/Rules.md", { id: "i2" })}
        onCloseSide={onCloseSide}
        panelId="p"
        workspace={workspace}
        where="Events"
        copy={null}
        onClose={() => undefined}
      />,
    );
    expect(((await screen.findByRole("textbox", { name: "Notes.md" })) as HTMLTextAreaElement).value).toBe("first line\n");
    const side = screen.getByRole("region", { name: "Rules.md" });
    expect(((await screen.findByRole("textbox", { name: "Rules.md" })) as HTMLTextAreaElement).value).toBe("no outside food\n");
    // Each file says where its own saving stands.
    await waitFor(() => expect(side.querySelector("[data-files-save-line]")?.textContent).toBe("Saved 1:52 PM"));
    expect(document.querySelector("[data-files-header] [data-files-save-line]")?.textContent).toBe("Saved 1:52 PM in Events");
    fireEvent.click(screen.getByRole("button", { name: "Close Rules.md" }));
    expect(onCloseSide).toHaveBeenCalledTimes(1);
    // A sash stands between the two, to give either more room.
    expect(screen.getByRole("separator", { name: "Resize the two files" })).toBeTruthy();
  });
});

describe("the frame's own lines", () => {
  it("says whose copy a copy is, with the press that opens the file where it is kept", async () => {
    const openThere = vi.fn();
    disk.files.set("/data/copies/Agenda.md", { text: "team text\n", version: 1, changed: AT, locked: "This is a copy. Changes are made where the file is kept." } satisfies Kept);
    show("/data/copies/Agenda.md", { tab: { copyOf: { host: "env_mac", path: "/Users/l/OneDrive/Agenda.md" } }, copy: { host: "MacBook", openThere } });
    await screen.findByRole("textbox", { name: "Agenda.md" });
    await waitFor(() => expect(line()).toBe("A copy from MacBook. Changes stay here"));
    fireEvent.click(screen.getByRole("button", { name: "Open on MacBook" }));
    await waitFor(() => expect(openThere).toHaveBeenCalledTimes(1));
    // The read named the tab's own item, since a copy lies in no place.
    expect(disk.calls.find((c) => c.method === "work.files.read")!.params).toMatchObject({ itemId: "i1" });
  });
});

describe("a copy that saves back to its file", () => {
  const COPY = "/data/copies/Agenda.md";
  const copyOf = { host: "env_mac", path: "/Users/l/OneDrive/Agenda.md" };
  beforeEach(() => disk.files.set(COPY, { text: "team text\n", version: 1, changed: AT } satisfies Kept));
  const header = (): HTMLElement => document.querySelector("[data-files-header]")!;

  it("says the file is on its computer, saves into the copy, then asks the host to send it back", async () => {
    show(COPY, { tab: { copyOf, back: { is: "ok" } }, copy: { host: "MacBook" } });
    const field = await screen.findByRole("textbox", { name: "Agenda.md" });
    await waitFor(() => expect(line()).toBe("On MacBook"));
    // Nothing is sent for the line read at open.
    expect(disk.calls.some((c) => c.method === "work.files.copyBack")).toBe(false);
    fireEvent.change(field, { target: { value: "team text\nmore\n" } });
    // Nothing has gone yet: the line keeps where the file stands.
    expect(line()).toBe("On MacBook");
    await waitFor(() => expect(disk.calls.filter((c) => c.method === "work.files.copyBack").map((c) => c.params)).toEqual([{ workspaceId: "w1", tabId: "t1" }]), { timeout: 5000 });
    expect(writes()[0]).toMatchObject({ ref: { at: "file", host: "env_box", path: COPY }, text: "team text\nmore\n" });
  });

  it("says when its file last took his changes, muted, with no press", async () => {
    show(COPY, { tab: { copyOf, back: { is: "ok", at: AT } }, copy: { host: "MacBook" } });
    await waitFor(() => expect(line()).toBe("Saved to MacBook 1:52 PM"));
    expect(header().querySelector("[data-files-save-line]")!.className).toContain("text-muted-foreground");
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("says a file that changed there in the foreground, with Reload and Keep Both", async () => {
    const keepBoth = vi.fn(async () => undefined);
    kept(COPY).unlisted = true;
    show(COPY, { tab: { copyOf, back: { is: "changed", at: AT } }, copy: { host: "MacBook", keepBoth, reload: async () => undefined } });
    await screen.findByRole("textbox", { name: "Agenda.md" });
    await waitFor(() => expect(line()).toBe("This file changed on MacBook"));
    await act(async () => void window.dispatchEvent(new FocusEvent("focus")));
    expect(line()).toBe("This file changed on MacBook");
    expect(header().querySelector("[data-files-save-line]")!.className).toContain("text-foreground");
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep Both" }));
    await waitFor(() => expect(keepBoth).toHaveBeenCalledTimes(1));
  });

  it("says its computer is not answering, with Retry, which sends again", async () => {
    const send = vi.fn(async () => ({ is: "ok" }));
    show(COPY, { tab: { copyOf, back: { is: "away" } }, copy: { host: "MacBook", send } });
    await waitFor(() => expect(line()).toBe("MacBook is not answering. Changes wait here"));
    expect(header().querySelector("[data-files-save-line]")!.getAttribute("role")).toBe("status");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  });

  it("says its computer refused, in that computer's words", async () => {
    show(COPY, { tab: { copyOf, back: { is: "refused", detail: "this host's bridge is off for that host (Settings → Hosts)" } }, copy: { host: "MacBook", send: async () => undefined } });
    await waitFor(() => expect(line()).toBe("MacBook refused the save. This host's bridge is off for that host (Settings → Hosts)"));
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("keeps the copy's own line where its kind saves into the copy alone: changes stay here", async () => {
    show(COPY, { tab: { copyOf }, copy: { host: "MacBook" } });
    await screen.findByRole("textbox", { name: "Agenda.md" });
    await waitFor(() => expect(line()).toBe("A copy from MacBook. Changes stay here"));
  });
});

describe("a document's History in its Files tab", () => {
  it("shows the versions list at the file's side, under its own head", async () => {
    const path = "/w/Events/Notes.md";
    const history = { ...item(path), id: "h1", kind: "history" } as CanvasItem;
    render(<FileTabView tab={tab("Notes.md")} item={item(path)} historyItem={history} panelId="p" workspace={workspace} where="Events" copy={null} onClose={() => undefined} />);
    const side = document.querySelector<HTMLElement>('[data-files-side][aria-label="History"]')!;
    expect(side).toBeTruthy();
    await waitFor(() => expect(side.textContent).toContain("Practice is on Tuesday"));
    // The departing loading sample has three rows of its own. Check the
    // final DOM once the two versions are the only checkboxes left.
    await waitFor(() => expect(side.querySelectorAll('[role="checkbox"]')).toHaveLength(2));
    expect(disk.calls.find((c) => c.method === "work.history.versions")?.params).toMatchObject({ source: { at: "file", path } });
  });

  it("closes on Escape when it lies over a narrow file, before anything else; side by side, Escape leaves it open", async () => {
    const path = "/w/Events/Notes.md";
    const history = { ...item(path), id: "h1", kind: "history" } as CanvasItem;
    const onCloseHistory = vi.fn();
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(420);
    try {
      const narrow = render(<FileTabView tab={tab("Notes.md")} item={item(path)} historyItem={history} onCloseHistory={onCloseHistory} panelId="p" workspace={workspace} where="Events" copy={null} onClose={() => undefined} />);
      await waitFor(() => expect(document.querySelector("[data-files-main]")?.hasAttribute("inert")).toBe(true));
      const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      window.dispatchEvent(escape);
      expect(onCloseHistory).toHaveBeenCalledTimes(1);
      expect(escape.defaultPrevented).toBe(true);
      narrow.unmount();
      width.mockReturnValue(1200);
      render(<FileTabView tab={tab("Notes.md")} item={item(path)} historyItem={history} onCloseHistory={onCloseHistory} panelId="p" workspace={workspace} where="Events" copy={null} onClose={() => undefined} />);
      await waitFor(() => expect(screen.getByRole("separator", { name: "Resize the two files" })).toBeTruthy());
      fireEvent.keyDown(window, { key: "Escape" });
      expect(onCloseHistory).toHaveBeenCalledTimes(1);
    } finally {
      width.mockRestore();
    }
  });
});
