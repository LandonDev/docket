// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const stamped = vi.hoisted(() => [] as [string, string][]);
vi.mock("./placeSwitchStamp", () => ({ stampPlaceSwitch: (from: string, to: string) => void stamped.push([from, to]) }));
/** The workspace layout record's choices, read at once (lib/workspaceScheme.test.ts proves the reader against a host). */
const schemes = vi.hoisted(() => ({ choices: new Map<string, "light" | "dark" | "system">(), read: true, listeners: new Set<() => void>() }));
vi.mock("./workspaceScheme", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./workspaceScheme")>();
  return {
    ...actual,
    workspaceChoice: (key: string | null) =>
      key === null ? actual.defaultScheme(null) : schemes.read ? (schemes.choices.get(key) ?? actual.defaultScheme(key)) : undefined,
    onWorkspaceSchemes: (listener: () => void) => {
      schemes.listeners.add(listener);
      return () => void schemes.listeners.delete(listener);
    },
    followWorkspaceSchemes: () => () => {},
  };
});
import { initialProjectState, project, projectStore } from "../stores/project";
import { shell } from "../stores/shell";
import { SCHEME_CHANGE_EVENT, type ThemePreference } from "./appearance";
import { changePlace, changeScheme, currentPlaceKind, initPlaceScheme, placeChangeReady, placeKey, placeKind, QUICK_MS, schemeAt, SETTLE_FRAMES, settleColours, showWorkspace } from "./placeScheme";
import type { WorkspaceCatalog, WorkspaceMeta } from "./tcserver/types";
import { WORK_CHATS, workspaceStore } from "./tcserver/workspaces";

const root = document.documentElement;
const light = (): boolean => root.classList.contains("theme-light");

const CODE = "/Users/me/repo";
const WORK = "/Users/me/Work/purdue";
const row = (id: string, path: string, kind?: "work"): WorkspaceMeta =>
  ({ environmentId: "local", id, name: id, path, git: true, createdAt: 1, ...(kind ? { kind, sector: "purdue" } : { linkId: "repo" }) }) as WorkspaceMeta;
const CODE_KEY = "code:repo";
const PURDUE = "job:purdue";
const catalogOf = (workspaces: WorkspaceMeta[], loaded = true): WorkspaceCatalog =>
  ({ workspaces, projects: [], icons: new Map(), defaults: new Map(), defaultsErrors: new Map(), loaded }) as unknown as WorkspaceCatalog;
const BOTH = [row("wCode", CODE), row("wWork", WORK, "work")];

let catalog: WorkspaceCatalog;
/** A catalog push: the store's own listeners fire, and they read `catalog`. */
function arrive(next: WorkspaceCatalog): void {
  catalog = next;
  workspaceStore.hydrate([{ environmentId: `late-${Math.random()}`, workspaces: [row("wLate", `/late/${Math.random()}`)], projects: [] }]);
}

let stop: (() => void) | undefined;
/** The window as it launches: on `cwd`, with these workspaces' choices in the record. */
function launch(cwd: string, choices: Record<string, ThemePreference> = {}): void {
  for (const [key, value] of Object.entries(choices)) schemes.choices.set(key, value);
  projectStore.setState(initialProjectState({ projectCwd: cwd, selectedProjectId: null }));
  stop = initPlaceScheme();
}

/** His choice changes, here or on another computer. */
function choose(key: string, value: ThemePreference): void {
  schemes.choices.set(key, value);
  for (const listener of [...schemes.listeners]) listener();
}

/** A `document.startViewTransition` that runs its callback when told to, as the browser does a frame later. */
function stubTransitions() {
  const made: { run: () => void; finish: () => void; skipped: boolean }[] = [];
  const start = vi.fn((callback: () => void) => {
    let settle!: () => void;
    const finished = new Promise<void>((resolve) => (settle = resolve));
    const entry = { run: callback, finish: settle, skipped: false };
    made.push(entry);
    return { finished, skipTransition: () => void (entry.skipped = true) };
  });
  Object.defineProperty(document, "startViewTransition", { value: start, configurable: true });
  return { start, made };
}

