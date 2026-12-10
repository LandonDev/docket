import { LOCAL_ENVIRONMENT_ID } from "./connection/registry";
import { isWebMode } from "./nativeWeb";
import { computerSettingsSection, type SettingsSectionId } from "./settings";

/**
 * A computer's own page (docs/agents/settings.md "Computers"): Sharing in Settings for this computer in the desktop
 * app, else `computer:<environmentId>`, which Settings opens in the Computers place (at /ui, the box's own page too).
 */
export function computerPageOf(environmentId: string, web = isWebMode()): SettingsSectionId {
  return !web && environmentId === LOCAL_ENVIRONMENT_ID ? "sharing" : computerSettingsSection(environmentId);
}

/**
 * The page that holds a computer's Load section (surfaces/computers/LoadSection.tsx), which Overview's line opens:
 * Threads on {mac} in Settings for this computer in the desktop app, else its own page in the Computers place.
 */
export function computerLoadPage(environmentId: string, web = isWebMode()): SettingsSectionId {
  return !web && environmentId === LOCAL_ENVIRONMENT_ID ? "here" : computerSettingsSection(environmentId);
}
