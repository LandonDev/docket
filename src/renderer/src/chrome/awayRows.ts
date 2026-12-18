import { AWAY_SPACE_HELD } from "@server/shared/awayKinds";
import { isWindowKey } from "@shared/workspaceLayoutMerge";
import { awayHeld, awayOn, toggleAwayIn } from "../lib/away";
import { Moon } from "./icons";
import type { MenuRow } from "./menuRows";

/**
 * A workspace's own Away, the one row both layouts' workspace menus carry (lib/away.ts): ticked while that
 * workspace is away, pressed to flip it alone. `as` is the name of the workspace the key names when that is not
 * the workspace whose menu this is (a repo linked to a job sets the job): the row then reads "Away in <job>", so
 * the words say what the press does. Absent where the workspace has no key a host knows it by; shown not
 * available, with the reason on hover, while the host holds one-workspace presses.
 */
const PICK = "away";

export function awayRows(key: string | null | undefined, as?: string | null): MenuRow[] {
  if (!key || isWindowKey(key)) return [];
  const held = awayHeld();
  return [{ kind: "item", id: PICK, label: as ? `Away in ${as}` : "Away", icon: Moon, checked: awayOn(key), ...(held ? { disabled: true, reason: AWAY_SPACE_HELD } : {}) }];
}

/** A pick of `awayRows`' row, sent; false for any other row. */
export function pickAwayRow(id: string, key: string | null | undefined): boolean {
  if (id !== PICK) return false;
  if (key && !isWindowKey(key) && !awayHeld()) toggleAwayIn(key);
  return true;
}
