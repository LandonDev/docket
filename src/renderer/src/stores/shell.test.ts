import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveProjectRailOpen } from "../lib/appearance";
import { saveSettingsSection } from "../lib/settings";
import { saveComputersView } from "../lib/computersPlace";
import {
  closeOverlays,
  closeViews,
  foldRail,
  initialShellState,
  leaveCover,
  leaveTopOverlay,
  anyViewOpen,
  openComputers,
  openMasters,
  openServers,
  openPrototypes,
  openFilesSearch,
  openInbox,
  openNotes,
  openSearchView,
  openSettings,
  openSymbolPicker,
  openWorkPlace,
  patch,
  shell,
  shellStore,
  toggleProjectRail,
  unfoldRail,
} from "./shell";

vi.mock("../lib/appearance", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/appearance")>()),
  saveProjectRailOpen: vi.fn(),
}));
vi.mock("../lib/settings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/settings")>()),
  saveSettingsSection: vi.fn(),
}));
vi.mock("../lib/computersPlace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/computersPlace")>()),
  saveComputersView: vi.fn(),
}));

const base = () =>
  initialShellState({
    projectRailOpen: true,
    settingsSection: "general",
  });

describe("shell reducers", () => {
  it("a change already in place returns the same state", () => {
    const state = base();
    expect(patch(state, { projectRailOpen: true })).toBe(state);
    expect(closeViews(state)).toBe(state);
    expect(closeOverlays(state)).toBe(state);
    expect(leaveTopOverlay(state)).toBe(state);
    expect(openInbox({ ...state, inboxViewOpen: true })).toEqual({ ...state, inboxViewOpen: true });
  });

  it("the views are exclusive: opening one closes the others and the pickers", () => {
    const state = { ...base(), searchViewOpen: true, filePickerOpen: true, settingsOpen: true };
    const inbox = openInbox(state);
    expect(inbox).toMatchObject({
      inboxViewOpen: true,
      searchViewOpen: false,
      filePickerOpen: false,
      settingsOpen: false,
    });
    const notes = openNotes(inbox);
    expect(notes).toMatchObject({ notesViewOpen: true, inboxViewOpen: false });
    const settings = openSettings(notes, "editor");
    expect(settings).toMatchObject({
      settingsOpen: true,
      settingsSection: "editor",
      notesViewOpen: false,
    });
    expect(openSettings(settings)).toBe(settings);
    expect(openSettings(settings).settingsSection).toBe("editor");
  });

  it("find in project opens the search view seeded with the file filter; search alone keeps no seed", () => {
    const files = openFilesSearch({ ...base(), inboxViewOpen: true });
    expect(files).toMatchObject({
      searchViewOpen: true,
      searchViewFocusToken: 1,
      searchSeed: "type:file ",
      inboxViewOpen: false,
    });
    expect(openFilesSearch(files).searchViewFocusToken).toBe(2);
    const search = openSearchView(files);
    expect(search.searchViewFocusToken).toBe(2);
    expect(search.searchViewOpen).toBe(true);
    expect(search.searchSeed).toBeNull();
  });

  it("a page above the Work workspaces is one of the views: it closes them and they close it", () => {
    const state = { ...base(), inboxViewOpen: true, outboxViewOpen: true, filePickerOpen: true, settingsOpen: true };
    const today = openWorkPlace(state, "today");
    expect(today).toMatchObject({ workPlace: "today", inboxViewOpen: false, outboxViewOpen: false, filePickerOpen: false, settingsOpen: false });
    expect(anyViewOpen(today)).toBe(true);
    // Open already: the same state, so a second press of the row wakes no subscriber.
    expect(openWorkPlace(today, "today")).toBe(today);
    // Another place takes its seat.
    expect(openWorkPlace(today, "review").workPlace).toBe("review");
    for (const open of [openInbox, openNotes, openSearchView, openComputers, openSettings, closeViews, closeOverlays]) expect(open(today).workPlace, open.name).toBeNull();
    // null closes it and nothing else.
    expect(openWorkPlace({ ...today, filePickerOpen: true }, null)).toMatchObject({ workPlace: null, filePickerOpen: true });
    expect(openWorkPlace(base(), null)).toEqual(base());
    // With no place before it, Back closes the page.
    expect(leaveTopOverlay(today).workPlace).toBeNull();
    // A top page is a place: Back's first step keeps it, and closes a page that is no place.
    expect(leaveCover(today)).toBe(today);
    expect(leaveCover(openSettings(base())).settingsOpen).toBe(false);
    expect(leaveCover(openInbox(base())).inboxViewOpen).toBe(false);
    const none = base();
    expect(leaveCover(none)).toBe(none);
  });

  it("the symbol picker replaces the file picker", () => {
    const next = openSymbolPicker({ ...base(), filePickerOpen: true });
    expect(next).toMatchObject({ filePickerOpen: false, symbolPickerOpen: true });
  });

  it("toggling the sidebar flips the project rail", () => {
    expect(toggleProjectRail(base())).toMatchObject({ projectRailOpen: false });
  });

  it("a fold closes an open rail as a fold, the room brings it back, and his press ends a fold", () => {
    const folded = foldRail(base());
    expect(folded).toMatchObject({ projectRailOpen: false, railFolded: true });
    expect(unfoldRail(folded)).toMatchObject({ projectRailOpen: true, railFolded: false });
    // A rail he closed is no fold: nothing to fold, nothing to bring back.
    const closed = { ...base(), projectRailOpen: false };
    expect(foldRail(closed)).toBe(closed);
    expect(unfoldRail(closed)).toBe(closed);
    // Pressed open while folded, it stays open and the fold is over.
    expect(toggleProjectRail(folded)).toMatchObject({ projectRailOpen: true, railFolded: false });
  });

  it("back closes the topmost overlay, settings before the views", () => {
    const all = {
      ...base(),
      settingsOpen: true,
      searchViewOpen: true,
      inboxViewOpen: true,
      notesViewOpen: true,
    };
    const one = leaveTopOverlay(all);
    expect(one.settingsOpen).toBe(false);
    expect(one.searchViewOpen).toBe(true);
    const two = leaveTopOverlay(one);
    expect(two.searchViewOpen).toBe(false);
    const three = leaveTopOverlay(two);
    expect(three.inboxViewOpen).toBe(false);
    const four = leaveTopOverlay(three);
    expect(four.notesViewOpen).toBe(false);
    expect(leaveTopOverlay(four)).toBe(four);
  });

});

