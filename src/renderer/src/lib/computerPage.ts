import { LOCAL_ENVIRONMENT_ID } from "./connection/registry";
import { isWebMode } from "./nativeWeb";
import { computerSettingsSection, type SettingsSectionId } from "./settings";

/**
 * A computer's own page in Settings (docs/agents/settings.md "Other computers"): Sharing for this computer in the
 * desktop app, else `computer:<environmentId>` (at /ui the page's host is a computer of the Computers list).
 */
export function computerPageOf(environmentId: string, web = isWebMode()): SettingsSectionId {
  return !web && environmentId === LOCAL_ENVIRONMENT_ID ? "sharing" : computerSettingsSection(environmentId);
}

/**
 * The page that holds a computer's Load section (surfaces/computers/LoadSection.tsx), which Overview's line opens:
 * Threads on {mac} for this computer in the desktop app, else its own page.
 */
export function computerLoadPage(environmentId: string, web = isWebMode()): SettingsSectionId {
  return !web && environmentId === LOCAL_ENVIRONMENT_ID ? "here" : computerSettingsSection(environmentId);
}
