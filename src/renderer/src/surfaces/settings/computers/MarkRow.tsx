import { useState } from "react";
import type { HostMark, HostsState } from "@shared/hostOrder";
import { ownComputer } from "@shared/hostOrderRules";
import { CustomizeGroupDialog, type GroupLook } from "../../../chrome/CustomizeGroupDialog";
import { HostMarkGlyph } from "../../../chrome/HostGlyph";
import { PageSection } from "../../../components/page";
import { registry, useEnvironments } from "../../../lib/connection";
import { useDefaultColorIndex, useHostMark, useOwnEnvironmentId } from "../../../lib/hostMarks";
import { hostKind, useHostPlatform } from "../../../lib/hostPlatform";
import { useLinkMay } from "../../../lib/linkMay";
import { useHostKind } from "../../../lib/settings/computerKind";
import { OpenCue, SettingRow } from "../parts/SettingRow";

/**
 * A computer's colour and symbol (lib/hostMarks.ts), the first row of its page: the mark as every thread's row shows
 * it, and on a press the Customize dialog a workspace's look uses, its palette and its mascots with the computer's
 * own icon first. Saved with his order of computers on the box (`hosts.set`), so every computer and the phone show
 * it. A given or managed computer, and a key that may not change the set, see the mark and cannot open it.
 */
export function MarkRow({ environmentId, rows }: { environmentId: string; rows: "here" | "pc" }) {
  const link = registry.primary();
  const may = useLinkMay(link.environmentId, "hosts.set", { settings: null });
  const here = useOwnEnvironmentId(link.environmentId);
  const hereKind = useHostKind(here ?? "");
  const id = useOwnEnvironmentId(environmentId);
  const mark = useHostMark(environmentId);
  const fallback = useDefaultColorIndex(id);
  const kind = hostKind(useHostPlatform(environmentId));
  const name = useEnvironments().find((e) => e.id === environmentId)?.name ?? "This computer";
  const [open, setOpen] = useState(false);
  // A given or managed computer reads his marks and writes none (shared/computerKind.ts `mayAct`); the box refuses it too.
  const writes = may && id !== null && (hereKind === null || ownComputer(hereKind));
  const glyph = <HostMarkGlyph mark={mark} kind={kind} environmentId={environmentId} className="size-4" />;
  const save = async (look: GroupLook): Promise<void> => {
    if (!id) return;
    const state = await link.request<HostsState>("hosts.get", {});
    const marks = { ...state.settings.marks };
    const chosen = markOf(look, fallback);
    if (chosen) marks[id] = chosen;
    else delete marks[id];
    await link.request("hosts.set", { settings: { ...state.settings, marks } });
  };
  return (
    <PageSection>
      <SettingRow id={`${rows}.mark`} onOpen={writes ? () => setOpen(true) : undefined} openLabel="Change the colour and symbol">
        {/* The mark is the row's value, not a control: a press on it opens the row. */}
        <span className="pointer-events-none flex items-center gap-2" data-host-mark={id ?? ""}>
          {glyph}
          {writes ? <OpenCue /> : null}
        </span>
      </SettingRow>
      {open && id ? (
        <CustomizeGroupDialog
          environmentId={link.environmentId}
          groupId={id}
          label={name}
          showName={false}
          colorIndex={mark.colorIndex}
          customColor={mark.customColor}
          currentColor={mark.color ?? ""}
          logoPath={null}
          logoProject={null}
          mascotName={mark.symbol}
          mascotProject={id}
          plainSymbol={{ label: "Its own icon", icon: <HostMarkGlyph mark={{ ...mark, color: null, symbol: null }} kind={kind} environmentId={id} className="size-3.5" /> }}
          onSave={save}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </PageSection>
  );
}

/**
 * The mark the dialog's look keeps, null when it is the default whole. The dialog says the palette's first colour as
 * no index (a workspace's default); here every swatch is a pick, so none is the first. A colour equal to the default is
 * not kept, so the default follows a change of rule.
 */
export function markOf(look: Pick<GroupLook, "colorIndex" | "customColor" | "mascot">, fallback: number | null): HostMark | null {
  const color = look.customColor ?? look.colorIndex ?? 0;
  const mark: HostMark = {};
  if (color !== fallback) mark.color = color;
  if (look.mascot) mark.symbol = look.mascot;
  return Object.keys(mark).length ? mark : null;
}
