// bun run ui:preview src/renderer/src/chrome/ContextMeter.preview.tsx#ContextMeterPreview
// ContextMeterPreview draws the real panel in an open popover. Polling and Compact need interaction.
// bun run ui:preview src/renderer/src/chrome/ContextMeter.preview.tsx#ComposerRowPreview
// ComposerRowPreview draws the row under the box with the meter and Compact at a fixture's level.
import type { ComponentProps } from "react";
import { Button } from "../components/ui/button";
import { Popover, PopoverContent } from "../components/ui/popover";
import { RUNTIME_MODES } from "../lib/session";
import type { ContextUsage } from "../lib/contextUsage";
import { ComposerBar } from "./ComposerBar";
import { ContextBreakdown } from "./ContextBreakdown";
import { CompactNow, ContextMeter, type CompactOffer } from "./ContextMeter";
import { ROW_CONTROL } from "./composerRow";

export function ContextMeterPreview(props: ComponentProps<typeof ContextBreakdown>) {
  return (
    <Popover open>
      <PopoverContent aria-label="Context breakdown" className="w-80 gap-0 p-3">
        <ContextBreakdown {...props} />
      </PopoverContent>
    </Popover>
  );
}

export function ComposerRowPreview({
  usage,
  busy = false,
  compacting = false,
  queued = false,
  width = 560,
}: {
  usage?: ContextUsage;
  busy?: boolean;
  compacting?: boolean;
  queued?: boolean;
  /** The box's width: a narrow one shows Compact's glyph. */
  width?: number;
}) {
  const offer: CompactOffer = { state: queued ? "queued" : busy ? "queue" : "now", press: () => true };
  return (
    <div className="@container/composer p-4" style={{ width }}>
      <ComposerBar
        harness="claude"
        runtimeMode="supervised"
        onRuntimeModeChange={() => {}}
        onClose={() => {}}
        accessModes={RUNTIME_MODES}
        model={
          <Button variant="ghost" size="xs" className={ROW_CONTROL}>
            Opus 5.5 High
          </Button>
        }
        compact={<CompactNow usage={usage} compacting={compacting} offer={offer} />}
        context={<ContextMeter sessionId="s" usage={usage} busy={busy} compacting={compacting} compact={offer} />}
      />
    </div>
  );
}
