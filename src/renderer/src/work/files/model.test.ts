import { describe, expect, it } from "vitest";
import { sideWidth } from "./SideFile";
import type { FileSearchFilter, FilesPlaces, FileTab } from "@shared/contract-work-files";
import type { MenuRow } from "../../chrome/menuRows";
import type { TeamsEntry, TeamsLibrariesAnswer, TeamsLibrary } from "@shared/contract-work-office";
import type { FileEntry, FilePlace } from "@shared/work/files";
import { kindOfEntry } from "@shared/work/files";
import { draggableRow, formOnly } from "./rowParts";
import {
  carryRefusal,
  appOpens,
  appVerb,
  clampDock,
  DOCK,
  dockMost,
  dockShape,
  sidebarFolds,
  entryFromOld,
  NO_HISTORY,
  openWay,
  placeDown,
  placeNote,
  placeOfRef,
  placesFromOld,
  readCopy,
  selectedAfter,
  sidebarOf,
  teamEntries,
  teamOfPage,
  teamPage,
  teamsNote,
  trailFromOld,
  trailOf,
  fileTrail,
  unknownMethod,
  wentBack,
  wentForward,
  wentTo,
  type HostRead,
  type PlaceCopy,
  dateGroup,
  factOf,
  gridStep,
  groupEntries,
  groupHeads,
  tilesAcross,
  actsFor,
  exportRowsHere,
  copiedOnOpen,
  placeDownloads,
  farWhy,
  tabShrink,
  doneWords,
  NOTHING_PICKED,
  pick,
  pickAll,
  pickedAmong,
  refusedWords,
  stemEnd,
  typedEnding,
  whereKeep,
  whereWords,
  HOME_PAGE,
  isHomePage,
  isSearchPage,
  savedIdOf,
  savedSearchPage,
  searchPage,
  deskPlace,
  deskRows,
  desksJoin,
  mergeFound
} from "./model";
import { goToRows } from "./GoTo";
import { filterChoices, kindsWords, moreCount, moreRows, pickMore, whenOf, whenWords } from "./Home";

/** The Files place's own rules in the window (model.ts). Dummy names only. */

const place = (over: Partial<FilePlace> & Pick<FilePlace, "id" | "kind" | "name">): FilePlace => ({ host: "", env: "env_box", shared: over.kind === "teams" || over.kind === "onedrive", can: [], state: { state: "ok" }, root: { at: "place", id: over.id }, ...over });
const lib = (id: string, name: string, group: string, key: string, path: string, over: Partial<FilePlace> = {}): FilePlace => place({ id, kind: "teams", name, group, key, root: { at: "file", host: over.env ?? "env_box", path }, ...over });
const answer = (host: string, places: FilePlace[], sources: FilesPlaces["sources"] = []): FilesPlaces => ({ host, places, rev: 0, sources });
const read = (link: string, name: string, places: FilePlace[], over: Partial<HostRead> = {}): HostRead => ({ link, name, desktop: link !== "box", wire: "files", answer: answer(`env_${link}`, places), ...over });

const BOX = read("box", "The box", [
  place({ id: "recent", kind: "recent", name: "Recent" }),
  place({ id: "starred", kind: "starred", name: "Starred" }),
  place({ id: "folder", kind: "folder", name: "Dummy Esports", root: { at: "file", host: "env_box", path: "/w" } }),
  lib("b1/Events", "Events", "Esports Staff", "esportsstaffevents", "C:\\Users\\tcuser\\Dummy U\\Esports Staff - Documents\\Events", { vm: true, host: "Windows VM" }),
  lib("b1/General", "General", "Esports Staff", "esportsstaffgeneral", "C:\\Users\\tcuser\\Dummy U\\Esports Staff - Documents\\General", { vm: true, host: "Windows VM" }),
  lib("b2", "Team RecWell", "RecWell", "recwellteamrecwell", "C:\\Users\\tcuser\\Dummy U\\RecWell - Team RecWell", { vm: true, host: "Windows VM" }),
]);
const MAC = read("local", "MacBook", [
  lib("m1", "General", "Esports Staff", "esportsstaffgeneral", "/Users/l/Cloud/Esports Staff - Documents/General", { env: "env_mac" }),
  lib("m2", "RecWell-TeamRecWell", "RecWell-TeamRecWell", "recwellteamrecwell", "/Users/l/Cloud/OneDrive-dummy-RecWell-TeamRecWell", { env: "env_mac" }),
  place({ id: "m3", kind: "onedrive", name: "My OneDrive", key: "mine", env: "env_mac", root: { at: "file", host: "env_mac", path: "/Users/l/Cloud/OneDrive-dummy" } }),
]);

describe("the sidebar", () => {
  const sidebar = sidebarOf([BOX, MAC], "box");

  it("takes his marks and the folder from the workspace's own host", () => {
    expect(sidebar.marks.map((m) => m.place.name)).toEqual(["Recent", "Starred"]);
    expect(sidebar.folder?.place.name).toBe("Dummy Esports");
    expect(sidebarOf([MAC], "box").folder).toBeNull();
  });

  it("draws a place two computers hold once, its copy on the workspace's host first while it answers", () => {
    const general = sidebar.rows.find((r) => r.key === "esportsstaffgeneral")!;
    expect(general.copies.map((c) => [c.link, c.host])).toEqual([["box", "Windows VM"], ["local", "MacBook"]]);
    expect(readCopy(general).link).toBe("box");
    // The VM asleep still lists what it kept: it stays first.
    const asleep = sidebarOf([{ ...BOX, answer: answer("env_box", BOX.answer!.places.map((p) => (p.vm ? { ...p, state: { state: "asleep" as const, at: 5 } } : p))) }, MAC], "box");
    expect(readCopy(asleep.rows.find((r) => r.key === "esportsstaffgeneral")!).link).toBe("box");
    // Signed out, the desktop's copy answers for the place.
    const out = sidebarOf([{ ...BOX, answer: answer("env_box", BOX.answer!.places.map((p) => (p.vm ? { ...p, state: { state: "signed-out" as const } } : p))) }, MAC], "box");
    const row = out.rows.find((r) => r.key === "esportsstaffgeneral")!;
    expect(row.copies.map((c) => c.link)).toEqual(["local", "box"]);
    expect(readCopy(row).link).toBe("local");
  });

  it("names a merged place by the copy that names its team apart", () => {
    const recwell = sidebar.rows.find((r) => r.key === "recwellteamrecwell")!;
    expect([recwell.name, recwell.group]).toEqual(["Team RecWell", "RecWell"]);
  });

  it("makes a team with several channels one row, a library known by one name its own row, and his own files last", () => {
    expect(sidebar.places.map((p) => (p.is === "team" ? `team ${p.name}: ${p.rows.map((r) => r.name).join(", ")}` : `place ${p.row.name}`))).toEqual([
      "team Esports Staff: Events, General",
      "team RecWell: Team RecWell",
      "place My OneDrive",
    ]);
    const one = sidebarOf([read("box", "The box", [lib("x", "Scans", "Scans", "folder:x", "/scans")])], "box");
    expect(one.places).toMatchObject([{ is: "place", row: { name: "Scans" } }]);
  });

  it("greys a place none of whose copies answers", () => {
    const down = sidebarOf([read("box", "The box", [lib("x", "General", "T", "tgeneral", "/x", { state: { state: "unreachable" } })])], "box");
    expect(placeDown(down.rows[0]!)).toBe(true);
    expect(placeDown(sidebar.rows[0]!)).toBe(false);
  });
});

describe("a team's page and the trail", () => {
  const sidebar = sidebarOf([BOX, MAC], "box");
  it("lists a team's channels as folders, read from no host", () => {
    const team = sidebar.places.find((p) => p.is === "team" && p.name === "Esports Staff");
    const entries = teamEntries(team!.is === "team" ? team!.rows : []);
    expect(entries.map((e) => [e.name, e.kind, e.ref])).toEqual([["Events", "folder", null], ["General", "folder", null]]);
    expect(entries[1]!.folder).toEqual({ at: "file", host: "env_box", path: "C:\\Users\\tcuser\\Dummy U\\Esports Staff - Documents\\General" });
    expect(teamOfPage(teamPage("Esports Staff").at)).toBe("Esports Staff");
    expect(teamOfPage({ at: "place", id: "folder" })).toBeNull();
  });

  it("finds the place a folder lies in by the longest top that holds it, case-blind in the VM", () => {
    const deep = placeOfRef(sidebar, { at: "file", host: "env_box", path: "c:\\users\\tcuser\\dummy u\\esports staff - documents\\general\\Budgets" });
    expect(deep?.row?.key).toBe("esportsstaffgeneral");
    expect(deep?.copy.link).toBe("box");
    expect(placeOfRef(sidebar, { at: "file", host: "env_mac", path: "/Users/l/Cloud/Esports Staff - Documents/General/Budgets" })?.copy.link).toBe("local");
    expect(placeOfRef(sidebar, { at: "file", host: "env_box", path: "/w/Events" })?.copy.place.kind).toBe("folder");
    expect(placeOfRef(sidebar, { at: "place", id: "starred" })?.copy.place.kind).toBe("starred");
    expect(placeOfRef(sidebar, { at: "file", host: "env_box", path: "/elsewhere" })).toBeNull();
    // A folder whose name only starts like a place's top is not in it.
    expect(placeOfRef(sidebar, { at: "file", host: "env_box", path: "/www" })).toBeNull();
  });

  it("leads a channel's trail with its team, and leaves a place known by one name as it is", () => {
    const general = sidebar.rows.find((r) => r.key === "esportsstaffgeneral")!;
    const trail = [{ name: "General", at: general.copies[0]!.place.root }];
    expect(trailOf(general, trail).map((c) => c.name)).toEqual(["Esports Staff", "General"]);
    expect(trailOf(null, trail).map((c) => c.name)).toEqual(["General"]);
    expect(trailOf({ ...general, group: "General" }, trail).map((c) => c.name)).toEqual(["General"]);
  });

  it("names an open file's folders down from its place, each a press to that folder; the file itself is not one", () => {
    const at = (path: string) => ({ at: "file" as const, host: "env_box", path });
    // The workspace's folder: its top named by the place's id, as the host's trail names it.
    const own = fileTrail(placeOfRef(sidebar, at("/w/Events")), at("/w/Events/Spring/Run of show.docx"));
    expect(own).toEqual([
      { name: expect.any(String), at: { at: "place", id: "folder" } },
      { name: "Events", at: at("/w/Events") },
      { name: "Spring", at: at("/w/Events/Spring") },
    ]);
    // A channel in the VM: its team first, the guest's own separator, the top as the place's root.
    const vmFile = "C:\\Users\\tcuser\\Dummy U\\Esports Staff - Documents\\General\\Budgets\\Q3.xlsx";
    const vm = fileTrail(placeOfRef(sidebar, at(vmFile)), at(vmFile));
    expect(vm.map((c) => c.name)).toEqual(["Esports Staff", "General", "Budgets"]);
    expect(vm[2]!.at).toEqual(at("C:\\Users\\tcuser\\Dummy U\\Esports Staff - Documents\\General\\Budgets"));
    // At a place's top the place alone; nowhere known, or no file on a computer, no trail at all.
    expect(fileTrail(placeOfRef(sidebar, at("/w")), at("/w/Notes.md")).map((c) => c.at)).toEqual([{ at: "place", id: "folder" }]);
    expect(fileTrail(null, at("/elsewhere/a.md"))).toEqual([]);
    expect(fileTrail(placeOfRef(sidebar, at("/w")), { at: "place", id: "recent" })).toEqual([]);
  });
});

