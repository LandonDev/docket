import { flushSync } from "react-dom";
import { projectStore } from "../stores/project";
import {
  isLightScheme,
  isThemeKey,
  loadPlaceKind,
  loadThemePreference,
  resolveColorScheme,
  savePlaceKind,
  SCHEME_CHANGE_EVENT,
  systemQuery,
  type ColorScheme,
  type PlaceKind,
} from "./appearance";
import { WORK_CHATS, workspaceByPath, workspaceStore, type WorkspaceCatalog } from "./tcserver/workspaces";
import { reducedMotion } from "./motion";

/**
 * A window wears the theme of the place selected in its rail
 * (docs/DESIGN.md "Appearance by place"): a code workspace and Chats take
 * Code's theme, a Work workspace and Work Chats take Work's. A page opened
 * over a place (Settings, Inbox, Outbox, Search) moves no place, so it
 * changes nothing here. First-paint code: it knows a Work workspace only by
 * the `kind` on its row.
 */

/** The kind of the place at `projectCwd`, or null while the catalog cannot
 *  say yet: the window then keeps the theme it wears. */
export function placeKind(projectCwd: string, catalog: Pick<WorkspaceCatalog, "loaded" | "workspaces">): PlaceKind | null {
  if (projectCwd === WORK_CHATS) return "work";
  if (projectCwd === "~") return "code";
  const workspace = workspaceByPath(catalog.workspaces, projectCwd);
  if (workspace) return workspace.kind === "work" ? "work" : "code";
  // A folder no row names is taken for a code folder once the catalog has loaded. (It is loaded
  // from its first host's answer: a Work workspace on a host that has not answered and left no row
  // in the launch mirror is judged code until its row arrives.)
  return catalog.loaded ? "code" : null;
}

let kind: PlaceKind = "code";
/** The theme the last change asked for: what every flip sets, so one that runs late (a skipped dissolve's) cannot undo a newer one. */
let wanted: ColorScheme | null = null;
let dissolve: { skipTransition(): void } | null = null;
/** The change of place whose callback is running: its theme flips at once, inside it. */
let carrying: object | null = null;
/** A change of place whose picture is taken and whose writes are still to run. */
let pending: (() => void) | null = null;
/** When the window last changed kind: a second change within `QUICK_MS` is made at once. */
let lastKindChange = -Infinity;
/** Quick changes do not animate: a held key or quick presses never queue dissolves. */
export const QUICK_MS = 300;
/** How many times the class has turned: a change of place whose writes turned none plays no dissolve. */
let flips = 0;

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


/** Main keeps the window's theme and kind with its geometry: the next launch
 *  opens with that backing colour and that class (src/main/windows.ts). The
 *  web /ui has no main to tell. */
