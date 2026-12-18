import { resolveColorScheme, type ThemePreference } from "../lib/appearance";
import { schemeEditable, setWorkspaceScheme, workspaceChoice } from "../lib/workspaceScheme";
import { Moon, Sun } from "./icons";
import type { MenuRow } from "./menuRows";

/**
 * A workspace's light or dark, the one row both layouts' workspace menus
 * carry (lib/workspaceScheme.ts): Appearance › Light, Dark or System. Absent
 * where the window may not change it: no key, the record unread, or a given
 * or managed computer, which wears the defaults and writes none.
 */
const PICK = "scheme:";
const CHOICES: { value: ThemePreference; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
];

export function schemeRows(key: string | null | undefined): MenuRow[] {
  const choice = key ? workspaceChoice(key) : undefined;
  if (!key || !choice || !schemeEditable(key)) return [];
  return [{
    kind: "sub", id: "scheme", label: "Appearance", contentLabel: "Appearance",
    icon: resolveColorScheme(choice) === "light" ? Sun : Moon,
    items: [
      { kind: "label", label: "", radio: PICK + choice },
      ...CHOICES.map((c): MenuRow => ({ kind: "item", id: PICK + c.value, label: c.label })),
    ],
  }];
}

/** A pick of one of `schemeRows`' rows, kept; false for any other row. */
export function pickScheme(id: string, key: string | null | undefined): boolean {
  if (!id.startsWith(PICK)) return false;
  const value = CHOICES.find((c) => PICK + c.value === id)?.value;
  if (key && value) setWorkspaceScheme(key, value);
  return true;
}