describe("where a file opens", () => {
  const ws = { link: "box", tabs: true, copy: true };
  const folder = { link: "box", wire: "files" as const, place: place({ id: "folder", kind: "folder", name: "W" }) };
  const here = { link: "box", wire: "files" as const, place: lib("b", "General", "T", "k", "/c/General") };
  const vm = { link: "box", wire: "files" as const, place: lib("v", "General", "T", "k", "C:\\x", { vm: true }) };
  const far = { link: "local", wire: "files" as const, place: lib("m", "General", "T", "k", "/m/General", { env: "env_mac" }) };
  const f = (name: string) => ({ name, kind: "other" as const });

  it("opens every file of the workspace's host in a tab, and in its app only what a library's own app shows", () => {
    expect(openWay(f("Budget.xlsx"), folder, ws)).toBe("tab");
    expect(openWay(f("Plan.docx"), here, ws)).toBe("tab");
    expect(openWay(f("notes.txt"), folder, ws)).toBe("tab");
    // What has no viewer of its own still opens: the file kind shows its facts.
    expect(openWay(f("bundle.zip"), folder, ws)).toBe("tab");
    expect(openWay(f("macro.xlsb"), folder, ws)).toBe("tab");
    // An old Office form the sheet kind does not read has its app behind it in a library on the workspace's own host.
    expect(openWay(f("macro.xlsb"), here, ws)).toBe("tab");
    expect(openWay(f("macro.xlsb"), far, ws)).toBe("app");
    // An .xls is the sheet kind's, as an .xlsx is: it opens in a tab wherever an .xlsx would.
    for (const place of [folder, here, far]) expect(openWay(f("old.xls"), place, ws)).toBe(openWay(f("Budget.xlsx"), place, ws));
    // Text in a library is the file it is; a library's sound waits for its player, in its app.
    expect(openWay(f("notes.txt"), here, ws)).toBe("tab");
    expect(openWay(f("call.m4a"), here, ws)).toBe("app");
  });

  it("opens a Microsoft form's row in its tab wherever it is listed, never in an app: it is no file of that computer", () => {
    const form = { name: "Untitled form", kind: "form" as const, ref: { at: "msform" as const, host: "box", workspaceId: "w", formId: "F", tenant: "purdue0" } };
    for (const place of [here, vm, far]) for (const copy of [true, false]) expect(openWay(form, place, { ...ws, copy })).toBe("tab");
  });

  it("brings a file of another computer, or of the VM, as a copy only where he allowed one", () => {
    expect(openWay(f("Deck.pdf"), far, ws)).toBe("tab");
    expect(openWay(f("Deck.pdf"), vm, ws)).toBe("tab");
    expect(openWay(f("Deck.pdf"), far, { ...ws, copy: false })).toBe("app");
    expect(openWay(f("Deck.pdf"), vm, { ...ws, copy: false })).toBe("app");
  });

  it("opens in its own app, never in a thread he did not ask for, for a workspace whose host keeps no tabs", () => {
    for (const place of [here, far, vm]) for (const name of ["Plan.docx", "Deck.pdf", "bundle.zip"]) expect(openWay(f(name), place, { ...ws, tabs: false })).toBe("app");
  });

  it("names a file's own app", () => {
    expect([{ name: "a.xlsx", kind: "sheet" as const }, { name: "a.csv", kind: "sheet" as const }, { name: "a.docx", kind: "document" as const }, { name: "a.pptx", kind: "deck" as const }, { name: "a.zip", kind: "archive" as const }].map(appVerb)).toEqual([
      "Open in Excel",
      "Open in its app",
      "Open in Word",
      "Open in PowerPoint",
      "Open in its app",
    ]);
  });
});

describe("a host a release behind", () => {
  const library: TeamsLibrary = { id: "old~1", host: "env_old", path: "/c/Team - Documents", team: "Team", library: null, tenant: "Dummy U", kind: "channels", channels: ["General"], web: null, found: true };
  const old: TeamsLibrariesAnswer = { host: "env_old", libraries: [library, { ...library, id: "old~vm", path: "C:\\t\\Team - Documents", vm: true }], roots: [], off: [], places: [{ kind: "vm", state: "signed-out", account: null }] };

  it("tells an unknown method from a machine that is away", () => {
    expect(unknownMethod(new Error("unknown method: work.files.places"))).toBe(true);
    expect(unknownMethod(new Error("not built: work.files.places (milestone 54)"))).toBe(true);
    expect(unknownMethod(new Error("request timed out"))).toBe(false);
    expect(unknownMethod(new Error("not connected"))).toBe(false);
    expect(unknownMethod(new Error("Work is off on this host"))).toBe(false);
  });

  it("reads its libraries as the places the new wire would say, with no tabs and no marks", () => {
    const { places, libraries } = placesFromOld(old);
    expect(places.places.map((p) => [p.kind, p.name, p.group, p.key, p.state.state])).toEqual([["teams", "General", "Team", "teamgeneral", "ok"], ["teams", "General", "Team", "teamgeneral", "signed-out"]]);
    expect(places.rev).toBe(0);
    expect(places.sources).toEqual(old.places);
    expect(libraries).toHaveLength(2);
  });

  it("keys an old entry as the new wire keys it, and builds the trail the old wire never said", () => {
    const general = placesFromOld(old).places.places[0]!;
    const entry = entryFromOld({ name: "Plan.docx", path: "/c/Team - Documents/General/Budgets/Plan.docx", library: "old~1", kind: "document", size: 9, modified: 5, local: false, by: "Sam" }, general, "env_old");
    expect(entry).toMatchObject({ key: "lib:teamgeneral:Budgets/Plan.docx", kind: "document", local: false, state: { is: "cloud" }, by: "Sam", shared: true, ref: { at: "file", host: "env_old" }, folder: null });
    expect(entryFromOld({ name: "Budgets", path: "/c/Team - Documents/General/Budgets", library: "old~1", kind: "folder", size: 0, modified: 5, local: true, by: null }, general, "env_old")).toMatchObject({ kind: "folder", ref: null, folder: { at: "file", path: "/c/Team - Documents/General/Budgets" } });
    expect(trailFromOld(general, { at: "file", host: "env_old", path: "/c/Team - Documents/General/Budgets/2026" }).map((c) => [c.name, (c.at as { path?: string }).path])).toEqual([
      ["General", "/c/Team - Documents/General"],
      ["Budgets", "/c/Team - Documents/General/Budgets"],
      ["2026", "/c/Team - Documents/General/Budgets/2026"],
    ]);
  });
});