beforeEach(() => {
  schemes.choices.clear();
  schemes.read = true;
  localStorage.clear();
  root.className = "";
  catalog = catalogOf(BOTH);
  vi.spyOn(workspaceStore, "getSnapshot").mockImplementation(() => catalog);
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
    cb(0);
    return 1;
  });
});
afterEach(() => {
  stop?.();
  stop = undefined;
  Reflect.deleteProperty(document, "startViewTransition");
  Reflect.deleteProperty(window, "api");
  vi.restoreAllMocks();
  workspaceStore.reset();
  window.history.replaceState(null, "", "/");
});

describe("placeKind", () => {
  it("is code for a code workspace and for Chats, work for a Work workspace and for Work Chats", () => {
    const known = catalogOf(BOTH);
    expect(placeKind(CODE, known)).toBe("code");
    expect(placeKind("~", known)).toBe("code");
    expect(placeKind(WORK, known)).toBe("work");
    expect(placeKind(WORK_CHATS, known)).toBe("work");
    // The two homes need no catalog at all.
    expect(placeKind("~", catalogOf([], false))).toBe("code");
    expect(placeKind(WORK_CHATS, catalogOf([], false))).toBe("work");
  });

  it("cannot say for a folder no row names until every row has arrived; then it is a code folder", () => {
    expect(placeKind("/elsewhere", catalogOf(BOTH, false))).toBeNull();
    expect(placeKind("/elsewhere", catalogOf(BOTH, true))).toBe("code");
    // A row that has arrived is enough, loaded or not.
    expect(placeKind(WORK, catalogOf(BOTH, false))).toBe("work");
  });
});

describe("placeKey", () => {
  it("names a workspace by its key, a place in no workspace null, and waits for a folder no row names yet", () => {
    const known = catalogOf(BOTH);
    expect(placeKey(CODE, known)).toBe(CODE_KEY);
    expect(placeKey(WORK, known)).toBe(PURDUE);
    expect(placeKey("~", catalogOf([], false))).toBeNull();
    expect(placeKey(WORK_CHATS, catalogOf([], false))).toBeNull();
    expect(placeKey("/elsewhere", catalogOf(BOTH, false))).toBeUndefined();
    expect(placeKey("/elsewhere", known)).toBeNull();
  });

  it("gives a door the theme of the place it opens", () => {
    expect(schemeAt(WORK, catalogOf(BOTH))).toBe("light");
    expect(schemeAt(CODE, catalogOf(BOTH))).toBe("dark");
    expect(schemeAt("/elsewhere", catalogOf(BOTH, false))).toBeNull();
    schemes.read = false;
    expect(schemeAt(WORK, catalogOf(BOTH))).toBeNull();
    expect(schemeAt("~", catalogOf(BOTH))).toBe("dark");
  });
});

