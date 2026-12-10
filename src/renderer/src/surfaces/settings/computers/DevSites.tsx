import { PageRow } from "../../../components/page";
import { SettingSwitch } from "../../../components/setting-switch";
import { Button } from "../../../components/ui/button";
import { macUrl } from "@server/shared/contract-ports";
import { openUrl } from "../../../lib/devPorts";
import { setForwarding, useHostForwards } from "../../../lib/portForwards";
import { SettingRow } from "../parts/SettingRow";
import { useSaved } from "../parts/useSaved";

/**
 * A computer's dev sites on this Mac (docs/box.md "Dev servers on the box", "Dev servers on his other computers"): its
 * switch, then each forward open here with Open. The box's live in its May sheet; another of his own computers', whose
 * ports come through the box, on its page. Nothing until this Mac's server knows the computer forwards here.
 */
export function DevSites({ environmentId, id }: { environmentId: string; id: "sharing.devSites" | "pc.devSitesOpen" }) {
  const sites = useSaved();
  const fwd = useHostForwards(environmentId);
  if (!fwd) return null;
  return (
    <>
      <SettingRow id={id} saved={sites}>
        <SettingSwitch label="Its dev sites open here" on={fwd.enabled} onChange={(on) => sites.run(() => setForwarding(environmentId, on))} />
      </SettingRow>
      {fwd.enabled
        ? fwd.forwards.map((f) => (
            <PageRow
              key={f.id}
              data-port-forward={f.id}
              title={f.title}
              description={f.macPort === null ? undefined : `localhost:${f.macPort}${f.macPort !== f.port ? `, ${f.port} is taken here` : ""}`}
              error={f.macPort === null ? (f.error ?? "Not open here") : undefined}
            >
              {f.macPort === null ? null : (
                <Button variant="ghost" size="sm" onClick={() => openUrl(macUrl(f.macPort as number))}>
                  Open
                </Button>
              )}
            </PageRow>
          ))
        : null}
    </>
  );
}