describe("what stands between him and Teams files", () => {
  const none = (over: Partial<Parameters<typeof teamsNote>[0]> = {}) => teamsNote({ workspaceLink: "box", reads: [], windowsVm: false, notAllowed: [], rows: [], ...over });
  const box = (sources: FilesPlaces["sources"], over: Partial<HostRead> = {}): HostRead => ({ link: "box", name: "The box", desktop: false, wire: "files", answer: answer("env_box", [], sources), ...over });
  const mac = (sources: FilesPlaces["sources"], over: Partial<HostRead> = {}): HostRead => ({ link: "local", name: "MacBook", desktop: true, wire: "files", answer: answer("env_mac", [], sources), ...over });

  it("says it may use no computer yet, with Allow, naming what it could use", () => {
    expect(none({ reads: [box([{ kind: "vm", state: "ok", account: "a" }])], notAllowed: ["MacBook"] })).toEqual({
      title: "This workspace can't use your computers yet",
      line: "Allow MacBook and the Windows VM to list your Teams files.",
      fix: { kind: "allow", vm: true },
    });
  });

  it("says a machine did not answer, on the state line, with Retry", () => {
    expect(none({ reads: [box([]), mac([], { answer: undefined, failed: { words: "No answer in 4 s", unreachable: true } })] })).toEqual({ title: "MacBook did not answer", fix: { kind: "retry" }, away: true });
  });

  it("says OneDrive in the VM is signed out, with Sign in; and the VM not set up, with Settings", () => {
    expect(none({ reads: [box([{ kind: "vm", state: "signed-out", account: null }])], windowsVm: true })).toEqual({ title: "OneDrive on the Windows VM is signed out", fix: { kind: "sign-in", link: "box" } });
    expect(none({ reads: [box([{ kind: "vm", state: "not-set-up", account: null }])], windowsVm: true })).toEqual({ title: "The Windows VM is not set up", fix: { kind: "settings" } });
  });

  it("says a place answers with nothing synced, by its name", () => {
    expect(none({ reads: [box([]), mac([{ kind: "folders", state: "no-libraries", account: null }])] })).toEqual({ title: "No Teams files on MacBook", line: "Sync a channel from Teams with OneDrive there." });
    expect(none({ reads: [box([]), mac([{ kind: "folders", state: "no-onedrive", account: null }])] })).toEqual({ title: "OneDrive is not signed in on MacBook", line: "Sign in there, then sync a channel from Teams." });
    expect(none({ reads: [box([{ kind: "vm", state: "no-libraries", account: "a" }])], windowsVm: true })).toMatchObject({ title: "No Teams files on the Windows VM", fix: { kind: "open-vm", link: "box" } });
  });

  it("says the workspace's own host refused in its own words, and nothing where nothing is wrong", () => {
    expect(none({ reads: [box([], { answer: undefined, failed: { words: "Work is off on this host", unreachable: false } })] })).toEqual({ title: "Files did not load", line: "Work is off on this host", fix: { kind: "retry" } });
    expect(none({ reads: [box([])] })).toBeNull();
  });

  it("with places listed, names only one that needs him", () => {
    const rows = sidebarOf([MAC], "box").rows;
    expect(none({ reads: [box([]), MAC], rows })).toBeNull();
    expect(none({ reads: [box([{ kind: "vm", state: "signed-out", account: null }]), MAC], windowsVm: true, rows })).toMatchObject({ title: "OneDrive on the Windows VM is signed out" });
    expect(none({ reads: [box([{ kind: "vm", state: "error", account: null, detail: "The helper did not answer in 30 s" }]), MAC], windowsVm: true, rows })).toEqual({ title: "The Windows VM did not answer", line: "The helper did not answer in 30 s", fix: { kind: "retry" }, away: true });
  });

  it("says each place's own state over its list, in one sentence with its one press", () => {
    const copy = (state: FilePlace["state"], vm = true) => ({ link: "box", host: vm ? "Windows VM" : "MacBook", wire: "files" as const, place: lib("x", "General", "T", "k", "C:\\x", { state, ...(vm ? { vm: true } : {}) }) });
    const clock = (at: number) => `T${at}`;
    expect(placeNote(copy({ state: "ok" }), clock)).toBeNull();
    expect(placeNote(copy({ state: "asleep", at: 140 }), clock)).toEqual({ title: "The Windows VM is asleep", line: "This is the list from T140.", fix: { kind: "wake", link: "box" } });
    expect(placeNote(copy({ state: "signed-out" }), clock)).toEqual({ title: "OneDrive on the Windows VM is signed out", fix: { kind: "sign-in", link: "box" } });
    expect(placeNote(copy({ state: "unreachable" }, false), clock)).toEqual({ title: "MacBook is out of reach", fix: { kind: "retry" }, away: true });
    expect(placeNote(copy({ state: "not-allowed" }, false), clock)).toMatchObject({ title: "This workspace can't use your computers yet", fix: { kind: "allow", vm: false } });
    expect(placeNote(copy({ state: "error", detail: "why" }), clock)).toMatchObject({ title: "The Windows VM did not answer", line: "why", away: true });
    expect(placeNote(copy({ state: "reading" }), clock)).toEqual({ title: "Reading the Windows VM" });
  });
});

describe("tabs", () => {
  const tab = (id: string, opener?: string): FileTab => ({ id, kind: "page", name: id, page: { at: { at: "place", id: "folder" }, name: id }, ...(opener ? { opener } : {}) });
  it("returns to the tab a closed one was opened from, else its neighbour, else the first", () => {
    const prev = [tab("a"), tab("b"), tab("c", "a"), tab("d")];
    expect(selectedAfter(prev, [prev[0]!, prev[1]!, prev[3]!], "c")).toBe("a");
    expect(selectedAfter(prev, [prev[0]!, prev[2]!, prev[3]!], "b")).toBe("c");
    expect(selectedAfter(prev, prev.slice(0, 3), "d")).toBe("c");
    expect(selectedAfter(prev, prev, "b")).toBe("b");
    expect(selectedAfter(prev, [], "b")).toBeNull();
    expect(selectedAfter([], prev, null)).toBe("a");
  });

  it("keeps a tab's Back and Forward: a new step drops Forward", () => {
    const [a, b, c] = ["a", "b", "c"].map((n) => ({ at: { at: "place" as const, id: n }, name: n }));
    let h = wentTo(wentTo(NO_HISTORY, a!), b!);
    const back = wentBack(h, c!)!;
    expect(back.to).toBe(b);
    expect(back.history.forward).toEqual([c]);
    const again = wentForward(back.history, b!)!;
    expect(again.to).toBe(c);
    h = wentTo(back.history, b!);
    expect(h.forward).toEqual([]);
    expect(wentBack(NO_HISTORY, a!)).toBeNull();
    expect(wentForward(NO_HISTORY, a!)).toBeNull();
  });
});

describe("a folder's shapes", () => {
  it("fits as many tiles as the width holds, never fewer than one", () => {
    expect(tilesAcross(800, 160, 4)).toBe(4);
    expect(tilesAcross(163, 160, 4)).toBe(1);
    expect(tilesAcross(40, 160, 4)).toBe(1);
    expect(tilesAcross(328, 160, 8)).toBe(2);
  });

  it("walks a grid with the arrows: one tile sideways, a row up and down, never past either end", () => {
    // Ten tiles, four across: the last row holds two.
    expect(gridStep(-1, 10, 4, "ArrowDown")).toBe(0);
    expect(gridStep(0, 10, 4, "ArrowRight")).toBe(1);
    expect(gridStep(0, 10, 4, "ArrowLeft")).toBe(0);
    expect(gridStep(1, 10, 4, "ArrowDown")).toBe(5);
    expect(gridStep(5, 10, 4, "ArrowUp")).toBe(1);
    expect(gridStep(2, 10, 4, "ArrowUp")).toBe(2);
    // Down from above a short last row lands on its last tile; down from the last row stays.
    expect(gridStep(7, 10, 4, "ArrowDown")).toBe(9);
    expect(gridStep(9, 10, 4, "ArrowDown")).toBe(9);
    expect(gridStep(9, 10, 4, "ArrowRight")).toBe(9);
    expect(gridStep(0, 0, 4, "ArrowRight")).toBe(-1);
  });

  it("says one fact for a tile: its one state in words, else when it changed", () => {
    const when = (at: number): string => `t${at}`;
    expect(factOf({ kind: "sheet", changed: 5 }, when)).toBe("t5");
    expect(factOf({ kind: "sheet", changed: 5, state: { is: "cloud" } }, when)).toBe("In the cloud");
    expect(factOf({ kind: "sheet", state: { is: "suggestions", count: 1 } }, when)).toBe("1 suggestion");
    expect(factOf({ kind: "sheet", state: { is: "suggestions", count: 3 } }, when)).toBe("3 suggestions");
    expect(factOf({ kind: "sheet", state: { is: "present", who: "Dana" } }, when)).toBe("Dana is in it");
    expect(factOf({ kind: "folder" }, when)).toBe("");
  });
});

describe("what is selected", () => {
  const order = ["a", "b", "c", "d", "e"];
  it("takes one on a press, adds or drops one with the modifier, and the run from the last plain pick with Shift", () => {
    let now = pick(NOTHING_PICKED, order, "b", "one");
    expect([[...now.keys], now.cursor, now.anchor]).toEqual([["b"], "b", "b"]);
    now = pick(now, order, "d", "range");
    expect([...now.keys]).toEqual(["b", "c", "d"]);
    // A second Shift press runs from the same anchor, the other way too.
    expect([...pick(now, order, "a", "range").keys]).toEqual(["a", "b"]);
    now = pick(now, order, "e", "toggle");
    expect([...now.keys].sort()).toEqual(["b", "c", "d", "e"]);
    now = pick(now, order, "c", "toggle");
    expect([...now.keys].sort()).toEqual(["b", "d", "e"]);
    // A plain press lets go of the rest.
    expect([...pick(now, order, "a", "one").keys]).toEqual(["a"]);
    // Shift with nothing picked before is a plain press.
    expect([...pick(NOTHING_PICKED, order, "c", "range").keys]).toEqual(["c"]);
  });

  it("takes all, and lets go of rows that are no longer there", () => {
    const all = pickAll(order);
    expect(all.keys.size).toBe(5);
    expect(pickAll([])).toBe(NOTHING_PICKED);
    const left = pickedAmong(all, ["a", "c"]);
    expect([[...left.keys], left.cursor, left.anchor]).toEqual([["a", "c"], null, "a"]);
    // Nothing gone: the same selection, so nothing draws again.
    expect(pickedAmong(all, order)).toBe(all);
  });
});

