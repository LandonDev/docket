// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TeamsLibrary, TeamsRoot } from "@shared/contract-work-office";
import type { Link } from "../../lib/connection/link";
const picked = vi.hoisted(() => ({ path: "J:\\Shared\\Esports" as string | null }));
vi.mock("../../lib/fs", () => ({ pickFolder: async () => picked.path }));
// What this window's key on the computer may do: his own desktop's admin key, or a lesser one.
const keyMay = vi.hoisted(() => ({ methods: null as Set<string> | null }));
vi.mock("../../lib/linkMay", () => ({ useLinksMay: () => (_env: string, method: string) => keyMay.methods === null || keyMay.methods.has(method) }));
import { folderHint, libraryTitle, TeamsFilesRow, withRoot } from "./TeamsFilesRow";

afterEach(() => {
  cleanup();
  keyMay.methods = null;
});

const FOUND: TeamsLibrary = { id: "h~1", host: "h", path: "/c/S/Purdue Esports - Documents", team: "Purdue Esports", library: null, tenant: "Purdue University", kind: "channels", channels: [], web: null, found: true };

/** A host that keeps his list as filesSetRoots leaves it. */
function fakeHost() {
  let roots: TeamsRoot[] = [];
  // His copy-out switch, off by folder (every place's default is on).
  const copyOff = new Set<string>();
  const calls: { method: string; params: unknown }[] = [];
  // A folder he added himself is a library the host did not find.
  const added = (): TeamsLibrary[] => roots.filter((r) => r.folder !== FOUND.path && !r.off).map((r) => ({ ...FOUND, id: `h~${r.folder}`, path: r.folder, team: r.folder.split("/").pop()!, found: false, ...(host.slow ? { slow: host.slow } : {}) }));
  const state = () => ({
    libraries: [...(roots.some((r) => r.folder === FOUND.path && r.off) ? [] : [{ ...FOUND, web: roots.find((r) => r.folder === FOUND.path)?.web ?? null }]), ...added()].map((l) => (copyOff.has(l.path) ? l : { ...l, copyOut: true as const })),
    roots,
    off: roots.filter((r) => r.off).map((r) => r.folder),
  });
  const host = { refuse: null as string | null, opensIn: "here" as "here" | "live", slow: null as string | null };
  const link = {
    connected: true,
    onOpen: () => () => {},
    request: (method: string, params: unknown) => {
      calls.push({ method, params });
      if (method === "work.office.live.setLibraryDefault") host.opensIn = (params as { mode: "here" | "live" }).mode;
      if (method.startsWith("work.office.live.")) return Promise.resolve({ mode: host.opensIn });
      if (method === "work.office.filesCopyOut") {
        const { folder, on } = params as { folder: string; on: boolean };
        if (on) copyOff.delete(folder);
        else copyOff.add(folder);
      }
      if (method === "work.office.filesSetRoots") {
        if (host.refuse) return Promise.reject(new Error(host.refuse));
        roots = (params as { roots: TeamsRoot[] }).roots;
      }
      return Promise.resolve(state());
    },
  } as unknown as Link;
  return { link, calls, host };
}

