import type { UpdatesIdleState } from "@server/shared/contract-hostUpdate";
import { SettingSwitch } from "../../../components/setting-switch";
import type { Host } from "../parts/hostRpc";
import { SettingRow } from "../parts/SettingRow";
import { useSaved } from "../parts/useSaved";
import { ValueWords } from "../parts/ValueWords";
import { SectionRead, lacksMethod, useComputerRead } from "./read";

/**
 * Update when idle (plan one's D2, docs/agents/releases.md "Update when idle"): a waiting update installs by itself once
 * nothing has run there for two minutes. Its one home is the computer's own: this computer's on Updates
 * (`updates.idle`), another's under its version on its page (`pc.updateIdle`). Drawn only where the computer can
 * update itself (the installed app on a Mac or a PC); an older Docket, a dev build and the box have no row.
 */
export function IdleUpdateRow({ host, id }: { host: Host; id: "updates.idle" | "pc.updateIdle" }) {
  const read = useComputerRead<UpdatesIdleState>(host, "updates.idle.get");
  const manage = host.may("updates.idle.set", { on: true });
  const saved = useSaved();
  if ((read.value === undefined && lacksMethod(read.error)) || read.value?.offered === false) return null;
  return (
    <SectionRead read={read} computer={host.environmentId} rows={[{ description: true, control: "switch" }]}>
      {(value) => (
        <SettingRow id={id} saved={manage ? saved : undefined} description="Once nothing has run for two minutes">
          {manage ? (
            <SettingSwitch
              label="Update when idle"
              on={value.on}
              onChange={(on) => saved.run(async () => read.set(await host.request<UpdatesIdleState>("updates.idle.set", { on })))}
            />
          ) : (
            <ValueWords>{value.on ? "On" : "Off"}</ValueWords>
          )}
        </SettingRow>
      )}
    </SectionRead>
  );
}
