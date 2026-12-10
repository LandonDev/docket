import { UNSTAMPED_AT, type Appearance, type AppearanceField } from "@shared/appearanceSync";
import { SCHEME_KEYS, storedThemePreference } from "./appearance";
import { hearChoices, loadStamps, saveStamp } from "./appearanceStamps";
import { registry } from "./connection/registry";
import type { EnvLink } from "./connection/link";
import { DEFAULT_MODELS_KEY, FAVORITES_KEY, loadDefaultModels, loadFavoriteModels } from "./models";

/**
 * Themes and the composer's models, the same on every computer
 * (docs/agents/appearance.md "On every computer"). This window's own host
 * keeps the record and keeps it in step with his other computers
 * (src/main/server/remote/appearanceSync.ts); the window writes through to
 * it and takes what it says. localStorage stays what boot paints from.
 *
 *  - When the host's link opens, the window takes the host's newer fields,
 *    then gives the host its own (a value chosen before stamps carries
 *    `UNSTAMPED_AT`, so the first computer to arrive sets the record and any
 *    later choice wins).
 *  - His choice, stamped by the save functions (lib/appearanceStamps.ts), is
 *    sent at once; the host merges it, newest wins.
 *  - An `appearance` push writes each newer field to storage and tells this
 *    window as another window's change would (a `storage` event), so the
 *    theme and Settings → Appearance follow with no code of their own.
 */

/** What this window holds, stamped. A look never chosen here is left out. */
export function localAppearance(): Appearance {
  const stamps = loadStamps();
  const at = (field: AppearanceField): number => stamps[field] ?? UNSTAMPED_AT;
  const out: Appearance = {};
  for (const kind of ["code", "work"] as const) {
    const theme = storedThemePreference(kind);
    if (theme) out[kind] = { value: theme, at: at(kind) };
  }
  const defaults = loadDefaultModels();
  if (Object.keys(defaults).length) out.defaultModels = { value: defaults as Record<string, string>, at: at("defaultModels") };
  if (stored(FAVORITES_KEY)) out.favorites = { value: loadFavoriteModels(), at: at("favorites") };
  return out;
}

/** The host's record: each field newer than this window's stamp, written to storage. Answers what moved. */
export function takeAppearance(appearance: Appearance): AppearanceField[] {
  const stamps = loadStamps();
  const moved: AppearanceField[] = [];
  for (const [field, key, raw] of [
    ["code", SCHEME_KEYS.code, appearance.code?.value],
    ["work", SCHEME_KEYS.work, appearance.work?.value],
    ["defaultModels", DEFAULT_MODELS_KEY, appearance.defaultModels && JSON.stringify(appearance.defaultModels.value)],
    ["favorites", FAVORITES_KEY, appearance.favorites && JSON.stringify(appearance.favorites.value)],
  ] as const) {
    const theirs = appearance[field];
    if (!theirs || raw === undefined || theirs.at <= (stamps[field] ?? 0)) continue;
    try {
      const was = localStorage.getItem(key);
      localStorage.setItem(key, raw);
      saveStamp(field, theirs.at);
      if (was === raw) continue;
    } catch {
      continue;
    }
    moved.push(field);
    // As another window's change: the place's theme and the pages that show these read them again.
    window.dispatchEvent(new StorageEvent("storage", { key }));
  }
  return moved;
}

function stored(key: string): boolean {
  try {
    return localStorage.getItem(key) !== null;
  } catch {
    return false;
  }
}

async function give(link: EnvLink): Promise<void> {
  try {
    const { appearance } = await link.request<{ appearance: Appearance }>("appearance.set", { appearance: localAppearance() });
    takeAppearance(appearance);
  } catch {
    // A host from before C2, or a key without admin: this window keeps its own.
  }
}

async function exchange(link: EnvLink): Promise<void> {
  try {
    takeAppearance((await link.request<{ appearance: Appearance }>("appearance.get", {})).appearance);
  } catch {
    return;
  }
  await give(link);
}

let started = false;

/** Follow this window's own host; idempotent. */
export function startAppearanceSync(): void {
  if (started) return;
  started = true;
  const link = registry.primary();
  link.onOpen(() => void exchange(link));
  link.onPush((push) => {
    if (push.push === "appearance") takeAppearance(push.appearance);
  });
  hearChoices(() => {
    if (link.connected) void give(link);
  });
  if (link.connected) void exchange(link);
}
