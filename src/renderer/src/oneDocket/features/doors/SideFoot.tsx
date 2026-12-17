import { ACCOUNT_PROVIDERS, type AccountProvider } from "@server/shared/accounts";
import { meterFor, type UsageMeter } from "@server/shared/usageMeter";
import { AwayRow } from "../../../chrome/AwayRow";
import { MeterDetails, MeterRowView } from "../../../chrome/UsageMeter";
import { Button } from "../../../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../../components/ui/lazy-menus";
import { TOOLTIP_CLOSE_DELAY, TOOLTIP_DELAY } from "../../../components/ui/tooltip";
import { registry } from "../../../lib/connection";
import { useLimitShown } from "../../../lib/limitShown";
import { sessionStore, useSessionMeta } from "../../../lib/tcserver/store";
import { useSlowClock } from "../../../lib/turnClock";
import { useAccounts } from "../../../stores/accounts";
import type { FramePorts } from "../../ports";

// UsageMeter includes its own LimitStrip. Keep the same meter and details
// here while the only Resume controls live above the pane.
function Usage(props: { provider: AccountProvider; meter: UsageMeter; now: number }) {
  const said = useLimitShown(props.provider) ?? undefined;
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        delay={TOOLTIP_DELAY}
        closeDelay={TOOLTIP_CLOSE_DELAY}
        render={<MeterRowView {...props} said={said} />}
      />
      <PopoverContent side="right" align="end" className="w-64 gap-3 p-3">
        <MeterDetails {...props} said={said} />
      </PopoverContent>
    </Popover>
  );
}

export function SideFoot({ ports }: { ports: FramePorts }) {
  const route = ports.getRoute();
  const id = route.kind === "thread" ? route.thread.sessionId : undefined;
  const meta = useSessionMeta(id);
  const environment = (id && sessionStore.environmentOf(id)) || meta?.environmentId || registry.primary().environmentId;
  const { snapshot } = useAccounts(environment);
  const now = useSlowClock(true);
  const meters = ACCOUNT_PROVIDERS.flatMap(provider => {
    const meter = meterFor(provider, snapshot, now);
    return meter ? [{ provider, meter, now }] : [];
  });
  return (
    <div className="one-foot border-t border-r border-border bg-sidebar p-1 text-[13px] max-[760px]:flex max-[760px]:[&_button]:min-h-11">
      <div className="max-[760px]:hidden">
        {meters.map(row => <Usage key={row.provider} {...row} />)}
      </div>
      <div className="one-away flex-1"><AwayRow /></div>
      {meters.length > 0 && (
        <div className="one-compact">
          <Popover>
            <PopoverTrigger render={<Button variant="ghost" size="sm">Usage</Button>} />
            <PopoverContent side="top" align="end" aria-label="Usage" className="max-h-[70vh] w-72 gap-0 overflow-x-hidden overflow-y-auto px-3 py-0">
              {meters.map(row => (
                <div key={row.provider} className="grid gap-3 border-b border-border py-3 last:border-0">
                  <MeterDetails {...row} />
                </div>
              ))}
            </PopoverContent>
          </Popover>
        </div>
      )}
    </div>
  );
}