describe("changeScheme", () => {
  it("changes the class inside a view transition, marked as a dissolve until it has finished", async () => {
    const { start, made } = stubTransitions();
    const heard = vi.fn();
    window.addEventListener(SCHEME_CHANGE_EVENT, heard);
    changeScheme("light");
    expect(start).toHaveBeenCalledTimes(1);
    // The old picture is taken first: nothing has changed yet, and nothing has been told.
    expect(light()).toBe(false);
    expect(heard).not.toHaveBeenCalled();
    expect(root.classList.contains("place-dissolve")).toBe(true);
    made[0].run();
    expect(light()).toBe(true);
    // Editors and frames hear it inside the change, so the new picture has them re-themed.
    expect(heard).toHaveBeenCalledTimes(1);
    expect((heard.mock.calls[0][0] as CustomEvent).detail).toBe("light");
    expect(root.classList.contains("place-dissolve")).toBe(true);
    made[0].finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(root.classList.contains("place-dissolve")).toBe(false);
    // Once, however many times the browser or the settle runs the change.
    expect(heard).toHaveBeenCalledTimes(1);
    window.removeEventListener(SCHEME_CHANGE_EVENT, heard);
  });

  it("does nothing when the theme is the one already worn", () => {
    const { start } = stubTransitions();
    changeScheme("dark");
    expect(start).not.toHaveBeenCalled();
    expect(root.classList.contains("place-dissolve")).toBe(false);
  });

  it("skips a dissolve still running when a second change comes, and ends on the second", async () => {
    const { made } = stubTransitions();
    changeScheme("light");
    made[0].run();
    changeScheme("dark");
    expect(made[0].skipped).toBe(true);
    made[1].run();
    expect(light()).toBe(false);
    // The first finishing late neither sets its class nor turns transitions back on under the second.
    made[0].finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(light()).toBe(false);
    expect(root.classList.contains("place-dissolve")).toBe(true);
    made[1].finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(root.classList.contains("place-dissolve")).toBe(false);
  });

  it("ends on the newest change when it comes before the first has set its class, by either road", async () => {
    const { made } = stubTransitions();
    // Light is asked for, then dark again before the browser ran the first change.
    changeScheme("light");
    changeScheme("dark");
    expect(made[0].skipped).toBe(true);
    // The browser still runs a skipped transition's change, late.
    made[0].run();
    made[1]?.run();
    expect(light()).toBe(false);
    for (const each of made) each.finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(light()).toBe(false);
    expect(root.classList.contains("place-dissolve")).toBe(false);
    // The same with the second change made at once (a window that went hidden meanwhile).
    changeScheme("light");
    const pending = made[made.length - 1];
    changeScheme("dark", true);
    pending.run();
    pending.finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(light()).toBe(false);
    expect(root.classList.contains("place-dissolve")).toBe(false);
  });

  it("leaves the right class when the page refuses the transition", () => {
    Object.defineProperty(document, "startViewTransition", { value: () => { throw new Error("refused"); }, configurable: true });
    changeScheme("light");
    expect(light()).toBe(true);
    expect(root.classList.contains("place-dissolve")).toBe(false);
  });

  it("leaves the right class when a transition ends without ever running its change", async () => {
    let settle!: (reason: unknown) => void;
    const finished = new Promise<void>((_resolve, reject) => (settle = reject));
    Object.defineProperty(document, "startViewTransition", { value: () => ({ finished, skipTransition: () => {} }), configurable: true });
    changeScheme("light");
    settle(new Error("aborted"));
    await Promise.resolve();
    await Promise.resolve();
    expect(light()).toBe(true);
    expect(root.classList.contains("place-dissolve")).toBe(false);
  });

  it("sets the class at once without view transitions, in a hidden window, under reduced motion, and when told to", () => {
    // No API at all.
    changeScheme("light");
    expect(light()).toBe(true);
    const { start } = stubTransitions();
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    changeScheme("dark");
    expect(light()).toBe(false);
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    Object.defineProperty(window, "matchMedia", { value: (query: string) => ({ matches: query.includes("reduced-motion"), addEventListener: () => {}, removeEventListener: () => {} }), configurable: true });
    changeScheme("light");
    expect(light()).toBe(true);
    Reflect.deleteProperty(window, "matchMedia");
    changeScheme("dark", true);
    expect(light()).toBe(false);
    expect(start).not.toHaveBeenCalled();
  });
});

