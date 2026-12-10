import type { MacBridgeHostPolicy } from "@server/shared/contract-macbridge";
import type { HostKind, HostKinds } from "@shared/computerKind";
import { registry, useEnvironments, useEnvironmentStatuses } from "../../lib/connection";
import { useHostRead } from "../../lib/connection/hostRead";
import { refreshMacBridgeHosts } from "../../lib/macBridge";
import { thisDesktopInLine } from "../../lib/native";
import { itMayLines, othersMayLines, watchWords, type Party, type PermissionLine } from "../../lib/permissions";
import { computerInLine } from "../../lib/settings/computerName";
import { useKindLine } from "../../lib/settings/computerKind";
import { openMaySheet } from "../../lib/settings/maySheet";
import { mayHereWords } from "../settings/computers/MaySheet";
import { ManagedSwapButton } from "../settings/computers/ManagedSwapButton";
import { useSetUpHere } from "../settings/computers/SetUpHere";
import type { Host } from "../settings/parts/hostRpc";
import { SettingRow, SettingSection } from "../settings/parts/SettingRow";

/**
 * A computer's Permissions (docs/DESIGN.md "Computers", plan-CX-KHTVYn5-u L3): a view of what the code already
 * decides, with no control a setting has elsewhere. Its kind (set on the giver alone; where this window set the computer
 * up its kind is in that section, with Change…), what it may do to his other computers and what they may do to it
 * (`mayAct`, lib/permissions.ts), whether it may be watched (its own switch, on that computer), and the open row to
 * what it may do on this Mac (MaySheet). Drawn from what this window holds; it asks the computer nothing.
 */
export function Permissions({ host }: { host: Host }) {
  const id = host.environmentId;
  const environments = useEnvironments();
  const kindLine = useKindLine(id);
  const setUpHere = useSetUpHere(id);
  const local = registry.primary();
  // What it may do here, read of this Mac's own server (the sheet reads the same).
  const policies = useHostRead<MacBridgeHostPolicy[]>(local, () => refreshMacBridgeHosts(), "macBridge.policy");
  const policy = policies.value?.find((h) => h.environmentId === id);
  const computer = computerInLine(host.name);
  const mac = thisDesktopInLine();
  // Each computer's kind as any link's hello says it (the box's host list), else its facts.
  const statuses = useEnvironmentStatuses();
  const kinds: HostKinds = {};
  for (const status of statuses.values()) Object.assign(kinds, status.lastHello?.kinds ?? {});
  const kindOf = (slot: string): HostKind | undefined => kinds[statuses.get(slot)?.lastHello?.environmentId ?? slot]?.kind ?? kinds[slot]?.kind;
  const selfKind = kindOf(id);
  const kind = selfKind && selfKind !== "admin" ? selfKind : null;
  // Every other computer this window holds; the box is the Linux host with no kind.
  const others: Party[] = environments
    .filter((e) => e.id !== id)
    .flatMap((e): Party[] => {
      const k = kindOf(e.id);
      return k ? [{ name: e.name, kind: k }] : statuses.get(e.id)?.lastHello?.build?.platform === "linux" ? [{ name: e.name, kind: "box" }] : [];
    });
  const mayDo = selfKind ? itMayLines(selfKind, others) : null;
  const othersDo = kind ? othersMayLines(kind, others.filter((o) => o.kind !== "box")) : null;
  return (
    <SettingSection of="pc.may" vars={{ computer, mac }}>
      {kindLine && !setUpHere ? (
        <SettingRow id="pc.kind" description={kindLine}>
          {/* A full key's computer, in the giver's window: the one control on this view, since the giver alone sets a kind. */}
          <ManagedSwapButton environmentId={id} name={host.name.name} />
        </SettingRow>
      ) : null}
      {mayDo ? <SettingRow id="pc.mayDo" vars={{ computer }} description={<Lines lines={mayDo} />} /> : null}
      {othersDo ? <SettingRow id="pc.othersDo" vars={{ computer }} description={<Lines lines={othersDo} />} /> : null}
      {kind ? <SettingRow id="pc.watch" description={watchWords(kind, host.name.name)} /> : null}
      <SettingRow
        id="pc.may"
        vars={{ computer, mac }}
        description={policy ? mayHereWords(policy) : "Nothing"}
        {...(policy ? { onOpen: () => openMaySheet(id), openLabel: `What ${computer} may do on ${mac}` } : {})}
      />
    </SettingSection>
  );
}

/** One line for each set of computers, who then what; "Nothing" with none. */
function Lines({ lines }: { lines: PermissionLine[] }) {
  if (lines.length === 0) return <>Nothing</>;
  return lines.map((line) => (
    <span key={line.who} className="block">
      {`${line.who.charAt(0).toUpperCase()}${line.who.slice(1)}: ${line.what}`}
    </span>
  ));
}