describe("the verbs for what is selected", () => {
  const all = ["make", "upload", "rename", "move", "copy", "edit", "trash", "restore", "purge"] as const;
  const own = place({ id: "folder", kind: "folder", name: "Dummy Esports", can: [...all] });
  const team = place({ id: "b1", kind: "teams", name: "General", can: ["make", "rename", "move", "copy", "edit"] });
  const file = (name: string, over: Partial<FileEntry> = {}): FileEntry => ({ key: name, ref: { at: "file", host: "h", path: `/w/${name}` }, folder: null, name, kind: "sheet", ...over });
  const dir: FileEntry = { key: "Events", ref: null, folder: { at: "file", host: "h", path: "/w/Events" }, name: "Events", kind: "folder" };
  const labels = (rows: ReturnType<typeof actsFor>): string[] => rows.map((r) => (r.refused ? `${r.label} (off)` : r.label));

  it("offers one file its whole menu in his own place, and a folder Open in New Tab", () => {
    expect(labels(actsFor([file("Budget.xlsx")], own))).toEqual(["Open", "Rename", "Move to…", "Copy to…", "Star", "Delete"]);
    expect(labels(actsFor([dir], own))).toEqual(["Open", "Open in New Tab", "Rename", "Move to…", "Copy to…", "Star", "Delete"]);
    expect(labels(actsFor([file("Budget.xlsx", { starred: true })], own))).toContain("Remove Star");
  });

  it("offers one document or sheet Share… where the page can share, and nothing else of it", () => {
    expect(labels(actsFor([file("Budget.tcsheet")], own, { tabs: true, share: true }))).toEqual(["Open", "Share…", "Rename", "Move to…", "Copy to…", "Star", "Delete"]);
    expect(actsFor([file("Budget.tcsheet")], own, { tabs: true, share: true }).find((r) => r.act === "share")?.rule).toBe(true);
    expect(labels(actsFor([file("Plan.docx", { kind: "document" })], own, { tabs: true, share: true }))).toContain("Share…");
    // A deck, a folder, many files, or a page that cannot share: none.
    expect(labels(actsFor([file("Talk.pptx", { kind: "deck" })], own, { tabs: true, share: true }))).not.toContain("Share…");
    expect(labels(actsFor([dir], own, { tabs: true, share: true }))).not.toContain("Share…");
    expect(labels(actsFor([file("a.tcsheet"), file("b.tcsheet")], own, { tabs: true, share: true }))).not.toContain("Share…");
    expect(labels(actsFor([file("Budget.tcsheet")], own))).not.toContain("Share…");
  });

  it("offers Quick Look after Open on a page's row, and Download where the page's files may come to this window", () => {
    expect(labels(actsFor([file("Budget.xlsx")], own, { tabs: true, look: true, download: true }))).toEqual(["Open", "Quick Look", "Download", "Rename", "Move to…", "Copy to…", "Star", "Delete"]);
    expect(actsFor([file("Budget.xlsx")], own, { tabs: true, download: true }).find((r) => r.act === "download")?.rule).toBe(true);
    // Download stands beside Share…, the ways a file leaves; for many it leads the verbs for them all.
    expect(labels(actsFor([file("Budget.tcsheet")], own, { tabs: true, share: true, download: true })).slice(1, 3)).toEqual(["Share…", "Download"]);
    expect(labels(actsFor([file("a.xlsx"), file("b.xlsx")], own, { tabs: true, download: true }))).toEqual(["Download", "Move to…", "Copy to…", "Star", "Delete"]);
    // A folder has no bytes to give, so none is offered with one among the rows; nor a file the VM keeps in the cloud.
    expect(labels(actsFor([dir], own, { tabs: true, download: true }))).not.toContain("Download");
    expect(labels(actsFor([file("a.xlsx"), dir], own, { tabs: true, download: true }))).not.toContain("Download");
    const vm = place({ id: "v1", kind: "teams", name: "General", vm: true, shared: true });
    expect(labels(actsFor([file("a.xlsx", { local: false })], vm, { tabs: true, download: true }))).not.toContain("Download");
  });

  it("offers Export… right under Download for one document, sheet or deck where the page opens tabs, and nowhere else", () => {
    const exports = (entry: FileEntry, at = own, o: Parameters<typeof actsFor>[2] = { tabs: true, download: true, exports: true }): boolean => actsFor([entry], at, o).some((r) => r.act === "export");
    for (const name of ["Run of show.tcdoc", "Plan.docx", "Old plan.doc", "Budget.tcsheet", "Budget.xlsx", "Roster.csv", "Talk.pptx", "Old talk.ppt"]) expect(exports(file(name, { kind: kindOfEntry(name).kind })), name).toBe(true);
    // A LifeOS document or sheet, which has no bytes to download.
    const lifeos = place({ id: "lifeos", kind: "lifeos", name: "LifeOS" });
    expect(exports({ key: "d", ref: { at: "lifeos", table: "docs", id: "d" }, folder: null, name: "Run of show", kind: "document" }, lifeos)).toBe(true);
    expect(exports({ key: "s", ref: { at: "lifeos", table: "sheets", id: "s" }, folder: null, name: "Budget", kind: "sheet" }, lifeos)).toBe(true);
    // A file of a library, here or in the VM, the same.
    const vm = place({ id: "v1", kind: "teams", name: "General", vm: true, shared: true });
    expect(exports(file("Budget.xlsx"), team)).toBe(true);
    expect(exports(file("Budget.xlsx"), vm)).toBe(true);
    // No formats: a PDF, a picture, a folder, a form; a Drive file; many at once; a page that keeps no tabs.
    for (const name of ["Brief.pdf", "Logo.png", "notes.txt"]) expect(exports(file(name, { kind: kindOfEntry(name).kind })), name).toBe(false);
    expect(exports(dir)).toBe(false);
    expect(exports(file("Sign-up", { kind: "form" }))).toBe(false);
    expect(exports({ key: "g", ref: { at: "drive", account: "a", id: "g" } as never, folder: null, name: "Plan", kind: "document" })).toBe(false);
    expect(actsFor([file("a.xlsx"), file("b.xlsx")], own, { tabs: true, exports: true }).some((r) => r.act === "export")).toBe(false);
    expect(exports(file("Budget.xlsx"), own, { tabs: true, download: true })).toBe(false);
    // Its place: right after Download, the ways the file leaves; leading them where nothing downloads.
    const rows = labels(actsFor([file("Budget.xlsx")], own, { tabs: true, download: true, exports: true }));
    expect(rows.slice(rows.indexOf("Download"), rows.indexOf("Download") + 3)).toEqual(["Download", "Export…", "Rename"]);
    const lone = actsFor([{ key: "d", ref: { at: "lifeos", table: "docs", id: "d" }, folder: null, name: "Run of show", kind: "document" }], lifeos, { tabs: true, exports: true });
    expect(lone.find((r) => r.act === "export")?.rule).toBe(true);
    expect(lone.find((r) => r.act === "rename")?.rule).toBe(false);
  });

  it("offers Export as with the kind's formats where the host makes them for this window, ending in Export… for one file", () => {
    const o = { tabs: true, download: true, exports: true, exportRows: true };
    const row = (entry: FileEntry, opts: Parameters<typeof actsFor>[2] = o) => actsFor([entry], own, opts).find((r) => r.act === "export");
    const ids = (entry: FileEntry): string[] | undefined => row(entry)?.formats?.map((f) => f.id);
    expect(ids(file("Run of show.tcdoc", { kind: "document" }))).toEqual(["docx", "pdf", "md", "odt", "rtf"]);
    expect(ids(file("Plan.docx", { kind: "document" }))).toEqual(["pdf", "odt", "rtf"]);
    expect(ids(file("Budget.xlsx"))).toEqual(["pdf", "ods", "xls", "csv", "tsv", "html"]);
    expect(ids(file("Budget.tcsheet"))).toEqual(["xlsx", "pdf", "ods", "xls", "csv", "tsv", "html"]);
    expect(ids(file("Roster.csv"))).toEqual(["xlsx", "pdf", "ods", "xls", "tsv", "html"]);
    expect(ids(file("Talk.pptx", { kind: "deck" }))).toEqual(["pdf", "pics", "video", "odp"]);
    expect(ids({ key: "d", ref: { at: "lifeos", table: "docs", id: "d" }, folder: null, name: "Run of show", kind: "document" })).toEqual(["docx", "pdf", "md", "odt", "rtf"]);
    expect(row(file("Budget.xlsx"))).toMatchObject({ label: "Export as", preview: true });
    // Only Export… where nothing is made from here: an old Word file, or a page that gives this window no bytes.
    expect(row(file("Old plan.doc", { kind: "document" }))).toMatchObject({ label: "Export…" });
    expect(row(file("Old plan.doc", { kind: "document" }))?.formats).toBeUndefined();
    expect(row(file("Budget.xlsx"), { ...o, exportRows: false })).toMatchObject({ label: "Export…" });
    // Many of one kind: each made in turn, with no Export…; a mixed selection, nothing.
    const many = actsFor([file("a.xlsx"), file("b.xlsx")], own, o).find((r) => r.act === "export");
    expect(many).toMatchObject({ label: "Export as" });
    expect(many?.preview).toBeUndefined();
    expect(many?.formats?.map((f) => f.id)).toEqual(["pdf", "ods", "xls", "csv", "tsv", "html"]);
    expect(actsFor([file("a.xlsx"), file("b.tcsheet")], own, o).some((r) => r.act === "export")).toBe(false);
    expect(actsFor([file("a.xlsx"), file("Plan.docx", { kind: "document" })], own, o).some((r) => r.act === "export")).toBe(false);
    expect(actsFor([file("a.xlsx"), dir], own, o).some((r) => r.act === "export")).toBe(false);
  });

  it("offers Export as in a place whose files come to this window, and LifeOS; never the VM's or a far computer's", () => {
    const lifeos = place({ id: "lifeos", kind: "lifeos", name: "LifeOS" });
    const root = { at: "file", host: "h", path: "/w" } as const;
    const folder = place({ id: "folder", kind: "folder", name: "Dummy Esports", root });
    const lib = place({ id: "b1", kind: "teams", name: "General", root });
    const vm = place({ id: "v1", kind: "teams", name: "General", vm: true, shared: true, root });
    expect(exportRowsHere(folder, { here: false })).toBe(true);
    expect(exportRowsHere(lib, { here: true })).toBe(true);
    expect(exportRowsHere(lib, { here: false })).toBe(false);
    expect(exportRowsHere(vm, { here: true })).toBe(false);
    expect(exportRowsHere(lifeos, { here: false })).toBe(true);
    expect(exportRowsHere(folder, { here: false, far: { computer: "Purdue PC", via: "the box" } })).toBe(false);
  });

  it("asks the workspace's host for Export as of a file Open takes in as a copy: the VM's, another computer's (openWay)", () => {
    const root = { at: "file", host: "h", path: "/w" } as const;
    const vm = place({ id: "v1", kind: "teams", name: "General", vm: true, shared: true, root });
    const lib = place({ id: "b1", kind: "teams", name: "General", root });
    expect(copiedOnOpen({ link: "box", place: vm }, "box")).toBe(true);
    expect(copiedOnOpen({ link: "mac", place: lib }, "box")).toBe(true);
    expect(copiedOnOpen({ link: "box", place: lib }, "box")).toBe(false);
    // The same files Open would copy: a copy here, where the workspace's copy switch is on.
    const ws = { link: "box", tabs: true, copy: true };
    expect(openWay(file("Budget.xlsx"), { link: "box", place: vm, wire: "files" }, ws)).toBe("tab");
    expect(openWay(file("Budget.xlsx"), { link: "mac", place: lib, wire: "files" }, ws)).toBe("tab");
    expect(openWay(file("Budget.xlsx"), { link: "mac", place: lib, wire: "files" }, { ...ws, copy: false })).toBe("app");
  });

  it("lets a page's files come to this window only by a route the host serves (placeDownloads)", () => {
    const lib = place({ id: "b1", kind: "teams", name: "General", shared: true, root: { at: "file", host: "h", path: "/cloud/General" } });
    const ownAt = { ...own, root: { at: "file" as const, host: "h", path: "/w" } };
    // The workspace's own folder: any window that reaches its host; a library others open: only its own computer's window.
    expect(placeDownloads(ownAt, { here: false })).toBe(true);
    expect(placeDownloads(lib, { here: false })).toBe(false);
    expect(placeDownloads(lib, { here: true })).toBe(true);
    // A folder kept where others open it (OneDrive) is read as a library is; the VM's only by its own computer's window.
    expect(placeDownloads({ ...ownAt, shared: true }, { here: false })).toBe(false);
    expect(placeDownloads({ ...lib, vm: true, shared: false }, { here: false })).toBe(false);
    // A computer reached through another host, a lens, LifeOS and Drive: none.
    expect(placeDownloads(ownAt, { here: false, far: { computer: "Purdue PC", via: "the box" } })).toBe(false);
    expect(placeDownloads(place({ id: "recent", kind: "recent", name: "Recent" }), { here: true })).toBe(false);
    expect(placeDownloads(place({ id: "lifeos", kind: "lifeos", name: "LifeOS" }), { here: true })).toBe(false);
    expect(placeDownloads(place({ id: "drive:a", kind: "drive", name: "Drive", root: { at: "drive", account: "a", folderId: "root" } }), { here: true })).toBe(false);
  });

  it("leaves out for many what only one thing takes", () => {
    expect(labels(actsFor([file("a.xlsx"), file("b.xlsx")], own))).toEqual(["Move to…", "Copy to…", "Star", "Delete"]);
    expect(actsFor([], own)).toEqual([]);
  });

  it("draws a verb off with the place's own sentence where the place refuses it", () => {
    const rows = actsFor([file("Plan.docx", { kind: "document", shared: true })], team);
    expect(labels(rows)).toEqual(["Open", "Open in Word", "Rename", "Move to…", "Copy to…", "Star", "Delete (off)"]);
    expect(rows.find((r) => r.act === "delete")!.refused).toBe("Delete it in Teams.");
    // A thread is writing in it: it cannot be renamed, moved or deleted until it is done.
    const busy = actsFor([file("Budget.xlsx", { state: { is: "writing" } })], own);
    expect(busy.filter((r) => r.refused).map((r) => r.act)).toEqual(["rename", "move", "delete"]);
    // A lens holds nothing of its own.
    const recent = place({ id: "recent", kind: "recent", name: "Recent" });
    expect(actsFor([file("Budget.xlsx")], recent).find((r) => r.act === "rename")!.refused).toBe("Recent only shows files. Change one where it lives.");
  });

  it("offers Open in its app only where the place's computer can open it for this window", () => {
    const shown = (o: { far: boolean; platform?: string }, over: Partial<FilePlace> = {}) => appOpens({ place: { ...team, ...over } }, o);
    expect([shown({ far: false, platform: "darwin" }), shown({ far: false, platform: "win32" }), shown({ far: false })]).toEqual([true, true, true]);
    // A PC the window reaches only through the box, and a Linux machine's own library: no app opens it from here.
    expect([shown({ far: true, platform: "win32" }), shown({ far: false, platform: "linux" })]).toEqual([false, false]);
    // The Windows VM opens its own files whatever runs it; a place that is no library has no app to ask.
    expect(shown({ far: false, platform: "linux" }, { vm: true })).toBe(true);
    expect(appOpens({ place: own }, { far: false, platform: "darwin" })).toBe(false);
    expect(labels(actsFor([file("Plan.docx", { kind: "document", shared: true })], team, { tabs: true, app: false }))).not.toContain("Open in Word");
  });

  it("says why on a computer reached only through another host, the same verbs greyed as the place greys them", () => {
    // The box hands on a far desktop's library with nothing it may change there (main work/files/across.ts).
    const far = place({ id: "b2", kind: "teams", name: "Esports Staff", host: "Purdue PC", can: [] });
    const via = { computer: "Purdue PC", via: "the box" };
    const rows = actsFor([file("Plan.docx", { kind: "document", shared: true })], far, { tabs: true, app: false, far: via });
    expect(rows.filter((r) => r.refused).map((r) => r.act)).toEqual(actsFor([file("Plan.docx", { kind: "document", shared: true })], far, { tabs: true, app: false }).filter((r) => r.refused).map((r) => r.act));
    expect(rows.filter((r) => r.refused).map((r) => r.act)).toEqual(["rename", "move", "copy", "delete"]);
    for (const row of rows.filter((r) => r.refused)) expect(row.refused).toBe("Purdue PC is reached through the box. Change its files on Purdue PC itself.");
    expect(farWhy(via)).toBe("Purdue PC is reached through the box. Change its files on Purdue PC itself.");
    // Nothing refused is said to be refused: Open and Star stay his.
    expect(rows.find((r) => r.act === "star")!.refused).toBeUndefined();
  });

  it("keeps the selected tab's name and lets every other give up the same part of itself past what fits", () => {
    // Flex takes width in step with shrink × width; a tab is its name plus about 9 letters of glyph and close's room.
    const loss = (name: string): number => tabShrink(name) * (name.length + 9);
    const short = "Events";
    const long = "Nationals travel.xlsx";
    expect(loss(short) / short.length).toBeCloseTo(loss(long) / long.length, 10);
    expect(tabShrink(short)).toBeLessThan(tabShrink(long));
    // The tab he is in keeps its name while the others give way.
    expect(tabShrink(short, true)).toBe(0);
  });

  it("offers Put Back and Delete for Good in Trash, and no star where no marks are kept", () => {
    const bin = place({ id: "trash", kind: "trash", name: "Trash", can: ["restore", "purge"] });
    expect(labels(actsFor([file("old.xlsx")], bin))).toEqual(["Put Back", "Delete for Good"]);
    // each left out where this window's key may not
    expect(labels(actsFor([file("old.xlsx")], bin, { tabs: true, purge: false }))).toEqual(["Put Back"]);
    expect(actsFor([file("old.xlsx")], bin, { tabs: true, restore: false })).toEqual([{ act: "purge", label: "Delete for Good", danger: true, rule: false }]);
    expect(labels(actsFor([file("a.xlsx")], own, { tabs: false }))).not.toContain("Star");
  });

  it("says what a change did and what it could not, in one line each", () => {
    expect(doneWords("Deleted", ["Budget.xlsx"])).toBe("Deleted Budget.xlsx");
    expect(doneWords("Moved", ["a", "b", "c"], "Events")).toBe("Moved 3 things to Events");
    expect(refusedWords([])).toBeNull();
    expect(refusedWords([{ name: "a.txt", text: "A file named \"a.txt\" is already there." }])).toBe('a.txt: A file named "a.txt" is already there.');
    expect(refusedWords([{ name: "a", text: "No." }, { name: "b", text: "No." }, { name: "c", text: "No." }])).toBe("a: No. (and 2 more)");
    expect([stemEnd("Budget.xlsx"), stemEnd("Makefile"), stemEnd(".env"), stemEnd("a.tar.gz")]).toEqual([6, 8, 4, 5]);
    // A dot in a name is an extension only when what follows looks like one.
    expect(["Budget v1.2", "Minutes 11.25", "Dr. Lee notes", "Plan.docx", "notes.md", "Makefile"].map(typedEnding)).toEqual(["", "", "", ".docx", ".md", ""]);
    expect(whereWords({ place: "folder", name: "Dummy Esports", trail: ["Events", "Spring LAN"] })).toBe("Dummy Esports › Events › Spring LAN");
    // Cut, it keeps the folder the file lies in; a file at a place's top is cut at its end.
    const where = { place: "folder", name: "Dummy Esports", trail: ["Events", "Spring LAN"] };
    expect(whereWords(where).slice(whereKeep(where)!)).toBe(" › Spring LAN");
    expect(whereKeep({ place: "folder", name: "Dummy Esports", trail: [] })).toBeNull();
  });
});