describe("a window wears the theme of its workspace", () => {
  it("is dark on every workspace but Purdue's job, and on a place in no workspace, in the same turn as the move", () => {
    launch(CODE);
    expect(light()).toBe(false);
    project.setProjectCwd(WORK);
    // No frame between the place and its theme: the store's own callback set the class.
    expect(light()).toBe(true);
    // The kind of place is still followed, for Away.
    expect(currentPlaceKind()).toBe("work");
    project.setProjectCwd("~");
    expect(light()).toBe(false);
    project.setProjectCwd(WORK);
    project.setProjectCwd(WORK_CHATS);
    expect(light()).toBe(false);
    project.setProjectCwd(CODE);
    expect(light()).toBe(false);
  });

  it("dissolves between two themes, and moves nothing between two places of one theme", () => {
    launch(CODE);
    const { start, made } = stubTransitions();
    project.setProjectCwd("~");
    expect(start).not.toHaveBeenCalled();
    project.setProjectCwd(WORK);
    expect(start).toHaveBeenCalledTimes(1);
    made[0].run();
    expect(light()).toBe(true);
  });

  it("wears his choice over the rule, and his change of it at once", () => {
    launch(WORK, { [PURDUE]: "dark" });
    expect(light()).toBe(false);
    choose(PURDUE, "light");
    expect(light()).toBe(true);
    project.setProjectCwd(CODE);
    expect(light()).toBe(false);
    choose(CODE_KEY, "light");
    expect(light()).toBe(true);
    // Another workspace's choice is not this window's business.
    choose(PURDUE, "dark");
    expect(light()).toBe(true);
  });

  it("keeps the theme boot.js painted until the record is read, then moves once", () => {
    schemes.read = false;
    root.classList.add("theme-light");
    launch(CODE);
    expect(light()).toBe(true);
    schemes.read = true;
    for (const listener of [...schemes.listeners]) listener();
    expect(light()).toBe(false);
  });

  it("keeps the theme it wears until a late catalog names the workspace, then moves once", () => {
    catalog = catalogOf([], false);
    launch(WORK);
    expect(light()).toBe(false);
    arrive(catalogOf(BOTH, false));
    expect(light()).toBe(true);
    expect(currentPlaceKind()).toBe("work");
  });

  it("takes the workspace the frame names in One Docket, not the rail's", () => {
    projectStore.setState(initialProjectState({ projectCwd: CODE, selectedProjectId: null }));
    stop = initPlaceScheme(true);
    showWorkspace(PURDUE);
    expect(light()).toBe(true);
    project.setProjectCwd(CODE);
    expect(light()).toBe(true);
    // Overview, a page and Chats name none: dark.
    showWorkspace(null);
    expect(light()).toBe(false);
  });

  it("keeps the theme in the window's address in step, so a reload paints this workspace's theme first", () => {
    window.history.replaceState(null, "", "/?scheme=dark");
    launch(CODE);
    project.setProjectCwd(WORK);
    expect(new URLSearchParams(window.location.search).get("scheme")).toBe("light");
    project.setProjectCwd(CODE);
    expect(new URLSearchParams(window.location.search).get("scheme")).toBe("dark");
  });

  it("writes no theme into an address that never had one (the web /ui, a first launch)", () => {
    launch(CODE);
    project.setProjectCwd(WORK);
    expect(window.location.search).toBe("");
    // The theme last worn serves the next load there.
    expect(localStorage.getItem("docket.placeScheme")).toBe("light");
  });

  it("does not change when Settings, the Inbox, the Outbox, Search or Notes opens over the place", () => {
    launch(WORK);
    expect(light()).toBe(true);
    const { start } = stubTransitions();
    for (const open of [() => shell.openSettings(), () => shell.openInbox(), () => shell.openOutbox(), () => shell.openNotes(), () => shell.openAccountsPage("stats")]) {
      open();
      expect(light()).toBe(true);
    }
    expect(start).not.toHaveBeenCalled();
    shell.closeSettings();
    shell.closeInbox();
    shell.closeOutbox();
    shell.closeNotes();
    shell.closeAccountsPage();
  });

  it("changes when a thread of another workspace is followed, and back", () => {
    launch(CODE);
    project.followSession({ cwd: WORK, projectId: null, workspaceId: "wWork", scope: "work" });
    expect(projectStore.getState().projectCwd).toBe(WORK);
    expect(light()).toBe(true);
    // A Work chat outside every workspace is in no workspace: dark.
    project.followSession({ cwd: "/anywhere", projectId: null, workspaceId: null, scope: "work" });
    expect(projectStore.getState().projectCwd).toBe(WORK_CHATS);
    expect(light()).toBe(false);
    project.followSession({ cwd: WORK, projectId: null, workspaceId: "wWork", scope: "work" });
    project.followSession({ cwd: CODE, projectId: null, workspaceId: "wCode" });
    expect(light()).toBe(false);
  });

  it("follows the system when the workspace's choice is System", () => {
    let systemLight = false;
    const listeners = new Set<() => void>();
    Object.defineProperty(window, "matchMedia", {
      value: (query: string) => ({
        get matches() {
          return query.includes("prefers-color-scheme: light") && systemLight;
        },
        addEventListener: (_: string, cb: () => void) => listeners.add(cb),
        removeEventListener: (_: string, cb: () => void) => listeners.delete(cb),
      }),
      configurable: true,
    });
    launch(CODE, { [CODE_KEY]: "system" });
    expect(light()).toBe(false);
    systemLight = true;
    for (const cb of listeners) cb();
    expect(light()).toBe(true);
    Reflect.deleteProperty(window, "matchMedia");
  });

  it("tells main the theme on every change, and says nothing on a page with no main", () => {
    const setAppearance = vi.fn();
    Object.defineProperty(window, "api", { value: { win: { setAppearance } }, configurable: true });
    launch(CODE);
    expect(setAppearance).toHaveBeenLastCalledWith({ scheme: "dark" });
    project.setProjectCwd(WORK);
    expect(setAppearance).toHaveBeenLastCalledWith({ scheme: "light" });
    Reflect.deleteProperty(window, "api");
    expect(() => project.setProjectCwd(CODE)).not.toThrow();
  });
});

