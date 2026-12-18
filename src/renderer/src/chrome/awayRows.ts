import { awayOn, toggleAwayIn } from "../lib/away";
import { isWindowKey } from "@shared/workspaceLayoutMerge";
import { Moon } from "./icons";
import type { MenuRow } from "./menuRows";

/**
 * A workspace's own Away, the one row both layouts' workspace menus carry (lib/away.ts): ticked while that
 * workspace is away, pressed to flip it alone. Absent where the workspace has no key a host knows it by.
 */
const PICK = "away";

export function awayRows(key: string | null | undefined): MenuRow[] {
  if (!key || isWindowKey(key)) return [];
  return [{ kind: "item", id: PICK, label: "Away", icon: Moon, checked: awayOn(key) }];
}

/** A pick of `awayRows`' row, sent; false for any other row. */
export function pickAwayRow(id: string, key: string | null | undefined): boolean {
  if (id !== PICK) return false;
  if (key && !isWindowKey(key)) toggleAwayIn(key);
  return true;
}