describe("the chat docked beside a file", () => {
  it("starts at 360px and holds a width between 360 and 720, never leaving the file under 440", () => {
    expect(DOCK.width).toBe(360);
    expect(clampDock(200)).toBe(360);
    expect(clampDock(900)).toBe(720);
    expect(clampDock(Number.NaN)).toBe(360);
    // A body of 1,000px leaves room for a 560px dock at most.
    expect(clampDock(600, 1000)).toBe(560);
    expect(clampDock(400, 1000)).toBe(400);
    expect(dockMost(1000)).toBe(560);
    expect(dockMost(1400)).toBe(720);
    expect(dockMost(800)).toBe(360);
    expect(dockMost()).toBe(720);
  });

  it("lies beside the file while the file keeps 440px, and over the whole body where it would not", () => {
    expect(dockShape(1200, 360)).toEqual({ over: false, width: 360 });
    expect(dockShape(800, 500)).toEqual({ over: false, width: 360 });
    expect(dockShape(799, 360)).toEqual({ over: true });
    // A 1280px window with the rail and the workspace's column open: the tab's body is 820px, and the file stays in view.
    expect(dockShape(820, 360)).toEqual({ over: false, width: 360 });
    expect(dockShape(500, 360)).toEqual({ over: true });
    // Unmeasured, the kept width is drawn beside.
    expect(dockShape(0, 400)).toEqual({ over: false, width: 400 });
  });

  it("folds the sidebar under 640px always, and while a chat is docked wherever it would leave the chat over the file", () => {
    expect(sidebarFolds(600, false, 640)).toBe(true);
    expect(sidebarFolds(800, false, 640)).toBe(false);
    expect(sidebarFolds(800, true, 640)).toBe(true);
    // A 1440px window with the rail (200) and the workspace's column (260): a 980px view. With the 200px sidebar the
    // tab's body is 780px, too narrow for 440 + 360, so the sidebar folds and the chat sits beside the file.
    expect(sidebarFolds(980, true, 640)).toBe(true);
    expect(sidebarFolds(980, false, 640)).toBe(false);
    // 1000px leaves the body 800: the file keeps its 440px beside the chat with the sidebar open.
    expect(sidebarFolds(999, true, 640)).toBe(true);
    expect(sidebarFolds(1000, true, 640)).toBe(false);
    expect(sidebarFolds(0, true, 640)).toBe(false);
  });
});