describe("shell store", () => {
  beforeEach(() => {
    shellStore.setState(base(), true);
  });

  it("a no-op action wakes no subscriber", () => {
    let fired = 0;
    const stop = shellStore.subscribe(() => {
      fired += 1;
    });
    shell.closeViews();
    shell.closeSettings();
    shell.dismissUpdate();
    expect(fired).toBe(0);
    shell.openFilePicker();
    expect(fired).toBe(1);
    stop();
  });

  it("back reports whether it closed anything", () => {
    expect(shell.leaveTopOverlay()).toBe(false);
    shell.openSearchView();
    expect(shell.leaveTopOverlay()).toBe(true);
    expect(shellStore.getState().searchViewOpen).toBe(false);
    expect(shell.leaveTopOverlay()).toBe(false);
  });

  it("the panel choices persist, once per change, and nothing else does", () => {
    vi.mocked(saveProjectRailOpen).mockClear();
    vi.mocked(saveSettingsSection).mockClear();
    shell.openSearchView();
    shell.openSettings();
    shell.openNotes();
    expect(saveProjectRailOpen).not.toHaveBeenCalled();
    expect(saveSettingsSection).not.toHaveBeenCalled();
    shell.openFilesSearch();
    expect(saveProjectRailOpen).not.toHaveBeenCalled();
    shell.toggleProjectRail();
    expect(saveProjectRailOpen).toHaveBeenCalledTimes(1);
    expect(saveProjectRailOpen).toHaveBeenCalledWith(false);
    // A fold and its return write nothing: the saved choice is still his.
    shell.toggleProjectRail();
    vi.mocked(saveProjectRailOpen).mockClear();
    shell.foldRail();
    expect(shellStore.getState().projectRailOpen).toBe(false);
    shell.unfoldRail();
    expect(shellStore.getState().projectRailOpen).toBe(true);
    expect(saveProjectRailOpen).not.toHaveBeenCalled();
    shell.openSettings("editor");
    shell.selectSettingsSection("editor");
    expect(saveSettingsSection).toHaveBeenCalledTimes(1);
    expect(saveSettingsSection).toHaveBeenCalledWith("editor");
  });

  it("a selector subscription fires only for its slice", () => {
    const seen: boolean[] = [];
    const stop = shellStore.subscribe((s) => s.settingsOpen, (open) => seen.push(open));
    shell.openSearchView();
    shell.openSettings("editor");
    shell.selectSettingsSection("build");
    shell.closeSettings();
    expect(seen).toEqual([true, false]);
    expect(shellStore.getState().settingsSection).toBe("build");
    stop();
  });

  it("Computers is a view like the rest: opening it closes the others, another view closes it, and Back leaves it", () => {
    const state = { ...base(), inboxViewOpen: true, filePickerOpen: true, settingsOpen: true };
    const computers = openComputers(state);
    expect(computers).toMatchObject({ computersViewOpen: true, inboxViewOpen: false, filePickerOpen: false, settingsOpen: false });
    expect(openComputers(computers)).toBe(computers);
    expect(openInbox(computers).computersViewOpen).toBe(false);
    expect(openSearchView(computers).computersViewOpen).toBe(false);
    expect(openNotes(computers).computersViewOpen).toBe(false);
    expect(openSettings(computers).computersViewOpen).toBe(false);
    expect(closeViews(computers).computersViewOpen).toBe(false);
    expect(leaveTopOverlay(computers)).toEqual({ ...computers, computersViewOpen: false });
    shellStore.setState(base());
    shell.openComputers();
    expect(shellStore.getState().computersViewOpen).toBe(true);
    shell.closeComputers();
    expect(shellStore.getState().computersViewOpen).toBe(false);
  });

  it("Servers is a view like the rest: opening it closes the others, another view closes it, and Back leaves it", () => {
    const state = { ...base(), inboxViewOpen: true, filePickerOpen: true, settingsOpen: true };
    const servers = openServers(state);
    expect(servers).toMatchObject({ serversViewOpen: true, inboxViewOpen: false, filePickerOpen: false, settingsOpen: false });
    for (const open of [openInbox, openSearchView, openNotes, openComputers, openMasters, openSettings, closeViews]) expect(open(servers).serversViewOpen, open.name).toBe(false);
    expect(leaveTopOverlay(servers)).toEqual({ ...servers, serversViewOpen: false });
  });

  it("the Computers place opens on the view asked for, else the one he last used, and keeps his choice", () => {
    const state = { ...base(), computersView: "overview" as const };
    expect(openComputers(state).computersView).toBe("overview");
    expect(openComputers(state, "screens")).toMatchObject({ computersViewOpen: true, computersView: "screens" });
    expect(openComputers({ ...state, computersView: "screens" }).computersView).toBe("screens");
    shellStore.setState(state);
    shell.openComputers();
    shell.showComputersView("screens");
    expect(shellStore.getState()).toMatchObject({ computersViewOpen: true, computersView: "screens" });
    expect(saveComputersView).toHaveBeenLastCalledWith("screens");
    shell.closeComputers();
    shell.openComputers();
    expect(shellStore.getState().computersView).toBe("screens");
    shell.openComputers("overview");
    expect(saveComputersView).toHaveBeenLastCalledWith("overview");
  });

  it("opens a computer's page and the Windows VM's in the Computers place, by any old way to Settings, and Back leaves it for Overview", () => {
    const state = { ...base(), settingsOpen: true, computersView: "screens" as const };
    expect(openSettings(state, "computer:env_box")).toMatchObject({ settingsOpen: false, computersViewOpen: true, computersView: "overview", computerPage: "computer:env_box" });
    expect(openSettings(state, "winvm")).toMatchObject({ settingsOpen: false, computersViewOpen: true, computerPage: "winvm" });
    // Settings' own pages stay Settings', and its page is never a computer's.
    expect(openSettings(state, "updates")).toMatchObject({ settingsOpen: true, settingsSection: "updates", computersViewOpen: false });
    expect(openSettings(state, "computer:env_box").settingsSection).toBe("general");
    // The place opened by its row, its key or a view's choice shows the view, not a page left open.
    expect(openComputers(openSettings(state, "winvm")).computerPage).toBeNull();
    shellStore.setState(state);
    shell.openSettings("computer:env_mini");
    expect(shellStore.getState()).toMatchObject({ computersViewOpen: true, computerPage: "computer:env_mini" });
    shell.closeComputerPage();
    expect(shellStore.getState()).toMatchObject({ computersViewOpen: true, computersView: "overview", computerPage: null });
    shell.openComputerPage("winvm");
    shell.showComputersView("screens");
    expect(shellStore.getState()).toMatchObject({ computersView: "screens", computerPage: null });
  });

  it("Masters is a view like the rest, and its key closes the page it opened", () => {
    const state = { ...base(), inboxViewOpen: true, filePickerOpen: true, settingsOpen: true };
    const masters = openMasters(state);
    expect(masters).toMatchObject({ mastersViewOpen: true, inboxViewOpen: false, filePickerOpen: false, settingsOpen: false });
    expect(openMasters(masters)).toBe(masters);
    for (const open of [openInbox, openSearchView, openNotes, openComputers, openSettings, closeViews]) expect(open(masters).mastersViewOpen, open.name).toBe(false);
    expect(openMasters(openComputers(state)).computersViewOpen).toBe(false);
    expect(leaveTopOverlay(masters)).toEqual({ ...masters, mastersViewOpen: false });
    expect(anyViewOpen(masters)).toBe(true);
    shellStore.setState(base());
    shell.toggleMasters();
    expect(shellStore.getState().mastersViewOpen).toBe(true);
    shell.toggleMasters();
    expect(shellStore.getState().mastersViewOpen).toBe(false);
  });

  it("Prototypes is a view like the rest: it closes the other pages and they close it", () => {
    const place = { projectId: "p1", environmentId: "box" };
    const state = { ...base(), mastersViewOpen: true, filePickerOpen: true, settingsOpen: true };
    const page = openPrototypes(state, place);
    expect(page).toMatchObject({ prototypesView: place, mastersViewOpen: false, filePickerOpen: false, settingsOpen: false });
    expect(openPrototypes(page, place)).toBe(page);
    for (const open of [openInbox, openSearchView, openNotes, openComputers, openMasters, openSettings, closeViews]) expect(open(page).prototypesView, open.name).toBeNull();
    expect(openWorkPlace(page, "today").prototypesView).toBeNull();
    expect(leaveTopOverlay(page)).toEqual({ ...page, prototypesView: null });
    expect(anyViewOpen(page)).toBe(true);
    expect(anyViewOpen(leaveTopOverlay(page))).toBe(false);
    shellStore.setState(base());
    shell.openPrototypes(place);
    expect(shellStore.getState().prototypesView).toEqual(place);
    shell.closePrototypes();
    expect(shellStore.getState().prototypesView).toBeNull();
  });
});
