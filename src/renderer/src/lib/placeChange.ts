import { flushSync } from "react-dom";
import { isLightScheme, loadThemePreference, resolveColorScheme, type PlaceKind } from "./appearance";
import { reducedMotion } from "./motion";
import { applyPlaceScheme, currentPlaceKind, placeState, QUICK_MS, settleColours, settleWhile } from "./placeScheme";

/*
 * The change of place's one picture (docs/agents/appearance.md "One picture: `changePlace`"), off the first paint:
 * lib/placeScheme.ts holds the theme's class and the state both share, and calls this once it has loaded.
 */

/** Above this many elements a change of place is made at once: on the pair, going to a code place of 5,000 and
 *  15,000 elements settled 90 and 130 ms later with the dissolve than the old flip did (plan-WKqleZ88hQFM's Risks). */
export const DISSOLVE_MAX_ELEMENTS = 5_000;
const heavy = (): boolean => document.getElementsByTagName("*").length > DISSOLVE_MAX_ELEMENTS;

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
  if (placeState.carrying) return run();
  placeState.pending?.();
  const wear = target ? resolveColorScheme(loadThemePreference(target)) : null;
  const differs = wear !== null && isLightScheme() !== (wear === "light");
  const now = performance.now();
  const quick = now - placeState.lastKindChange < QUICK_MS;
  if (differs && target) {
    placeState.lastKindChange = now;
    // His own window's numbers: a `place-switch` line in the stall log for each change of kind (scripts/perf/stall-report.ts),
    // its module off the first paint (the idle warm loads it).
    const from = currentPlaceKind();
    void import("./placeSwitchStamp").then((m) => m.stampPlaceSwitch(from, target, now), () => {});
  }
  const start = !differs || quick || document.hidden || reducedMotion() || heavy() ? undefined : document.startViewTransition?.bind(document);
  if (!start) {
    // At once: where the kind changes, its theme flips at once too, with no dissolve of its own.
    const token = {};
    if (differs) placeState.carrying = token;
    try {
      run();
    } finally {
      if (placeState.carrying === token) placeState.carrying = null;
    }
    // One style read once React has committed the place (a click's updates flush before its microtasks), and the
    // colour transitions the flip started are finished.
    if (differs)
      queueMicrotask(() => {
        void getComputedStyle(document.documentElement).opacity;
        settleColours();
      });
    return;
  }
  const root = document.documentElement;
  let ran = false;
  let transition: PlaceTransition | null = null;
  const once = (): void => {
    if (ran) return;
    ran = true;
    if (placeState.pending === once) placeState.pending = null;
    const token = transition ?? {};
    placeState.carrying = token;
    try {
      flushSync(run);
    } finally {
      if (placeState.carrying === token) placeState.carrying = null;
    }
  };
  const repair = (): void => {
    once();
    applyPlaceScheme(true);
  };
  placeState.dissolve?.skipTransition();
  placeState.dissolve = null;
  root.classList.add("place-dissolve");
  const held = holdHover();
  try {
    transition = start(() => {
      const before = placeState.flips;
      once();
      void getComputedStyle(root).opacity;
      settleColours();
      // The writes turned no theme (he was in the place already, or the door misjudged it): no dissolve plays, and
      // the next real change is not taken for a quick one.
      if (placeState.flips === before) {
        // Unless a later door has marked its own change meanwhile.
        if (placeState.lastKindChange === now) placeState.lastKindChange = -Infinity;
        transition?.skipTransition();
      }
    }) as PlaceTransition;
  } catch {
    root.classList.remove("place-dissolve");
    held();
    repair();
    return;
  }
  placeState.pending = once;
  placeState.dissolve = transition;
  settleWhile(transition);
  const placed = transition;
  // A press during the dissolve ends it, and lands on the row under it (lib/pressThrough.ts, off the first paint).
  void import("./pressThrough").then((m) => m.pressThrough(placed, () => placeState.dissolve === placed), () => {});
  // A rejection is a skip, not an error: the writes still run, and the theme follows the place.
  placed.updateCallbackDone?.catch(repair);
  placed.ready?.catch(() => {});
  const done = (): void => {
    if (!ran) repair();
    held();
    if (placeState.dissolve === placed) placeState.dissolve = null;
    if (!placeState.dissolve) root.classList.remove("place-dissolve");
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