describe("Go to, search pages and Home", () => {
  const tab = (id: string, name: string, key?: string): FileTab => ({ id, kind: key ? "file" : "page", name, ...(key ? { key, itemId: `i-${id}` } : { page: { at: { at: "place", id: "folder" }, name } }) });
  const entry = (name: string): FileEntry => ({ key: `k:${name}`, ref: { at: "file", host: "h", path: `/w/${name}` }, folder: null, name, kind: "sheet" });

  it("lists the open tabs that hold every word first, then the host's names, less a file a listed tab already shows", () => {
    const rows = goToRows("bud", [tab("t1", "Events"), tab("t2", "Budget.xlsx", "k:Budget.xlsx")], [entry("Budget.xlsx"), entry("Budget 2027.xlsx")]);
    expect(rows.map((r) => (r.is === "tab" ? `tab ${r.tab.name}` : r.is === "entry" ? r.entry.name : "new"))).toEqual(["tab Budget.xlsx", "Budget 2027.xlsx"]);
    // No words: the recents the host answered, and no tab.
    expect(goToRows("", [tab("t1", "Events")], [entry("a.xlsx")]).map((r) => r.is)).toEqual(["entry"]);
  });

  it("reads words that start with new as a thing to make, and asks for no names", () => {
    expect(goToRows("new sheet called Travel", [tab("t1", "Travel")], [entry("Travel.xlsx")])).toEqual([{ is: "new", what: "sheet", name: "Travel" }]);
    expect(goToRows("New folder", [], [])).toEqual([{ is: "new", what: "folder", name: "" }]);
  });

  it("names a search's page by its words, a saved one by its id, and tells them from a folder", () => {
    const found = searchPage("spring budget");
    expect(found).toEqual({ at: { at: "place", id: "search" }, name: "Results for “spring budget”", query: "spring budget" });
    const kept = savedSearchPage({ id: "s1", name: "Budgets", query: "budget" });
    expect(kept.at).toEqual({ at: "place", id: "search:s1" });
    expect([isSearchPage(found.at), isSearchPage(kept.at), isSearchPage({ at: "place", id: "folder" }), isSearchPage({ at: "file", host: "h", path: "/search" })]).toEqual([true, true, false, false]);
    expect([savedIdOf(found.at), savedIdOf(kept.at)]).toEqual([null, "s1"]);
    expect([isHomePage(HOME_PAGE.at), isHomePage(found.at)]).toEqual([true, false]);
  });

  it("says a filter on its button and reads which When row a filter stands on: a span by its word, fixed times as dates", () => {
    expect([kindsWords(undefined), kindsWords(["sheet"]), kindsWords(["sheet", "pdf"])]).toEqual(["Kind", "Sheet", "2 kinds"]);
    expect([whenOf({}), whenOf({ within: "day" }), whenOf({ within: "quarter" }), whenOf({ after: 5 }), whenOf({ before: 5 })]).toEqual(["any", "day", "quarter", "dates", "dates"]);
    expect([whenWords({}), whenWords({ within: "week" }), whenWords({ within: "year" })]).toEqual(["Any time", "Past 7 days", "Past year"]);
    const day = new Date(2026, 9, 3).getTime();
    expect(whenWords({ after: day })).toMatch(/^Since .*2026$/);
    expect(whenWords({ after: day, before: day })).toMatch(/ to /);
  });

  it("offers in More the places and projects the search reads, and whatever a saved search already holds", () => {
    const copy = (id: string, name: string, link = "box"): PlaceCopy => ({ place: { id, kind: "folder", name, host: "", env: link, shared: false, can: [], state: { state: "ok" }, root: { at: "place", id } }, link, host: "The box", wire: "files" });
    const choices = filterChoices(
      { folder: copy("folder", "Dummy Esports"), lifeos: copy("lifeos", "LifeOS"), drives: [], rows: [{ key: "k", name: "General", group: "Staff", kind: "teams", copies: [copy("mac~1", "General", "mac"), copy("box~2", "General")] }], projects: [copy("project:p1", "Spring LAN")] },
      "box",
    );
    expect(choices).toEqual({ places: [{ id: "folder", name: "Dummy Esports" }, { id: "lifeos", name: "LifeOS" }, { id: "box~2", name: "General" }], projects: [{ id: "p1", name: "Spring LAN" }] });
    const labels = (rows: MenuRow[]): unknown => rows.map((r) => (r.kind === "sub" ? [r.label, r.items.map((i) => (i.kind === "item" ? `${i.label}${i.checked ? " ✓" : ""}` : i.kind))] : r.kind === "item" ? `${r.label}${r.checked ? " ✓" : ""}` : r.kind));
    expect(labels(moreRows({}, choices))).toEqual([
      ["Place", ["Dummy Esports", "LifeOS", "General"]],
      ["Project", ["Spring LAN"]],
      ["Changed by", ["Anyone ✓", "Me", "An agent"]],
      "Needs review",
    ]);
    // A saved search's own parts are rows of their own, so every part set can be seen and cleared.
    expect(labels(moreRows({ places: ["gone"], project: "p9", who: "Dana", review: true }, choices))).toEqual([
      ["Place", ["Dummy Esports", "LifeOS", "General", "A place no longer listed ✓"]],
      ["Project", ["Spring LAN", "A project no longer listed ✓"]],
      ["Changed by", ["Anyone", "Me", "An agent", "Dana ✓"]],
      "Needs review ✓",
      "sep",
      "Clear",
    ]);
  });

  it("picks in More: a place toggles, a project and who are one at a time, Clear takes More's parts alone", () => {
    let f: FileSearchFilter = { kinds: ["pdf"], within: "week" };
    f = pickMore(f, "place:lifeos");
    f = pickMore(f, "place:folder");
    f = pickMore(f, "project:p1");
    f = pickMore(f, "who:me");
    f = pickMore(f, "review");
    expect(f).toEqual({ kinds: ["pdf"], within: "week", places: ["lifeos", "folder"], project: "p1", who: "me", review: true });
    expect(moreCount(f)).toBe(4);
    expect(pickMore(pickMore(pickMore(f, "place:lifeos"), "project:p1"), "who:")).toEqual({ kinds: ["pdf"], within: "week", places: ["folder"], who: undefined, review: true });
    expect(pickMore(f, "clear")).toEqual({ kinds: ["pdf"], within: "week" });
  });
});

describe("a folder's rows under headings", () => {
  const now = new Date(2026, 10, 23, 14, 0).getTime();
  const DAY = 86_400_000;
  const row = (name: string, kind: FileEntry["kind"], changed?: number, where?: FileEntry["where"]): FileEntry => ({ key: `k:${name}`, ref: kind === "folder" ? null : { at: "file", host: "h", path: `/w/${name}` }, folder: kind === "folder" ? { at: "file", host: "h", path: `/w/${name}` } : null, name, kind, ...(changed ? { changed } : {}), ...(where ? { where } : {}) });

  it("says which heading a change time falls under", () => {
    expect([dateGroup(now - 1000, now), dateGroup(now - 2 * DAY, now), dateGroup(now - 20 * DAY, now), dateGroup(new Date(2024, 3, 2).getTime(), now), dateGroup(undefined, now)]).toEqual(["Today", "Past 7 days", "Past 30 days", "2024", "No date"]);
  });

  it("groups by kind with folders first and the rest by the kind's name, each group in the order its rows came", () => {
    const groups = groupEntries([row("b.xlsx", "sheet"), row("Events", "folder"), row("a.pdf", "pdf"), row("a.xlsx", "sheet"), row("Art", "folder")], "kind", now);
    expect(groups.map((g) => [g.title, g.entries.map((e) => e.name)])).toEqual([
      ["Folders", ["Events", "Art"]],
      ["PDFs", ["a.pdf"]],
      ["Sheets", ["b.xlsx", "a.xlsx"]],
    ]);
    expect([...groupHeads(groups)]).toEqual([
      [0, "Folders"],
      [2, "PDFs"],
      [3, "Sheets"],
    ]);
  });

  it("groups by date in the order the rows came, and by where each lives in a lens", () => {
    expect(groupEntries([row("new.txt", "text", now - 1000), row("old.txt", "text", now - 400 * DAY), row("mid.txt", "text", now - 3 * DAY), row("newer.txt", "text", now - 5000)], "date", now).map((g) => [g.title, g.entries.length])).toEqual([
      ["Today", 2],
      ["2025", 1],
      ["Past 7 days", 1],
    ]);
    const where = { place: "p1", name: "Esports Staff", trail: ["Events"] };
    expect(groupEntries([row("a.txt", "text", now, where), row("b.txt", "text", now)], "place", now).map((g) => g.title)).toEqual(["Esports Staff › Events", "Here"]);
  });
});

describe("two files in one tab", () => {
  it("offers Open to the Side for a file while a file tab can take it, never for a folder", () => {
    const file: FileEntry = { key: "k:a", ref: { at: "file", host: "h", path: "/w/a.txt" }, folder: null, name: "a.txt", kind: "text" };
    const folder: FileEntry = { key: "k:d", ref: null, folder: { at: "file", host: "h", path: "/w/d" }, name: "d", kind: "folder" };
    const place = { id: "folder", kind: "folder", name: "W", can: ["rename", "move", "copy", "trash"], state: { state: "ok" }, shared: false } as unknown as FilePlace;
    expect(actsFor([file], place, { tabs: true, side: true }).map((r) => r.act).slice(0, 2)).toEqual(["open", "open-side"]);
    expect(actsFor([file], place, { tabs: true }).map((r) => r.act)).not.toContain("open-side");
    expect(actsFor([folder], place, { tabs: true, side: true }).map((r) => r.act)).not.toContain("open-side");
    expect(actsFor([file, folder], place, { tabs: true, side: true }).map((r) => r.act)).not.toContain("open-side");
  });

  it("gives each half at least 320px, half each to start, and no side by side where there is no room for two", () => {
    expect([sideWidth(1000, null), sideWidth(1000, 900), sideWidth(1000, 100), sideWidth(639, null), sideWidth(0, null)]).toEqual([500, 680, 320, 0, 0]);
  });
});

