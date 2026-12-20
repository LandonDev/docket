import { registry } from "../lib/connection";
import { useCallback, useEffect } from "react";
import { ReadFailure } from "./settings/parts/ReadFailure";
import type { AppshotDestination } from "@server/shared/appshots";
import {
  aimKey,
  loadAppshotSettings,
  refreshAppshotPermissions,
  setAppshotSettings,
  useAppshotPermissions,
  useAppshotSettings,
  useAppshotSettingsStatus,
} from "../lib/appshots";
import { ChoiceSelect, type Choice } from "../components/choice-select";
import { PageRowsSkeleton, PageSection } from "../components/page";
import { SettingSwitch } from "../components/setting-switch";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { Permissions } from "./settings/parts/Permissions";
import { SettingRow } from "./settings/parts/SettingRow";
import { CaptureKeyRow } from "../work/capture/CaptureKeyRow";

const DESTINATIONS: Choice<AppshotDestination>[] = [
  { value: "automatic", label: "Automatic" },
  { value: "last-chat", label: "The last chat" },
  { value: "new-chat", label: "A new chat" },
];

/** What a double ⌘ does: one choice for the switch and the kind (`enabled`, `onDouble`). */
type OnDouble = "aim" | "shot" | "off";
const ON_DOUBLE: Choice<OnDouble>[] = [
  { value: "aim", label: "Marks what you point at" },
  { value: "shot", label: "Takes the window at once" },
  { value: "off", label: "Does nothing" },
];

const POLL_MS = 5000;

/**
 * Settings › Capture: what a double ⌘ does, the key of his own, where a capture goes and the shot's sound, kept by
 * this Mac (`appshots.*` through lib/appshots.ts, which moves the control at once, puts a refused value back and says
 * why under its row; the key through main, which keeps it only when this computer could hold it). A macOS grant shows
 * here only while it is missing, as the reason the double ⌘ does nothing; both are listed on Computer use.
 */
export function AppshotsPage() {
  const settings = useAppshotSettings();
  const { loaded, loadError, writeError } = useAppshotSettingsStatus();
  const errorOf = (...keys: (keyof typeof settings)[]) => (writeError && keys.includes(writeError.key) ? writeError.message : undefined);
  const perms = useAppshotPermissions();

  // Grants flip in System Settings, outside our window: poll while the page
  // is open, and again the moment the window comes back.
  useEffect(() => {
    const tick = () => void refreshAppshotPermissions().catch(() => undefined);
    tick();
    const timer = window.setInterval(tick, POLL_MS);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, []);

  const prompt = useCallback(() => void refreshAppshotPermissions(true).catch(() => undefined), []);

  if (perms && !perms.available) {
    return (
      <Empty className="py-10">
        <EmptyHeader>
          <EmptyTitle>Capture needs macOS</EmptyTitle>
          <EmptyDescription>This build has no capture helper.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <PageSection>
      {loaded ? (
        <>
          <SettingRow id="appshots.on" error={errorOf("enabled", "onDouble")}>
            <ChoiceSelect
              label="A double ⌘"
              value={settings.enabled ? settings.onDouble : "off"}
              options={ON_DOUBLE}
              onChange={(next) => {
                setAppshotSettings(next === "off" ? { enabled: false } : { enabled: true, onDouble: next });
                // The double ⌘ is heard only once Accessibility is granted, so turning it on asks for what is
                // missing right away.
                if (next !== "off" && !settings.enabled && perms && !(perms.screen && perms.ax)) prompt();
              }}
            />
          </SettingRow>
          <CaptureKeyRow api={aimKey} id="appshots.key" />
          <SettingRow id="appshots.into" description="Automatic uses the open chat, else a new one." error={errorOf("destination")}>
            <ChoiceSelect label="Add the window to" value={settings.destination} options={DESTINATIONS} onChange={(destination) => setAppshotSettings({ destination })} />
          </SettingRow>
          <SettingRow id="appshots.sound" error={errorOf("sound")}>
            <SettingSwitch label="Shutter sound" on={settings.sound} onChange={(sound) => setAppshotSettings({ sound })} />
          </SettingRow>
        </>
      ) : loadError ? (
        <ReadFailure computer={registry.primary().environmentId} error={loadError} retry={loadAppshotSettings} />
      ) : (
        <PageRowsSkeleton rows={[{ control: "select" }, { control: "button" }, { description: true, control: "select" }, { control: "switch" }]} />
      )}
      <Permissions
        missingOnly
        accessibility={perms ? perms.ax : null}
        screen={perms ? perms.screen : null}
        without={{ accessibility: "Capture cannot hear the double ⌘ without it", screen: "Capture cannot see a window without it" }}
      />
    </PageSection>
  );
}
