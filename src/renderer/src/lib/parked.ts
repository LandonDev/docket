/**
 * What is out of his reach. A tab behind the shown one, a tab under a Work
 * view and the board under a page are parked: kept mounted under
 * `content-visibility: hidden` (index.css `.tab-parked`, `.board-parked`) and
 * marked `data-parked`. That alone keeps them from focus by script or by Tab,
 * from find in page and from the accessibility tree, so they carry no `inert`
 * or `aria-hidden`: each inherits, and putting it on or taking it off
 * restyled the whole tab. `inert` still marks what lies under something that
 * is not parked. A reader asks `closest(PARKED)`.
 */
export const PARKED = "[inert], [data-parked]";

/** Focus lets go of what was just parked: under `content-visibility: hidden` the focused element stays focused, and
 *  keys would go to it. Run in the commit that parks (App's layout effect). */
export function leaveParked(): void {
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && focused.closest("[data-parked]")) focused.blur();
}