describe("Open beside a chat… on a row", () => {
  const place = { id: "folder", kind: "folder", name: "W", can: ["rename", "move", "copy", "trash"], state: { state: "ok" }, shared: false } as unknown as FilePlace;
  const file: FileEntry = { key: "k:a", ref: { at: "file", host: "h", path: "/w/a.pdf" }, folder: null, name: "a.pdf", kind: "pdf" };
  it("offers it for one file, a form and a mail's file where the page can send one, never for a folder or a choice of many", () => {
    const folder: FileEntry = { key: "k:d", ref: null, folder: { at: "file", host: "h", path: "/w/d" }, name: "d", kind: "folder" };
    const form: FileEntry = { key: "k:f", ref: { at: "msform", host: "h", workspaceId: "w1", formId: "f".repeat(24), tenant: "dummy" }, folder: null, name: "Signup", kind: "form" };
    const mail = { ...place, id: "mail", kind: "mail" } as unknown as FilePlace;
    expect(actsFor([file], place, { tabs: true, beside: true }).map((r) => r.label).slice(0, 2)).toEqual(["Open", "Open beside a chat…"]);
    expect(actsFor([form], place, { tabs: true, beside: true }).map((r) => r.act)).toEqual(["open", "beside", "move"]);
    expect(actsFor([file], mail, { tabs: true, beside: true }).map((r) => r.act)).toEqual(["open", "beside", "keep"]);
    expect(actsFor([file], place, { tabs: true }).map((r) => r.act)).not.toContain("beside");
    expect(actsFor([folder], place, { tabs: true, beside: true }).map((r) => r.act)).not.toContain("beside");
    expect(actsFor([file, { ...file, key: "k:b" }], place, { tabs: true, beside: true }).map((r) => r.act)).not.toContain("beside");
  });
});

describe("a Microsoft form's row", () => {
  const place = { id: "lib", kind: "library", name: "RecWell", can: ["rename", "move", "copy", "trash"], state: { state: "ok" }, shared: true } as unknown as FilePlace;
  const form: FileEntry = { key: "k:f", ref: { at: "msform", host: "h", workspaceId: "w1", formId: "f".repeat(24), tenant: "dummy" }, folder: null, name: "Signup", kind: "form" };
  it("opens and moves to another folder, alone: never Copy, Rename or Delete, and nothing with other rows", () => {
    const rows = actsFor([form], place, { tabs: true });
    expect(rows.map((r) => [r.act, r.label])).toEqual([["open", "Open"], ["move", "Move to…"]]);
    expect(rows.find((r) => r.act === "move")).toMatchObject({ rule: true });
    const file: FileEntry = { key: "k:a", ref: { at: "file", host: "h", path: "/w/a.pdf" }, folder: null, name: "a.pdf", kind: "pdf" };
    expect(actsFor([form, file], place, { tabs: true })).toEqual([]);
    // a form row named by an address, not its source, is not moved from here
    expect(actsFor([{ ...form, ref: { at: "file", host: "h", path: "/w/x" } }], place, { tabs: true }).map((r) => r.act)).toEqual(["open"]);
  });

  it("is dragged alone, always as a move", () => {
    expect(draggableRow(form)).toBe(true);
    expect(draggableRow({ ...form, ref: null })).toBe(false);
    expect(formOnly([form])).toBe(true);
    expect(formOnly([form, { ...form, key: "k:g" }])).toBe(false);
  });
});

describe("a row of a lens or of a search's results", () => {
  it("offers Show in Its Folder where the page can show it and the row says where it lives", () => {
    const place = { id: "recent", kind: "recent", name: "Recent", can: [], state: { state: "ok" }, shared: false } as unknown as FilePlace;
    const found: FileEntry = { key: "k:a", ref: { at: "file", host: "h", path: "/w/Events/a.txt" }, folder: null, name: "a.txt", kind: "text", where: { place: "folder", name: "Dummy Esports", trail: ["Events"] } };
    expect(actsFor([found], place, { tabs: true, reveal: true }).map((r) => r.act)).toContain("reveal");
    expect(actsFor([found], place, { tabs: true }).map((r) => r.act)).not.toContain("reveal");
    expect(actsFor([{ ...found, where: undefined }], place, { tabs: true, reveal: true }).map((r) => r.act)).not.toContain("reveal");
  });
});

describe("LifeOS, projects, Drive and From mail", () => {
  const lens = (id: string, kind: FilePlace["kind"], name: string, root: FilePlace["root"] = { at: "place", id }, more: Partial<FilePlace> = {}): FilePlace => ({ id, kind, name, host: "", env: "env_box", shared: false, can: [], state: { state: "ok" }, root, ...more }) as FilePlace;
  const read: HostRead = {
    link: "box",
    name: "The box",
    desktop: false,
    wire: "files",
    answer: {
      host: "env_box",
      rev: 1,
      sources: [],
      places: [
        lens("folder", "folder", "Dummy Esports", { at: "file", host: "env_box", path: "/w" }),
        lens("lifeos", "lifeos", "LifeOS"),
        lens("project:p1", "project", "Spring LAN", { at: "project", id: "p1" }),
        lens("project:p2", "project", "Nationals", { at: "project", id: "p2" }),
        lens("drive:me@dummy.edu", "drive", "me@dummy.edu", { at: "drive", account: "me@dummy.edu", folderId: "root" }),
        lens("mail", "mail", "From mail", undefined, { count: 4 }),
        lens("made", "made", "Made by threads"),
        lens("trash", "trash", "Trash"),
      ],
    } as FilesPlaces,
  };
  const sidebar = sidebarOf([read], "box");

  it("lists LifeOS and each Drive as places, the projects in the host's order, and the lenses From mail, Made by threads, Trash", () => {
    expect(sidebar.lifeos?.place.name).toBe("LifeOS");
    expect(sidebar.drives.map((d) => d.place.name)).toEqual(["me@dummy.edu"]);
    expect(sidebar.projects.map((p) => p.place.name)).toEqual(["Spring LAN", "Nationals"]);
    expect(sidebar.lenses.map((l) => [l.place.kind, l.place.count ?? null])).toEqual([
      ["mail", 4],
      ["made", null],
      ["trash", null],
    ]);
  });

  it("finds the place a page stands in: a project's lens by its id, a project as a folder of LifeOS, a Drive folder by its account", () => {
    expect(placeOfRef(sidebar, { at: "place", id: "project:p2" })?.copy.place.name).toBe("Nationals");
    expect(placeOfRef(sidebar, { at: "project", id: "p1" })?.copy.place.kind).toBe("lifeos");
    expect(placeOfRef(sidebar, { at: "drive", account: "me@dummy.edu", folderId: "abc" })?.copy.place.kind).toBe("drive");
    expect(placeOfRef(sidebar, { at: "drive", account: "other@dummy.edu", folderId: "abc" })).toBeNull();
    expect(placeOfRef(sidebar, { at: "place", id: "mail" })?.copy.place.kind).toBe("mail");
  });

  it("gives a mail's file Open and Keep alone, and a file in a project the way out of it", () => {
    const mail = lens("mail", "mail", "From mail");
    const part: FileEntry = { key: "mail:m1:p1", ref: { at: "mail", threadId: "t", messageId: "m1", partId: "p1" } as FileEntry["ref"], folder: null, name: "Quote.pdf", kind: "pdf" };
    expect(actsFor([part], mail, { tabs: true }).map((r) => r.act)).toEqual(["open", "keep"]);
    // One name for it everywhere: the file tab's "Save to workspace", in a menu's title case.
    expect(actsFor([part], mail, { tabs: true }).find((r) => r.act === "keep")?.label).toBe("Save to Workspace");
    expect(actsFor([part, { ...part, key: "mail:m1:p2", name: "Map.png" }], mail, { tabs: true }).map((r) => r.act)).toEqual(["keep"]);
    const folder = lens("folder", "folder", "W", { at: "file", host: "h", path: "/w" }, { can: ["rename", "move", "copy", "trash"] });
    const linked: FileEntry = { key: "k:a", ref: { at: "file", host: "h", path: "/w/a.txt" }, folder: null, name: "a.txt", kind: "text", project: { id: "p1", name: "Spring LAN" } };
    expect(actsFor([linked], folder, { tabs: true, projects: true }).find((r) => r.act === "project-out")?.label).toBe("Take Out of Spring LAN");
    expect(actsFor([{ ...linked, project: undefined }], folder, { tabs: true, projects: true }).map((r) => r.act)).not.toContain("project-out");
  });
});

