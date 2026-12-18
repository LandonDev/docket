import { onWorkspacePolicy, workspacePolicy } from "./workspacePolicy";
import { projectStore } from "../stores/project";
import {
  isLightScheme,
  loadPlaceKind,
  resolveColorScheme,
  savePlaceKind,
  saveWornScheme,
  SCHEME_CHANGE_EVENT,
  systemQuery,
  type ColorScheme,
  type PlaceKind,
} from "./appearance";
import { WORK_CHATS, workspaceByPath, workspaceStore, type WorkspaceCatalog } from "./tcserver/workspaces";
import { reducedMotion } from "./motion";
import { followWorkspaceSchemes, onWorkspaceSchemes, workspaceChoice, workspaceKeyOf } from "./workspaceScheme";

/**
 * A window wears the light or dark of the workspace it shows
 * (lib/workspaceScheme.ts): its own choice, else the rule's default; a place
 * in no workspace (Chats, a page of no workspace) is dark. In Classic the
 * rail names the workspace (`watchPlace`); in One Docket the frame does
 * (`showWorkspace`). A page opened over a place in Classic (Settings, Inbox,
 * Outbox, Search) moves no place, so it changes nothing here. The kind of
 * place (code or Work) is still followed for Away.
 */

/** The kind of the place at `projectCwd`, or null while the catalog cannot
 *  say yet: the window then keeps the theme it wears. */
export function placeKind(projectCwd: string, catalog: Pick<WorkspaceCatalog, "loaded" | "workspaces">): PlaceKind | null {
  if (projectCwd === WORK_CHATS) return "work";
  if (projectCwd === "~") return "code";
  const workspace = workspaceByPath(catalog.workspaces, projectCwd);
  if (workspace) return workspace.kind === "work" || workspacePolicy()?.job(workspace) ? "work" : "code";
  // A folder no row names is taken for a code folder once the catalog has loaded. (It is loaded
  // from its first host's answer: a Work workspace on a host that has not answered and left no row
  // in the launch mirror is judged code until its row arrives.)
  return catalog.loaded ? "code" : null;
}

/** The workspace key at `projectCwd`: null for a place in no workspace, undefined while the catalog or the host's id cannot say yet. */
export function placeKey(projectCwd: string, catalog: Pick<WorkspaceCatalog, "loaded" | "workspaces">): string | null | undefined {
  if (projectCwd === WORK_CHATS || projectCwd === "~") return null;
  const workspace = workspaceByPath(catalog.workspaces, projectCwd);
  if (workspace) return workspaceKeyOf(workspace) ?? undefined;
  return catalog.loaded ? null : undefined;
}

/** The theme a workspace wears, or null while it cannot be known (the window keeps what it wears). */
export function schemeOf(key: string | null | undefined): ColorScheme | null {
  const choice = key === undefined ? undefined : workspaceChoice(key);
  return choice === undefined ? null : resolveColorScheme(choice);
}

/** The theme of the place at `projectCwd`, for a door's `changePlace`. */
export const schemeAt = (projectCwd: string, catalog: Pick<WorkspaceCatalog, "loaded" | "workspaces">): ColorScheme | null =>
  schemeOf(placeKey(projectCwd, catalog));

let kind: PlaceKind = "code";
/** The key of the workspace on screen: null for none, undefined before it is known. */
let shown: string | null | undefined;
/** The frame names the workspace on screen (One Docket), not the rail. */
let framed = false;
/** The theme the last change asked for: what every flip sets, so one that runs late (a skipped dissolve's) cannot undo a newer one. */
let wanted: ColorScheme | null = null;
/**
 * What a theme change and a change of place share (lib/placeChange.ts holds the change of place, off the first paint):
 * the dissolve running; the change of place whose callback is running (its theme flips at once, inside it); one whose
 * picture is taken and whose writes are still to run; when the window last changed kind (a second change within
 * `QUICK_MS` is made at once); how many times the class has turned (a change whose writes turned none plays no dissolve).
 */
export const placeState: {
  dissolve: { skipTransition(): void } | null;
  carrying: object | null;
  pending: (() => void) | null;
  lastKindChange: number;
  flips: number;
} = { dissolve: null, carrying: null, pending: null, lastKindChange: -Infinity, flips: 0 };
/** Quick changes do not animate: a held key or quick presses never queue dissolves. */
export const QUICK_MS = 300;

/** The kind of place this window is on. */
export const currentPlaceKind = (): PlaceKind => kind;

