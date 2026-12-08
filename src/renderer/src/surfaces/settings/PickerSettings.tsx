import { useState } from "react";
import { ReadFailure } from "./parts/ReadFailure";
import { HarnessIcon } from "../../chrome/HarnessIcon";
import { PageRowsSkeleton } from "../../components/page";
import { registry } from "../../lib/connection";
import { useHostRead, type HostRead } from "../../lib/connection/hostRead";
import { hasProbedHarnessAvailability, isHarnessAvailable, readHarnessAvailability, type HarnessAvailability } from "../../lib/harness/availability";
import { isPickerProviderVisible, offeredHarnesses, savePickerProviderVisible } from "../../lib/models";
import { HARNESS_TITLE, type HarnessId } from "../../lib/session";
import { SettingRow } from "./parts/SettingRow";
import { SwitchListDialog } from "./parts/SwitchListDialog";

/** "A, B and C". */
export function namesInLine(names: readonly string[]): string {
  return names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * The agent apps this computer has, asked of it: a failure says so with Retry, never "none installed". What this
 * window last heard (the pickers' probe of `doctor.get`) draws the row at once, so Settings never waits on the ask;
 * the read's answer replaces it.
 */
export function useInstalledApps(): HostRead<HarnessAvailability> & { installed: HarnessId[] | undefined } {
  const link = registry.primary();
  const read = useHostRead(link, () => readHarnessAvailability({ environmentId: link.environmentId }));
  const offered = offeredHarnesses(link.environmentId);
  const heard = hasProbedHarnessAvailability(link.environmentId) ? offered.filter((harness) => isHarnessAvailable(harness, link.environmentId)) : undefined;
  return { ...read, installed: read.value ? offered.filter((harness) => read.value![harness]) : heard };
}

/**
 * General › Composer › Model picker shows: which installed agent apps have a tab in the model picker (LS
 * `docket.hiddenPickerProviders`). The row names the ones shown and opens a dialog of a switch each; it is its shape
 * while the computer is asked, one line with Retry if it refuses, and absent once it said it has none.
 */
export function PickerRow() {
  const apps = useInstalledApps();
  const [hidden, setHidden] = useState(() => new Set(offeredHarnesses().filter((harness) => !isPickerProviderVisible(harness))));
  const [open, setOpen] = useState(false);
  if (apps.installed?.length === 0) return null;
  // Until the computer says which apps it has, the row is its shape; a refusal is its one line with Retry.
  if (apps.installed === undefined)
    return apps.error ? (
      <ReadFailure computer={registry.primary().environmentId} error={apps.error} retry={apps.retry} />
    ) : (
      <PageRowsSkeleton rows={1} description control="none" />
    );
  const shown = apps.installed?.filter((harness) => !hidden.has(harness)).map((harness) => HARNESS_TITLE[harness]);
  const flip = (id: string, on: boolean) => {
    const harness = id as HarnessId;
    savePickerProviderVisible(harness, on);
    setHidden((was) => {
      const next = new Set(was);
      if (on) next.delete(harness);
      else next.add(harness);
      return next;
    });
  };
  return (
    <>
      <SettingRow
        id="general.picker"
        description={shown?.length ? namesInLine(shown) : "None"}
        onOpen={() => setOpen(true)}
        openLabel="Model picker shows"
      />
      {open ? (
        <SwitchListDialog
          title="Model picker shows"
          items={apps.installed.map((harness) => ({
            id: harness,
            label: HARNESS_TITLE[harness],
            media: <HarnessIcon harness={harness} className="size-4" />,
            on: !hidden.has(harness),
          }))}
          onChange={flip}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