describe("Folders in Settings", () => {
  it("says on each library's row where its Office files open, and changes it in the row's dialog", async () => {
    const { link, calls, host } = fakeHost();
    host.opensIn = "live";
    await act(async () => void render(<TeamsFilesRow link={link} title="Folders" editable explain />));
    // The way every library opens is said once, in the heading's line; no row repeats it.
    expect(await screen.findByText(/Office files open in Office for the web\./)).toBeTruthy();
    expect(screen.getByText(/On means listed in Files\./)).toBeTruthy();
    expect(calls).toContainEqual({ method: "work.office.live.libraryDefault", params: { libraryId: FOUND.id } });
    // The row's one control is its switch; where its files open and its web link are in its dialog.
    const row = screen.getByText("Purdue Esports").closest<HTMLElement>("[data-slot=page-row]")!;
    expect(within(row).queryByRole("combobox")).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Purdue Esports: where its files open" })));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("combobox", { name: "Office files open in" }).textContent).toContain("Office for the web");
  });

  it("offers no change to the list where this window cannot edit it, only each folder's copy switch, and says where it is changed", async () => {
    keyMay.methods = new Set(["work.office.filesCopyOut"]);
    const { link } = fakeHost();
    await act(async () => void render(<TeamsFilesRow link={link} title="Folders on PURDUE-LT" editable={false} elsewhere="Changed from PURDUE-LT." />));
    await screen.findByText("Purdue Esports");
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add folder…" })).toBeNull();
    expect(screen.getByText("Changed from PURDUE-LT.")).toBeTruthy();
    // His key there may set the switch (`work.office.filesCopyOut`, admin): the row opens to it alone.
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Purdue Esports: where its files open" })));
    expect(await screen.findByRole("switch", { name: "Threads may copy files out" })).toBeTruthy();
    expect(screen.queryByText("Office files open in")).toBeNull();
    expect(screen.queryByText("Web link")).toBeNull();
  });

  it("lists the Windows VM's libraries apart from the computer's own", async () => {
    const { link } = fakeHost();
    const request = link.request;
    (link as unknown as { request: typeof request }).request = (async (method: string, params: unknown) => {
      const answer = (await request(method, params)) as { libraries: TeamsLibrary[] };
      return method === "work.office.filesLibraries" ? { ...answer, libraries: [...answer.libraries, { ...FOUND, id: "h~vm", path: "C:/Users/tc/Events", team: "Events", vm: true }] } : answer;
    }) as typeof request;
    await act(async () => void render(<TeamsFilesRow link={link} title="Folders in the Windows VM" editable vm />));
    expect(await screen.findByText("Events")).toBeTruthy();
    expect(screen.queryByText("Purdue Esports")).toBeNull();
  });

  it("names a found library by its team, its folder in the row's tip; a folder he added shows its path", async () => {
    const { link } = fakeHost();
    await act(async () => void render(<TeamsFilesRow link={link} title="Folders" editable />));
    const tip = screen.getByText("Purdue Esports").closest("[data-library-path]")!;
    expect(tip.getAttribute("data-library-path")).toBe(FOUND.path);
    // The keyboard reaches the path too: focus opens the tip as hover does.
    expect(tip.getAttribute("tabindex")).toBe("0");
    expect(tip.className).toContain("focus-ring");
    expect(screen.queryByText(FOUND.path)).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add folder…" })));
    fireEvent.change(screen.getByLabelText("Folder"), { target: { value: "/c/S/RecWell - Site Policies" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add" })));
    expect(await screen.findByText("/c/S/RecWell - Site Policies")).toBeTruthy();
  });

  /** Council round 6 (Sol P3): the slow reader's reason was joined to the path with a middle dot. */
  it("says a slow folder's reason on its own line under the path", async () => {
    const { link, host } = fakeHost();
    host.slow = "Read without the folder reader, so it lists slowly";
    await act(async () => void render(<TeamsFilesRow link={link} title="Folders" editable />));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add folder…" })));
    fireEvent.change(screen.getByLabelText("Folder"), { target: { value: "J:/Shared/Esports" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add" })));
    const path = await screen.findByText("J:/Shared/Esports");
    expect(path.className).toContain("block");
    expect(path.nextElementSibling?.textContent).toBe(host.slow);
    expect(path.nextElementSibling?.className).toContain("block");
    expect(document.body.textContent).not.toContain(" · ");
  });

  it("keeps what is shown when a dialog closes: no skeleton, a fresh read after Cancel, none after a save", async () => {
    const { link, calls } = fakeHost();
    await act(async () => void render(<TeamsFilesRow link={link} title="Folders" editable />));
    const reads = () => calls.filter((c) => c.method === "work.office.filesLibraries").length;
    const before = reads();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Purdue Esports: where its files open" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Cancel" })));
    // The rows stay while the host is asked again.
    expect(screen.getByText("Purdue Esports")).toBeTruthy();
    await waitFor(() => expect(reads()).toBe(before + 1));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Purdue Esports: where its files open" })));
    fireEvent.change(screen.getByLabelText("Web link"), { target: { value: "https://p.sharepoint.com/x" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(reads()).toBe(before + 1);
  });

  it("says a dialog's failed save in the dialog alone, and forgets it when the dialog closes", async () => {
    const { link, host } = fakeHost();
    await act(async () => void render(<TeamsFilesRow link={link} title="Folders" editable />));
    host.refuse = "That folder is not on this Mac";
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add folder…" })));
    fireEvent.change(screen.getByLabelText("Folder"), { target: { value: "/nowhere" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add" })));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("That folder is not on this Mac")).toBeTruthy();
    expect(screen.getAllByText("That folder is not on this Mac")).toHaveLength(1);
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" })));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText("That folder is not on this Mac")).toBeNull();
    // Open again: the old error is gone.
    host.refuse = null;
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add folder…" })));
    expect(screen.queryByText("That folder is not on this Mac")).toBeNull();
  });

  it("turns a found folder off and on again", async () => {
    const { link, calls } = fakeHost();
    await act(async () => void render(<TeamsFilesRow link={link} title="Folders" editable />));
    await act(async () => fireEvent.click(screen.getByRole("switch", { name: "Purdue Esports" })));
    expect(calls.at(-1)).toEqual({ method: "work.office.filesSetRoots", params: { roots: [{ folder: FOUND.path, off: true }] } });
    await act(async () => fireEvent.click(screen.getByRole("switch")));
    expect(calls.filter((c) => c.method === "work.office.filesSetRoots").at(-1)).toEqual({ method: "work.office.filesSetRoots", params: { roots: [{ folder: FOUND.path }] } });
  });

  it("gives a folder its web link through a dialog", async () => {
    const { link, calls } = fakeHost();
    await act(async () => void render(<TeamsFilesRow link={link} title="Folders" editable />));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Purdue Esports: where its files open" })));
    fireEvent.change(screen.getByLabelText("Web link"), { target: { value: "https://p.sharepoint.com/sites/e/Shared Documents" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(calls.filter((c) => c.method === "work.office.filesSetRoots").at(-1)!.params).toEqual({ roots: [{ folder: FOUND.path, web: "https://p.sharepoint.com/sites/e/Shared Documents" }] });
  });

  it("heads its host's folders as a section, Add folder… at the heading's end, and says a raw failure in his words", async () => {
    const { link, host } = fakeHost();
    await act(async () => void render(<TeamsFilesRow link={link} title="Folders on MacBook Pro" host="MacBook Pro" editable />));
    const section = screen.getByRole("region", { name: "Folders on MacBook Pro" });
    // Its box ends on the column's edge as the Stop listing presses' do, so their words end on one edge (Opus round 3 P3).
    expect(within(section).getByRole("button", { name: "Add folder…" }).className).not.toMatch(/-me-|-mr-/);
    host.refuse = "work.office.filesSetRoots: EIO at /Users/landon/.tc";
    await act(async () => fireEvent.click(screen.getByRole("switch", { name: "Purdue Esports" })));
    expect(screen.getByText("MacBook Pro did not save the folders.")).toBeTruthy();
    expect(document.body.textContent).not.toContain("filesSetRoots");
  });

  it("stops listing a folder he added at one press, and puts a find field over a list past eight", async () => {
    const { link, calls } = fakeHost();
    await act(async () => void render(<TeamsFilesRow link={link} title="Folders" editable />));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add folder…" })));
    fireEvent.change(screen.getByLabelText("Folder"), { target: { value: "/c/S/Scrims" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add" })));
    // One switch on every row; a folder he added leaves the list from its menu.
    expect(screen.getByRole("switch", { name: "Scrims" })).toBeTruthy();
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: "Scrims actions" })));
    await act(async () => fireEvent.click(await screen.findByRole("menuitem", { name: "Stop listing" })));
    expect(calls.filter((c) => c.method === "work.office.filesSetRoots").at(-1)!.params).toEqual({ roots: [] });
    await waitFor(() => expect(screen.queryByText("/c/S/Scrims")).toBeNull());
    for (let i = 0; i < 8; i++) {
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add folder…" })));
      fireEvent.change(screen.getByLabelText("Folder"), { target: { value: `/c/S/Team ${i}` } });
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add" })));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
    fireEvent.change(screen.getByRole("searchbox", { name: "Find a folder" }), { target: { value: "team 3" } });
    expect([...document.querySelectorAll("[data-folder]")].map((r) => r.getAttribute("data-folder"))).toEqual(["/c/S/Team 3"]);
  });

  it("is read only from another computer's window whose key does not manage it", async () => {
    keyMay.methods = new Set();
    const { link } = fakeHost();
    await act(async () => void render(<TeamsFilesRow link={link} title="Folders on The box" editable={false} />));
    expect(screen.queryByRole("button", { name: "Add folder…" })).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("is his to change from another computer's window when his key manages it: Add folder… types or browses its folders (F-default-allow.md row 11)", async () => {
    const { link, calls } = fakeHost();
    await act(async () => void render(<TeamsFilesRow link={link} title="Folders on PURDUE-LT" platform="win32" editable={false} elsewhere="Changed from PURDUE-LT." />));
    await screen.findByText("Purdue Esports");
    expect(screen.queryByText("Changed from PURDUE-LT.")).toBeNull();
    expect(screen.getByRole("switch", { name: /Purdue Esports/ })).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add folder…" })));
    const dialog = await screen.findByRole("dialog");
    // the field speaks that computer's spelling, and Browse… is there
    expect(within(dialog).getByPlaceholderText(folderHint("win32"))).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Browse…" })).toBeTruthy();
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "/c/S/Team 9" } });
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Add" })));
    await waitFor(() => expect(calls.some((c) => c.method === "work.office.filesSetRoots")).toBe(true));
  });

  it("keeps one row per folder and drops one that says nothing more", () => {
    expect(withRoot([{ folder: "/a", off: true }], "/a", { off: false })).toEqual([{ folder: "/a" }]);
    expect(withRoot([{ folder: "/a", web: "https://x" }], "/a", null)).toEqual([]);
    expect(libraryTitle({ kind: "library", team: "RecWell", library: "Site Policies" })).toBe("RecWell Site Policies");
  });
});

describe("Threads may copy files out", () => {
  it("is on in a folder's dialog, and turned off there it says so on the row, sent to that folder's computer alone", async () => {
    const { link, calls } = fakeHost();
    await act(async () => void render(<TeamsFilesRow link={link} title="Folders" editable />));
    await screen.findByText("Purdue Esports");
    expect(screen.queryByText("Threads may not copy files out")).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Purdue Esports: where its files open" })));
    const toggle = await screen.findByRole("switch", { name: "Threads may copy files out" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    await act(async () => fireEvent.click(toggle));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(calls).toContainEqual({ method: "work.office.filesCopyOut", params: { folder: FOUND.path, on: false } });
    expect(calls.some((c) => c.method === "work.office.filesSetRoots")).toBe(false);
    expect(await screen.findByText("Threads may not copy files out")).toBeTruthy();
    // The row a reveal lands on: Files' place menu asks for it by the library's id.
    expect(document.querySelector(`[data-setting-row="files.folder:${FOUND.id}"]`)).not.toBeNull();
  });

  it("shows on in Add a folder, and a folder added with it off is listed with it off", async () => {
    const { link, calls } = fakeHost();
    await act(async () => void render(<TeamsFilesRow link={link} title="Folders" editable />));
    await act(async () => fireEvent.click(await screen.findByRole("button", { name: "Add folder…" })));
    const toggle = await screen.findByRole("switch", { name: "Threads may copy files out" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    await act(async () => fireEvent.change(screen.getByRole("textbox"), { target: { value: "/R/Division Docs" } }));
    await act(async () => fireEvent.click(toggle));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add" })));
    expect(calls).toContainEqual({ method: "work.office.filesCopyOut", params: { folder: "/R/Division Docs", on: false } });
    const row = (await screen.findByText("Division Docs")).closest<HTMLElement>("[data-slot=page-row]")!;
    expect(within(row).getByText("Threads may not copy files out")).toBeTruthy();
  });
});

describe("a host's row with nothing synced", () => {
  it("says OneDrive is not signed in there when its folders say so, else none synced", async () => {
    const { noneLine } = await import("./TeamsFilesRow");
    expect(noneLine([{ kind: "folders", state: "no-onedrive", account: null }])).toBe("OneDrive is not signed in here");
    expect(noneLine([{ kind: "folders", state: "no-libraries", account: "a@b" }])).toBe("None synced");
    expect(noneLine(undefined)).toBe("None synced");
  });
});

describe("Add a folder", () => {
  it("hints a mapped drive on Windows and a home folder elsewhere", () => {
    expect(folderHint("win32")).toBe("J:\\Shared");
    expect(folderHint("darwin")).toBe("~/Documents/…");
  });

  it("fills the field from the system's folder picker, and adds that folder", async () => {
    const { link, calls } = fakeHost();
    await act(async () => void render(<TeamsFilesRow link={link} title="Folders" editable />));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add folder…" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Browse…" })));
    expect((screen.getByLabelText("Folder") as HTMLInputElement).value).toBe("J:\\Shared\\Esports");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add" })));
    expect(calls.some((c) => c.method === "work.office.filesSetRoots" && JSON.stringify(c.params).includes("Esports"))).toBe(true);
  });
});

describe("the Files page's one line", () => {
  it("says what a switch means, and where Office files open only where every list agrees", async () => {
    const { filesPageLine } = await import("./TeamsFilesRow");
    expect(filesPageLine([])).toBeNull();
    expect(filesPageLine([{ any: false, common: null }])).toBeNull();
    expect(filesPageLine([{ any: true, common: "live" }, { any: true, common: "live" }])).toEqual({ line: "On means listed in Files. Office files open in Office for the web.", opens: "live" });
    expect(filesPageLine([{ any: true, common: "live" }, { any: true, common: "here" }])).toEqual({ line: "On means listed in Files.", opens: null });
  });

  it("leaves the line out of a section where the page says it", async () => {
    const { link, host } = fakeHost();
    host.opensIn = "live";
    await act(async () => void render(<TeamsFilesRow link={link} title="Folders" editable pageSays="live" />));
    await waitFor(() => expect(screen.getByText("Purdue Esports")).toBeTruthy());
    expect(screen.queryByText(/Office files open in Office for the web/)).toBeNull();
  });
});