describe("the dissolve", () => {
  const css = readFileSync(join(__dirname, "../index.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

  it("is one cross-fade of the window's picture, the group timed with it, on the dissolve's tokens", () => {
    const rule = /html\.place-dissolve::view-transition-group\(root\),\s*html\.place-dissolve::view-transition-old\(root\),\s*html\.place-dissolve::view-transition-new\(root\) \{([^}]*)\}/.exec(css);
    expect(rule?.[1].replace(/\s+/g, " ").trim()).toBe("animation-duration: var(--dur-dissolve); animation-timing-function: var(--ease-dissolve);");
    expect(css).toMatch(/--dur-dissolve: var\(--dur-slow\);/);
    expect(css).toMatch(/--ease-dissolve: ease;/);
  });

  it("takes no input, and holds no element's transition off by a rule", () => {
    expect(css).toMatch(/html\.place-dissolve::view-transition \{\s*pointer-events: none;\s*\}/);
    expect(css).not.toMatch(/transition: none !important/);
  });

  it("belongs to a theme change alone: no other view transition takes its timing", () => {
    expect(css.match(/::view-transition/g)).toHaveLength(4);
    expect(css).not.toMatch(/(?<!place-dissolve)::view-transition/);
  });
});

describe("settleColours", () => {
  type Fake = { transitionProperty?: string; playState: string; finish: () => void };
  const fake = (transitionProperty: string | undefined, playState = "running"): Fake => ({ transitionProperty, playState, finish: vi.fn() });
  const stubAnimations = (list: Fake[]): void => {
    Object.defineProperty(document, "getAnimations", { value: () => list, configurable: true });
  };
  afterEach(() => Reflect.deleteProperty(document, "getAnimations"));

  it("finishes every colour transition, the custom properties included", () => {
    const colours = ["color", "background-color", "border-top-color", "outline-color", "caret-color", "text-decoration-color", "fill", "stroke", "box-shadow", "text-shadow", "--background"].map((p) => fake(p));
    stubAnimations(colours);
    expect(settleColours()).toBe(colours.length);
    for (const each of colours) expect(each.finish).toHaveBeenCalledTimes(1);
  });

  it("leaves opacity, transform and size transitions and keyframe animations alone, and reads no play state (it flushes style)", () => {
    const others = [fake("opacity"), fake("transform"), fake("height"), fake("grid-template-rows"), fake(undefined)];
    for (const each of others) Object.defineProperty(each, "playState", { get: () => { throw new Error("read"); } });
    stubAnimations(others);
    expect(settleColours()).toBe(0);
    for (const each of others) expect(each.finish).not.toHaveBeenCalled();
  });

  it("runs with the flip, inside the dissolve's change, and on each frame while it runs", async () => {
    const { made } = stubTransitions();
    const late = fake("background-color");
    const reveal = fake("opacity");
    stubAnimations([late, reveal]);
    changeScheme("light");
    // The frame loop has run before the change (the stubbed frame is at once): the flip settles too.
    made[0].run();
    expect(late.finish).toHaveBeenCalled();
    expect(reveal.finish).not.toHaveBeenCalled();
    made[0].finish();
    await Promise.resolve();
    await Promise.resolve();
  });

  it("scans for late colours on the first frames of a dissolve only: each scan forces a style pass", () => {
    const { made } = stubTransitions();
    const frames: FrameRequestCallback[] = [];
    vi.mocked(window.requestAnimationFrame).mockImplementation((cb) => (frames.push(cb), frames.length));
    let scans = 0;
    Object.defineProperty(document, "getAnimations", { value: () => (scans++, []), configurable: true });
    changeScheme("light");
    made[0].run();
    const before = scans;
    for (let i = 0; i < 20 && frames.length; i++) frames.shift()!(0);
    expect(scans - before).toBe(SETTLE_FRAMES);
  });

  it("settles a plain flip too", () => {
    Reflect.deleteProperty(document, "startViewTransition");
    const colour = fake("color");
    stubAnimations([colour]);
    changeScheme("light");
    expect(light()).toBe(true);
    expect(colour.finish).toHaveBeenCalled();
  });
});

describe("changePlace", () => {
  // Its module loads off the first paint, asked for as placeScheme loads.
  beforeAll(() => placeChangeReady);
  /** A transition stub that also answers `updateCallbackDone`, as the browser does. */
  function stubPlaceTransitions() {
    const made: { run: () => void; finish: () => void; skipped: boolean; skip: () => void }[] = [];
    const start = vi.fn((callback: () => void) => {
      let settle!: () => void;
      let refuse!: (reason: unknown) => void;
      const finished = new Promise<void>((resolve) => (settle = resolve));
      const updateCallbackDone = new Promise<void>((_resolve, reject) => (refuse = reject));
      updateCallbackDone.catch(() => {});
      const entry = { run: callback, finish: settle, skipped: false, skip: () => refuse(new Error("skipped")) };
      made.push(entry);
      return { finished, updateCallbackDone, skipTransition: () => void (entry.skipped = true) };
    });
    Object.defineProperty(document, "startViewTransition", { value: start, configurable: true });
    return { start, made };
  }
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 4; i++) await Promise.resolve();
  };
  let clock = 1_000;
  beforeEach(() => {
    clock += 10_000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
  });

  it("takes the old picture first, then lands the place and its theme together inside the callback, telling the window once", async () => {
    launch(CODE);
    const { start, made } = stubPlaceTransitions();
    const heard = vi.fn();
    window.addEventListener(SCHEME_CHANGE_EVENT, heard);
    const run = vi.fn(() => project.setProjectCwd(WORK));
    changePlace("light", run);
    expect(start).toHaveBeenCalledTimes(1);
    // The old picture: nothing written, nothing told.
    expect(run).not.toHaveBeenCalled();
    expect(light()).toBe(false);
    expect(root.classList.contains("place-dissolve")).toBe(true);
    made[0].run();
    expect(run).toHaveBeenCalledTimes(1);
    expect(light()).toBe(true);
    expect(currentPlaceKind()).toBe("work");
    // The place carried the theme: no second dissolve was started for it.
    expect(start).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenCalledTimes(1);
    made[0].finish();
    await flush();
    expect(root.classList.contains("place-dissolve")).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
    // His window's own numbers: the change of theme is stamped for the stall log (its module loaded off the first paint).
    await vi.waitFor(() => expect(stamped.at(-1)).toEqual(["dark", "light"]));
    window.removeEventListener(SCHEME_CHANGE_EVENT, heard);
  });

  it("is made at once to a place of the theme worn, and to one not yet known", () => {
    launch(CODE, { [PURDUE]: "dark" });
    const { start } = stubPlaceTransitions();
    const run = vi.fn(() => project.setProjectCwd(WORK));
    changePlace("dark", run);
    expect(run).toHaveBeenCalledTimes(1);
    changePlace(null, () => project.setProjectCwd(CODE));
    expect(start).not.toHaveBeenCalled();
  });

  it("makes a second change of theme within QUICK_MS at once, its theme flipped at once with no dissolve", async () => {
    launch(CODE);
    const { start, made } = stubPlaceTransitions();
    changePlace("light", () => project.setProjectCwd(WORK));
    made[0].run();
    clock += QUICK_MS - 50;
    const back = vi.fn(() => project.setProjectCwd(CODE));
    changePlace("dark", back);
    expect(back).toHaveBeenCalledTimes(1);
    expect(light()).toBe(false);
    expect(start).toHaveBeenCalledTimes(1);
    made[0].finish();
    await flush();
    expect(light()).toBe(false);
    expect(root.classList.contains("place-dissolve")).toBe(false);
  });

  it("runs a change whose picture is still being taken before the next, so the writes land in his order", async () => {
    launch(CODE);
    const { made } = stubPlaceTransitions();
    const order: string[] = [];
    changePlace("light", () => {
      order.push("work");
      project.setProjectCwd(WORK);
    });
    clock += QUICK_MS - 50;
    changePlace("dark", () => {
      order.push("code");
      project.setProjectCwd(CODE);
    });
    // The browser runs the first callback late: it does nothing a second time.
    made[0].run();
    expect(order).toEqual(["work", "code"]);
    expect(light()).toBe(false);
    expect(currentPlaceKind()).toBe("code");
    made[0].finish();
    await flush();
  });

  it("runs the writes once and wears the place's theme when the browser skips before the callback", async () => {
    launch(CODE);
    const { made } = stubPlaceTransitions();
    const run = vi.fn(() => project.setProjectCwd(WORK));
    changePlace("light", run);
    made[0].skip();
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
    expect(light()).toBe(true);
    made[0].finish();
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("repairs the theme from the stores when the writes throw after a partial write", async () => {
    launch(CODE);
    const { made } = stubPlaceTransitions();
    changePlace("light", () => {
      project.setProjectCwd(WORK);
      throw new Error("half way");
    });
    expect(() => made[0].run()).toThrow("half way");
    made[0].skip();
    made[0].finish();
    await flush();
    expect(currentPlaceKind()).toBe("work");
    expect(light()).toBe(true);
    expect(root.classList.contains("place-dissolve")).toBe(false);
  });

  it("is made at once in a hidden window and when the page refuses the transition", () => {
    launch(CODE);
    const { start } = stubPlaceTransitions();
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    changePlace("light", () => project.setProjectCwd(WORK));
    expect(light()).toBe(true);
    expect(start).not.toHaveBeenCalled();
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    Object.defineProperty(document, "startViewTransition", { value: () => { throw new Error("refused"); }, configurable: true });
    clock += 10_000;
    changePlace("dark", () => project.setProjectCwd(CODE));
    expect(light()).toBe(false);
    expect(root.classList.contains("place-dissolve")).toBe(false);
  });

  it("rides the outer change's picture for a door called inside another's writes (Back's restore entering a job)", async () => {
    launch(CODE);
    const { start, made } = stubPlaceTransitions();
    const order: string[] = [];
    changePlace("light", () => {
      order.push("outer");
      changePlace("light", () => {
        order.push("inner");
        project.setProjectCwd(WORK);
      });
      order.push("view");
    });
    made[0].run();
    expect(order).toEqual(["outer", "inner", "view"]);
    expect(start).toHaveBeenCalledTimes(1);
    expect(made[0].skipped).toBe(false);
    expect(light()).toBe(true);
    made[0].finish();
    await flush();
  });

  it("plays no dissolve when its writes turn no theme, and leaves the next change free to dissolve", async () => {
    launch(CODE);
    const { start, made } = stubPlaceTransitions();
    // The door thought it went to Work; its writes stayed on code (he was already there, say).
    changePlace("light", () => project.setProjectCwd(CODE));
    made[0].run();
    expect(made[0].skipped).toBe(true);
    expect(light()).toBe(false);
    made[0].finish();
    await flush();
    clock += 50;
    changePlace("light", () => project.setProjectCwd(WORK));
    expect(start).toHaveBeenCalledTimes(2);
    made[1].run();
    expect(made[1].skipped).toBe(false);
    made[1].finish();
    await flush();
  });

  it("reads style once in its callback, after the writes, never inside them", async () => {
    launch(CODE);
    const { made } = stubPlaceTransitions();
    const reads = vi.spyOn(window, "getComputedStyle");
    let duringWrites = -1;
    changePlace("light", () => {
      project.setProjectCwd(WORK);
      duringWrites = reads.mock.calls.length;
    });
    reads.mockClear();
    made[0].run();
    expect(duringWrites).toBe(0);
    expect(reads).toHaveBeenCalledTimes(1);
    made[0].finish();
    await flush();
  });

  it("is made at once in a window of more than DISSOLVE_MAX_ELEMENTS elements, its theme flipped with it", async () => {
    const { DISSOLVE_MAX_ELEMENTS } = await import("./placeChange");
    launch(CODE);
    const { start } = stubPlaceTransitions();
    const pad = document.createElement("div");
    pad.innerHTML = "<i></i>".repeat(DISSOLVE_MAX_ELEMENTS + 1);
    document.body.append(pad);
    try {
      changePlace("light", () => project.setProjectCwd(WORK));
      expect(start).not.toHaveBeenCalled();
      expect(light()).toBe(true);
    } finally {
      pad.remove();
    }
  });

  it("tells main once a change", () => {
    const setAppearance = vi.fn();
    Object.defineProperty(window, "api", { value: { win: { setAppearance } }, configurable: true });
    launch(CODE);
    const { made } = stubPlaceTransitions();
    setAppearance.mockClear();
    changePlace("light", () => project.setProjectCwd(WORK));
    made[0].run();
    expect(setAppearance).toHaveBeenCalledTimes(1);
    expect(setAppearance).toHaveBeenLastCalledWith({ scheme: "light" });
  });
});

describe("the pressed row through a dissolve", () => {
  beforeAll(() => placeChangeReady);
  it("keeps its hover look until the dissolve ends or the pointer moves", async () => {
    launch(CODE);
    const row = document.createElement("div");
    row.setAttribute("data-rail-row", "");
    const button = document.createElement("button");
    row.append(button);
    document.body.append(row);
    const realQuery = document.querySelectorAll.bind(document);
    vi.spyOn(document, "querySelectorAll").mockImplementation(((selector: string) => (selector === ":hover" ? [document.documentElement, document.body, row, button] : realQuery(selector))) as typeof document.querySelectorAll);
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => (finish = resolve));
    let callback!: () => void;
    Object.defineProperty(document, "startViewTransition", { value: (cb: () => void) => ((callback = cb), { finished, skipTransition: () => {} }), configurable: true });
    vi.spyOn(performance, "now").mockReturnValue(1e9);
    changePlace("light", () => project.setProjectCwd(WORK));
    expect(row.hasAttribute("data-hover-held")).toBe(true);
    callback();
    expect(row.hasAttribute("data-hover-held")).toBe(true);
    finish();
    for (let i = 0; i < 4; i++) await Promise.resolve();
    expect(row.hasAttribute("data-hover-held")).toBe(false);
    // A pointer move lets go at once.
    row.setAttribute("data-hover-held", "");
    row.remove();
  });

  it("is held by index.css on the reveal's own marks", () => {
    const css = readFileSync(join(__dirname, "../index.css"), "utf8");
    expect(css).toMatch(/\[data-hover-held\] \.hover-reveal \{\s*opacity: 1;\s*pointer-events: auto;\s*\}/);
    expect(css).toMatch(/\[data-hover-held\] \.hover-yield \{\s*opacity: 0;\s*\}/);
  });
});

describe("changePlace before its module lands", () => {
  it("makes the writes at once, the theme following as it always did", async () => {
    vi.resetModules();
    vi.doMock("./placeChange", () => new Promise(() => {}));
    const fresh = await import("./placeScheme");
    const run = vi.fn();
    fresh.changePlace("light", run);
    expect(run).toHaveBeenCalledTimes(1);
    vi.doUnmock("./placeChange");
  });
});
