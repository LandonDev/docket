import type { AppearanceField } from "@shared/appearanceSync";

/**
 * When each synced look was last chosen in this window's storage
 * (docs/agents/appearance.md "On every computer"). The save functions of
 * lib/appearance.ts and lib/models.ts stamp a choice here; lib/appearanceSync.ts,
 * loaded after first paint, sends it to the host and compares the host's
 * stamps with these. Nothing here imports a link, so the first paint stays
 * as it was.
 */

const STAMPS_KEY = "docket.appearanceStamps";

export function loadStamps(): Partial<Record<AppearanceField, number>> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STAMPS_KEY) ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Partial<Record<AppearanceField, number>> = {};
    for (const [field, at] of Object.entries(parsed)) if (typeof at === "number") out[field as AppearanceField] = at;
    return out;
  } catch {
    return {};
  }
}

export function saveStamp(field: AppearanceField, at: number): void {
  try {
    localStorage.setItem(STAMPS_KEY, JSON.stringify({ ...loadStamps(), [field]: at }));
  } catch {
    // private mode / quota
  }
}

let onChoice: ((field: AppearanceField) => void) | null = null;

/** lib/appearanceSync.ts hears each choice once it has loaded; before then the stamp alone carries it. */
export function hearChoices(listener: ((field: AppearanceField) => void) | null): void {
  onChoice = listener;
}

/** His choice of a look in this window: stamped now, and sent to the host when the sync has loaded. */
export function stampChoice(field: AppearanceField): void {
  saveStamp(field, Date.now());
  onChoice?.(field);
}