const kindListeners = new Set<() => void>();
/** Hear each move to another kind of place (the rail's Away row reads it). */
export function onPlaceKind(listener: () => void): () => void {
  kindListeners.add(listener);
  return () => {
    kindListeners.delete(listener);
  };
}


/** Main keeps the window's theme with its geometry: the next launch opens
 *  with that backing colour and that class (src/main/windows.ts). The web
 *  /ui has no main to tell; it and a new window read the theme last worn. */
function tellMain(scheme: ColorScheme): void {
  saveWornScheme(scheme);
  (window as { api?: { win?: { setAppearance?: (appearance: { scheme: ColorScheme }) => void } } }).api?.win?.setAppearance?.({ scheme });
  // The window's address names its theme for boot.js: kept in step, so a reload paints it first.
  try {
    const here = new URL(window.location.href);
    if (here.searchParams.has("scheme") && here.searchParams.get("scheme") !== scheme) {
      here.searchParams.set("scheme", scheme);
      window.history.replaceState(window.history.state, "", here);
    }
  } catch {
    // An address that cannot be rewritten: the saved theme still serves the next load.
  }
}

/** A colour a theme flip moves: every `*-color`, the shadows, an SVG's
 *  fill and stroke, and the custom properties the tokens are. */
const COLOUR = /(?:^|-)color$|shadow$|^fill$|^stroke$|^--/;

/**
 * Finish the colour transitions under way, so no colour animates on its own
 * (it smears): a theme flip starts one on every element whose colour has a
 * transition. Opacity, transform and size transitions run on. In place of a
 * rule that held every transition off for the dissolve's length, which
 * restyled the whole window as it went on and again as it came off. Returns
 * how many it finished.
 */
export function settleColours(): number {
  if (typeof document.getAnimations !== "function") return 0;
  let settled = 0;
  for (const animation of document.getAnimations()) {
    const property = (animation as { transitionProperty?: string }).transitionProperty;
    // No `playState` read: on a CSS transition it flushes style, a whole restyle a transition.
    if (property === undefined || !COLOUR.test(property)) continue;
    animation.finish();
    settled++;
  }
  return settled;
}

/** Set the class to the theme last asked for, tell the window, and settle: one style read makes the flip's
 *  transitions, which are then finished. */
function flipTo(root: HTMLElement, settle = true): void {
  const light = wanted === "light";
  if (root.classList.contains("theme-light") === light) return;
  placeState.flips++;
  root.classList.toggle("theme-light", light);
  window.dispatchEvent(new CustomEvent<ColorScheme>(SCHEME_CHANGE_EVENT, { detail: light ? "light" : "dark" }));
  if (!settle) return;
  void getComputedStyle(root).opacity;
  settleColours();
}

/** How many frames after a flip its late colour transitions are settled. */
export const SETTLE_FRAMES = 3;