function tellMain(scheme: ColorScheme): void {
  (window as { api?: { win?: { setAppearance?: (appearance: { scheme: ColorScheme; kind: PlaceKind }) => void } } }).api?.win?.setAppearance?.({ scheme, kind });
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
function flipTo(root: HTMLElement): void {
  const light = wanted === "light";
  if (root.classList.contains("theme-light") === light) return;
  flips++;
  root.classList.toggle("theme-light", light);
  window.dispatchEvent(new CustomEvent<ColorScheme>(SCHEME_CHANGE_EVENT, { detail: light ? "light" : "dark" }));
  void getComputedStyle(root).opacity;
  settleColours();
}

/** Each frame of a dissolve settles what an effect moved late, for the dissolve's length (a cap, should `finished` never come). */
function settleWhile(transition: object): void {
  let frames = 0;
  const tick = (): void => {
    if (dissolve !== transition || ++frames > 90) return;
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
  if (carrying) {
    // A change of place carries the theme in its own picture (`changePlace`): the class flips here, at once.
    if (dissolve && dissolve !== carrying) {
      dissolve.skipTransition();
      dissolve = null;
    }
    flipTo(document.documentElement);
    return;
  }
  // A dissolve under way has yet to set its class: it will set this one instead.
  if (!dissolve && isLightScheme() === (next === "light")) return;
  const root = document.documentElement;
  const flip = (): void => flipTo(root);
  dissolve?.skipTransition();
  dissolve = null;
  const start = instant || document.hidden || reducedMotion() ? undefined : document.startViewTransition?.bind(document);
  if (start) {
    try {
      root.classList.add("place-dissolve");
      const transition = start(flip);
      dissolve = transition;
      settleWhile(transition);
      const done = (): void => {
        // A later change owns the class by now if this one was skipped.
        if (dissolve === transition) {
          dissolve = null;
          flip();
        }
        if (!dissolve) root.classList.remove("place-dissolve");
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
    if (!dissolve) settleColours();
  });
}

type PlaceTransition = {
  skipTransition(): void;
  finished: Promise<void>;
  updateCallbackDone?: Promise<void>;
  ready?: Promise<void>;
};

/**
 * Change the place: `run` makes the door's writes (the workspace, the tab, the
 * view). Where the new place's theme differs from the one worn, the window's
 * last picture is taken first and `run` lands inside the view transition's
 * callback, in one React commit (`flushSync`), with the theme's class flipped
 * there too (`changeScheme` sees `carrying`): one dissolve from the old place
 * in its theme to the new place in its own, never half of either. Made at once,
 * with no dissolve: a place of the theme worn, a kind not yet known, a hidden
 * window, reduced motion, no view transitions, and a second change of kind
 * within `QUICK_MS`. A change under way is run to its end first, so writes land
 * in the order he pressed. `run` runs once whatever the browser does; a throw or
 * a skip repairs the theme from the place the stores name.
 */
export function changePlace(target: PlaceKind | null, run: () => void): void {
  // A door inside another's writes (Back's restore entering a job) rides the outer change's one picture.
  if (carrying) return run();
  pending?.();
  const wear = target ? resolveColorScheme(loadThemePreference(target)) : null;
  const differs = wear !== null && isLightScheme() !== (wear === "light");
  const now = performance.now();
  const quick = now - lastKindChange < QUICK_MS;
  if (differs && target) {
    lastKindChange = now;
    // His own window's numbers: a `place-switch` line in the stall log for each change of kind (scripts/perf/stall-report.ts),
    // its module off the first paint (the idle warm loads it).
    const from = kind;
    void import("./placeSwitchStamp").then((m) => m.stampPlaceSwitch(from, target, now), () => {});
  }
  const start = !differs || quick || document.hidden || reducedMotion() ? undefined : document.startViewTransition?.bind(document);
  if (!start) {
    // At once: where the kind changes, its theme flips at once too, with no dissolve of its own.
    const token = {};
    if (differs) carrying = token;
    try {
      run();
    } finally {
      if (carrying === token) carrying = null;
    }
    return;
  }
  const root = document.documentElement;
  let ran = false;
  let transition: PlaceTransition | null = null;
  const once = (): void => {
    if (ran) return;
    ran = true;
    if (pending === once) pending = null;
    const token = transition ?? {};
    carrying = token;
    try {
      flushSync(run);
    } finally {
      if (carrying === token) carrying = null;
    }
  };
  const repair = (): void => {
    once();
    applyPlaceScheme(true);
  };
  dissolve?.skipTransition();
  dissolve = null;
  root.classList.add("place-dissolve");
  const held = holdHover();
  try {
    transition = start(() => {
      const before = flips;
      once();
      void getComputedStyle(root).opacity;
      settleColours();
      // The writes turned no theme (he was in the place already, or the door misjudged it): no dissolve plays, and
      // the next real change is not taken for a quick one.
      if (flips === before) {
        // Unless a later door has marked its own change meanwhile.
        if (lastKindChange === now) lastKindChange = -Infinity;
        transition?.skipTransition();
      }
    }) as PlaceTransition;
  } catch {
    root.classList.remove("place-dissolve");
    held();
    repair();
    return;
  }
  pending = once;
  dissolve = transition;
  settleWhile(transition);
  const placed = transition;
  // A press during the dissolve ends it, and lands on the row under it (lib/pressThrough.ts, off the first paint).
  void import("./pressThrough").then((m) => m.pressThrough(placed, () => dissolve === placed), () => {});
  // A rejection is a skip, not an error: the writes still run, and the theme follows the place.
  placed.updateCallbackDone?.catch(repair);
  placed.ready?.catch(() => {});
  const done = (): void => {
    if (!ran) repair();
    held();
    if (dissolve === placed) dissolve = null;
    if (!dissolve) root.classList.remove("place-dissolve");
  };
  placed.finished.then(done, done);
}

/** The row under the pointer keeps its hover look while the window dissolves (index.css `[data-hover-held]`), until
 *  the dissolve ends or the pointer moves. Answers its release. */
function holdHover(): () => void {
  const hovered = document.querySelectorAll(":hover");
  const row = hovered[hovered.length - 1]?.closest("[data-rail-row], [class*='group/']");
  if (!row) return () => {};
  row.setAttribute("data-hover-held", "");
  const release = (): void => {
    row.removeAttribute("data-hover-held");
    window.removeEventListener("pointermove", release, true);
  };
  window.addEventListener("pointermove", release, true);
  return release;
}

/** Wear the theme chosen for the place the window is on: after a setting
 *  changes, here or in another window, or the system turns over. */
export function applyPlaceScheme(instant = false): void {
  changeScheme(resolveColorScheme(loadThemePreference(kind)), instant);
}

function moveTo(next: PlaceKind): void {
  if (next === kind) return;
  kind = next;
  savePlaceKind(next);
  for (const listener of kindListeners) listener();
  // The window's address names its kind for boot.js: kept in step, so a reload paints this place's theme first.
  try {
    const here = new URL(window.location.href);
    if (here.searchParams.has("place")) {
      here.searchParams.set("place", next);
      window.history.replaceState(window.history.state, "", here);
    }
  } catch {
    // An address that cannot be rewritten: the saved kind still serves the next load.
  }
  applyPlaceScheme();
}

/** Follow the rail: the project store names the place, the workspace catalog
 *  its kind, and either can be the late one. The stores call back before
 *  React commits, so a place and its theme land in one frame. */
export function watchPlace(): () => void {
  const follow = (): void => {
    const next = placeKind(projectStore.getState().projectCwd, workspaceStore.getSnapshot());
    if (next) moveTo(next);
  };
  const offProject = projectStore.subscribe(follow);
  const offCatalog = workspaceStore.subscribe(follow);
  follow();
  return () => {
    offProject();
    offCatalog();
  };
}

/** At launch: the kind boot.js read, its theme (already on the page, so
 *  nothing moves), then the rail, the system's setting and other windows'
 *  changes to a setting. */
export function initPlaceScheme(): () => void {
  kind = loadPlaceKind();
  const next = resolveColorScheme(loadThemePreference(kind));
  // What is mounted already hears the theme once, as it always has, whether or not the class moves.
  if (isLightScheme() === (next === "light")) window.dispatchEvent(new CustomEvent<ColorScheme>(SCHEME_CHANGE_EVENT, { detail: next }));
  changeScheme(next, true);
  const offPlace = watchPlace();
  const onSystem = (): void => applyPlaceScheme();
  const onStorage = (event: StorageEvent): void => {
    if (event.key === null || isThemeKey(event.key)) applyPlaceScheme();
  };
  const query = systemQuery();
  query?.addEventListener("change", onSystem);
  window.addEventListener("storage", onStorage);
  return () => {
    offPlace();
    query?.removeEventListener("change", onSystem);
    window.removeEventListener("storage", onStorage);
    dissolve = null;
  };
}
