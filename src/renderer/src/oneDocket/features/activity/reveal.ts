import { windowSlot } from "../../../lib/native";

// The same slot restores this window's layout after restart. A list filter
// stays local even when several computers share the workspace's tab order.
type List = "sidebar" | "overview";
function key(list: List, workspace: string) {
  let slot = "main";
  try { slot = windowSlot(); } catch { /* No native window in previews. */ }
  return "docket.oneDocket.finished." + JSON.stringify([slot, list, workspace]);
}

export function showsFinished(list: List, workspace: string) {
  try { return localStorage.getItem(key(list, workspace)) === "true"; }
  catch { return false; }
}

export function saveFinished(list: List, workspace: string, show: boolean) {
  try {
    if (show) localStorage.setItem(key(list, workspace), "true");
    else localStorage.removeItem(key(list, workspace));
  } catch { /* Keep the choice while mounted. */ }
}