/** The first `SETTLE_FRAMES` frames of a dissolve settle what an effect moved late. */
export function settleWhile(transition: object): void {
  let frames = 0;
  const tick = (): void => {
    // The first frames only: an effect's late colour comes within a frame or two of the flip, and each scan of the
    // document's animations forces a style pass, which on a heavy place slowed every frame of the dissolve.
    if (placeState.dissolve !== transition || ++frames > SETTLE_FRAMES) return;
    settleColours();
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/**
 * The one function that sets the theme's class. Where the theme differs it
 * dissolves in: the class changes inside a view transition, so the window's
 * last picture fades into the new theme over `--dur-dissolve` (index.css).
 * The flip, one style read and `settleColours()` run together, and again on
 * each frame of the dissolve for a colour an effect moves late. With no view
 * transitions, in a hidden window, under reduced motion or when `instant`,
 * the class is set at once. A second change during a dissolve skips the
 * first. The class is right whatever the dissolve does.
 */
export function changeScheme(next: ColorScheme, instant = false): void {
  tellMain(next);
  wanted = next;
  if (placeState.carrying) {
    // A change of place carries the theme in its own picture (`changePlace`): the class flips here, at once.
    if (placeState.dissolve && placeState.dissolve !== placeState.carrying) {
      placeState.dissolve.skipTransition();
      placeState.dissolve = null;
    }
    // No style read here: React has not committed the new place yet; the callback reads once, after it.
    flipTo(document.documentElement, false);
    return;
  }
  // A dissolve under way has yet to set its class: it will set this one instead.
  if (!placeState.dissolve && isLightScheme() === (next === "light")) return;
  const root = document.documentElement;
  const flip = (): void => flipTo(root);
  placeState.dissolve?.skipTransition();
  placeState.dissolve = null;
  const start = instant || document.hidden || reducedMotion() ? undefined : document.startViewTransition?.bind(document);
  if (start) {
    try {
      root.classList.add("place-dissolve");
      const transition = start(flip);
      placeState.dissolve = transition;
      settleWhile(transition);
      const done = (): void => {
        // A later change owns the class by now if this one was skipped.
        if (placeState.dissolve === transition) {
          placeState.dissolve = null;
          flip();
        }
        if (!placeState.dissolve) root.classList.remove("place-dissolve");
      };
      transition.finished.then(done, done);
      return;
    } catch {
      // The page refused a transition: the plain flip below.
    }
  }
  root.classList.remove("place-dissolve");
  flip();
  // A colour an effect moves on the next frame is settled too.
  requestAnimationFrame(() => {
    if (!placeState.dissolve) settleColours();
  });
}

let placeChange: ((target: ColorScheme | null, run: () => void) => void) | null = null;

/**
 * Change the place: `run` makes the door's writes. Where the new place's theme differs, they land inside one
 * dissolve with the theme (lib/placeChange.ts, its module off the first paint and asked for as this one loads).
 * Before it lands, in a launch's first moments, the writes are made at once and the theme follows as it always did.
 */
export function changePlace(target: ColorScheme | null, run: () => void): void {
  if (placeChange) return placeChange(target, run);
  run();
}

/** The change of place's module, asked for as soon as this module loads. */
export const placeChangeReady: Promise<void> = import("./placeChange").then(
  (m) => void (placeChange = m.changePlace),
  () => {},
);

/** Wear the theme of the workspace on screen: after it changes, its choice
 *  changes here or on another computer, or the system turns over. */
export function applyPlaceScheme(instant = false): void {
  const next = schemeOf(shown);
  if (next) changeScheme(next, instant);
}

/** The frame names the workspace on screen: null for a place in no workspace. */
export function showWorkspace(key: string | null): void {
  if (key === shown) return;
  shown = key;
  applyPlaceScheme();
}

function moveTo(next: PlaceKind): void {
  if (next === kind) return;
  kind = next;
  savePlaceKind(next);
  for (const listener of kindListeners) listener();
}

/** Follow the rail: the project store names the place, the workspace catalog
 *  its kind and key, and either can be the late one. The stores call back
 *  before React commits, so a place and its theme land in one frame. */
export function watchPlace(): () => void {
  const follow = (): void => {
    const { projectCwd } = projectStore.getState();
    const catalog = workspaceStore.getSnapshot();
    const next = placeKind(projectCwd, catalog);
    if (next) moveTo(next);
    if (framed) return;
    const key = placeKey(projectCwd, catalog);
    if (key !== undefined) showWorkspace(key);
  };
  const offProject = projectStore.subscribe(follow);
  const offCatalog = workspaceStore.subscribe(follow);
  const offPolicy = onWorkspacePolicy(follow);
  // The host's id arrives after the catalog: a repo of no link is keyed by it.
  const offSchemes = onWorkspaceSchemes(() => {
    follow();
    applyPlaceScheme();
  });
  follow();
  return () => {
    offProject();
    offCatalog();
    offPolicy();
    offSchemes();
  };
}

/** At launch: the theme boot.js painted (so nothing moves), then the workspace
 *  on screen and its choice as the host answers, and the system's setting.
 *  `byFrame`: the frame, not the rail, names the workspace on screen. */
export function initPlaceScheme(byFrame = false): () => void {
  kind = loadPlaceKind();
  framed = byFrame;
  shown = undefined;
  const worn: ColorScheme = isLightScheme() ? "light" : "dark";
  // What is mounted already hears the theme once, as it always has.
  window.dispatchEvent(new CustomEvent<ColorScheme>(SCHEME_CHANGE_EVENT, { detail: worn }));
  changeScheme(worn, true);
  const offRecord = followWorkspaceSchemes();
  const offPlace = watchPlace();
  const onSystem = (): void => applyPlaceScheme();
  const query = systemQuery();
  query?.addEventListener("change", onSystem);
  return () => {
    offPlace();
    offRecord();
    query?.removeEventListener("change", onSystem);
    placeState.dissolve = null;
  };
}