describe("the list's rules of round 1", () => {
  it("knows a folder that is gone from one that did not load", async () => {
    const { folderGone } = await import("./model");
    expect(folderGone("That folder is not there any more.")).toBe(true);
    expect(folderGone("Events is not there any more.")).toBe(true);
    expect(folderGone("Permission denied.")).toBe(false);
    expect(folderGone(null)).toBe(false);
  });

  it("finds the tab a file's folder line goes back to: its opener while it shows the folder, else any that does", async () => {
    const { tabShowing } = await import("./model");
    const events = { at: "file" as const, host: "h", path: "/w/Events" };
    const page = (id: string, path: string) => ({ id, kind: "page", page: { at: { at: "file" as const, host: "h", path } } });
    const tabs = [page("t1", "/w/Events"), page("t2", "/w"), page("t3", "/w/Events"), { id: "f1", kind: "file" }];
    expect(tabShowing(tabs, events, "t3")?.id).toBe("t3");
    // The opener moved on: another tab that shows the folder.
    expect(tabShowing(tabs, events, "t2")?.id).toBe("t1");
    expect(tabShowing(tabs, { ...events, path: "/w/Other" }, "t1")).toBeNull();
  });

  it("lists each file of Home once, in the first list it belongs to", async () => {
    const { homeLists } = await import("./model");
    const e = (key: string) => ({ key });
    expect(homeLists({ waiting: [e("a")], starred: [e("b"), e("a")], recent: [e("a"), e("c"), e("b")] })).toEqual({ waiting: [e("a")], starred: [e("b")], recent: [e("c")] });
  });

  it("lists a library's file once though its star and its opening name it by different keys", async () => {
    const { homeLists } = await import("./model");
    const ref = { at: "file" as const, host: "env_box", path: "/cloud/Staff/General/Plan.docx" };
    const where = { place: "b1/General", name: "Esports Staff", trail: ["General"] };
    const starred = { key: "lib:staffgeneral:Plan.docx", name: "Plan.docx", ref, where };
    // Opened as a copy on the Mac: another key and another path, the same place and folders.
    const opened = { key: "file:env_mac:/Users/l/Staff/General/Plan.docx", name: "Plan.docx", ref: { ...ref, host: "env_mac", path: "/Users/l/Staff/General/Plan.docx" }, where };
    const byPath = { key: "file:env_box:/cloud/Staff/General/Plan.docx", name: "Plan.docx", ref };
    const other = { key: "lib:staffgeneral:Agenda.docx", name: "Agenda.docx", ref: { ...ref, path: "/cloud/Staff/General/Agenda.docx" }, where };
    expect(homeLists({ waiting: [], starred: [starred], recent: [opened, byPath, other] })).toEqual({ waiting: [], starred: [starred], recent: [other] });
  });

  it("says what a search left out: the places asleep first, else that not every place was searched", async () => {
    const { searchGap } = await import("./model");
    expect(searchGap({})).toBeNull();
    expect(searchGap({ asleep: ["The Windows VM"] })).toEqual({ title: "The Windows VM is asleep", line: "Its files were not searched.", fix: { kind: "retry" } });
    expect(searchGap({ asleep: ["A", "B", "C"], incomplete: true })).toEqual({ title: "A, B and C are asleep", line: "Not every place was searched.", fix: { kind: "retry" } });
    expect(searchGap({ incomplete: true })).toEqual({ title: "Not every place was searched", fix: { kind: "retry" } });
  });

  it("names in the same note the desktops whose folders were not searched, with Retry only where asking again can help", async () => {
    const { searchGap } = await import("./model");
    expect(searchGap({ unsearched: ["Purdue laptop"] })).toEqual({ title: "Folders on Purdue laptop were not searched" });
    expect(searchGap({ unsearched: ["MacBook", "Purdue laptop"], incomplete: true })).toEqual({ title: "Folders on MacBook and Purdue laptop were not searched", fix: { kind: "retry" } });
    expect(searchGap({ asleep: ["The Windows VM"], unsearched: ["Purdue laptop"] })).toEqual({ title: "The Windows VM is asleep", line: "Its files and folders on Purdue laptop were not searched.", fix: { kind: "retry" } });
  });

  it("says which places were searched by their files' names alone, the words inside them not searched", async () => {
    const { searchGap } = await import("./model");
    // Nothing to press: a fact about the list.
    expect(searchGap({ byName: ["General"] })).toEqual({ title: "Searched by name only: General" });
    expect(searchGap({ byName: ["Events", "General"], unsearched: ["Purdue laptop"] })).toEqual({ title: "Folders on Purdue laptop were not searched", line: "Searched by name only: Events and General." });
    expect(searchGap({ byName: ["General"], incomplete: true })).toEqual({ title: "Not every place was searched", line: "Searched by name only: General.", fix: { kind: "retry" } });
    expect(searchGap({ byName: ["TempCode documents and sheets"] })).toEqual({ title: "Searched by name only: TempCode documents and sheets" });
    // Over hits it changes nothing he sees, so it is said only beside a place left out, or under Nothing found.
    expect(searchGap({ byName: ["General"] }, true)).toBeNull();
    expect(searchGap({ byName: ["General"], unsearched: ["Purdue laptop"] }, true)).toEqual({ title: "Folders on Purdue laptop were not searched", line: "Searched by name only: General." });
  });
});

describe("a desktop's own search in a search of every place", () => {
  const sidebar = sidebarOf([BOX, MAC], "box");
  const hit = (path: string, over: Partial<TeamsEntry> = {}): TeamsEntry => ({ name: path.split("/").pop()!, path, library: "mac~1", kind: "document", size: 9, modified: 5, local: true, by: null, ...over });
  const placeOf = (path: string) => deskPlace(sidebar, "local", path);

  it("finds the desktop's own copy of the library a path lies in, and none outside its places", async () => {
    expect(placeOf("/Users/l/Cloud/Esports Staff - Documents/General/Plan.docx")?.place.id).toBe("m1");
    expect(placeOf("/Users/l/Desktop/Plan.docx")).toBeNull();
    expect(deskPlace(sidebar, "elsewhere", "/Users/l/Cloud/Esports Staff - Documents/General/Plan.docx")).toBeNull();
  });

  it("keys a hit as its library keys it, says where it lies, holds it to the filter, and leaves out a hit in no place listed", () => {
    const rows = deskRows([hit("/Users/l/Cloud/Esports Staff - Documents/General/Budgets/Plan.docx", { modified: 7 }), hit("/Users/l/Desktop/Other.docx"), hit("/Users/l/Cloud/Esports Staff - Documents/General/Roster.xlsx", { kind: "sheet" })], placeOf, {});
    expect(rows.map((e) => [e.key, e.where])).toEqual([
      ["lib:esportsstaffgeneral:Budgets/Plan.docx", { place: "m1", name: "General", trail: ["Budgets"] }],
      ["lib:esportsstaffgeneral:Roster.xlsx", { place: "m1", name: "General", trail: [] }],
    ]);
    expect(rows[0]!.ref).toEqual({ at: "file", host: "env_mac", path: "/Users/l/Cloud/Esports Staff - Documents/General/Budgets/Plan.docx" });
    expect(deskRows([hit("/Users/l/Cloud/Esports Staff - Documents/General/Roster.xlsx")], placeOf, { kinds: ["sheet"] }).map((e) => e.name)).toEqual(["Roster.xlsx"]);
    expect(deskRows([hit("/Users/l/Cloud/Esports Staff - Documents/General/Plan.docx")], placeOf, { kinds: ["sheet"] })).toEqual([]);
  });

  it("joins only a filter its rows can answer", () => {
    expect(desksJoin({})).toBe(true);
    expect(desksJoin({ kinds: ["sheet"], within: "week", shared: true })).toBe(true);
    for (const f of [{ places: ["folder"] }, { who: "me" }, { review: true }, { project: "p1" }] satisfies FileSearchFilter[]) expect(desksJoin(f)).toBe(false);
  });

  it("merges a desktop's rows with the host's: one row a file whichever side found it, the host's first, newest change first", () => {
    const row = (key: string, changed: number, name = key): FileEntry => ({ key, ref: null, folder: null, name, kind: "document", changed });
    const merged = mergeFound([row("a", 9, "host a"), row("b", 3)], [row("a", 9, "desk a"), row("c", 5)]);
    expect(merged.map((e) => e.name)).toEqual(["host a", "c", "b"]);
  });
});

describe("a file at another's side", () => {
  it("sits there when it is on a disk, and not when it is a LifeOS or a Drive file", async () => {
    const { sitsAtSide } = await import("./model");
    expect(sitsAtSide({ at: "file", host: "env_box", path: "/w/Plan.pdf" })).toBe(true);
    expect(sitsAtSide({ at: "lifeos", table: "docs", id: "d1" } as never)).toBe(false);
    expect(sitsAtSide({ at: "google", fileId: "g1" } as never)).toBe(false);
  });
});

describe("where Move to… and Copy to… may put things", () => {
  const mine = place({ id: "folder", kind: "folder", name: "Dummy Esports", can: ["move", "copy", "trash"] });
  const mac = place({ id: "mac-docs", kind: "folder", name: "Documents", env: "env_mac", host: "MacBook", can: ["move", "copy", "trash"] });
  const teams = place({ id: "b1", kind: "teams", name: "General", env: "env_mac", host: "MacBook", can: ["copy"] });

  it("offers a folder on the computer the things are on, and none on another computer", () => {
    expect(carryRefusal(mine, "copy", null, place({ id: "f2", kind: "folder", name: "Other", can: ["copy"] }))).toBeNull();
    expect(carryRefusal(mine, "copy", null, mac)?.text).toBe("Copy between computers is not available yet.");
    expect(carryRefusal(mine, "move", null, mac)?.text).toBe("Move between computers is not available yet.");
  });

  it("offers a place others can open on another computer for a file or a folder from a shared place", () => {
    const r = place({ id: "pc-r", kind: "teams", name: "Esports", env: "env_pc", host: "Purdue PC", shared: true, can: ["move", "copy", "trash"] });
    const recwell = place({ id: "mac-rw", kind: "teams", name: "Sport Programs", env: "env_mac", host: "MacBook", shared: true, can: ["move", "copy", "trash"] });
    const roster = { key: "k", ref: null, folder: null, name: "Roster.xlsx", kind: "sheet", size: 1200 } as FileEntry;
    expect(carryRefusal(r, "copy", roster, recwell)).toBeNull();
    expect(carryRefusal(r, "move", roster, recwell)).toBeNull();
    expect(carryRefusal(r, "move", { ...roster, name: "Rosters", kind: "folder" }, recwell)).toBeNull();
  });

  it("says the grammar's own sentence first where it refuses too", () => {
    expect(carryRefusal(teams, "move", null, mine)?.text).toBe("Files of General are copied out, never moved, and copying out of it is off. The owner can turn it on in Settings → Work → Files → General.");
    expect(carryRefusal(teams, "copy", null, mine)?.text).toMatch(/^Copying out of .+ is off\. The owner can turn it on in Settings → Work → Files → /);
    // His switch on: a copy out of another computer's shared place into the job's own folder is offered; a move never.
    expect(carryRefusal({ ...teams, copyOut: true }, "copy", null, mine)).toBeNull();
    expect(carryRefusal({ ...teams, copyOut: true }, "move", null, mine)?.text).toBe("Files of General are copied out, never moved: copy it instead.");
  });
});
