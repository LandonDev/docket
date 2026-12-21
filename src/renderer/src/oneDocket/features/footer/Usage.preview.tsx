import { readFileSync } from "node:fs";
import { Popover, PopoverTrigger } from "../../../components/ui/lazy-menus";
import { RunningUsage } from "../doors/RunningUsage";
import { runningLines } from "../doors/usageLines";
import { REAL_KEYS, realShape } from "../doors/usageShape.fixtures";
import { metersOf, UsageView } from "./Usage";

// The preview's fresh app stylesheet omits feature sheets loaded by the renderer.
const styles = readFileSync(new URL("./footer.css", import.meta.url), "utf8");
/** A held clock, so the shares and resets read the same in every capture. */
export const previewClock = Date.UTC(2026, 11, 20, 18, 0);

/**
 * His accounts' shape of 2026-12-20, names removed, as both computers read it; with `spent`, the same accounts with
 * no Fable room left anywhere, the one case the line says limited in the warning tone.
 */
function linesOf(spent: boolean) {
  const shape = realShape(previewClock);
  if (spent) for (const name of ["b", "d", "f"]) shape.providers.claude.routing!.closed[name] = { models: ["claude-fable-5-2"] };
  const keys = spent ? [REAL_KEYS[0]!] : REAL_KEYS;
  return { shape, lines: runningLines(keys, new Map([["mac", { snapshot: shape }], ["box", { snapshot: shape }]]), previewClock) };
}

/** The usage on the status line, at the window's foot so the view a press opens has room above it. */
export function UsagePreview({ spent = false }: { spent?: boolean }) {
  const { shape, lines } = linesOf(spent);
  return (
    <div data-preview-stage="" className="one-window grid h-[420px] content-end bg-background">
      <style>{styles}</style>
      <footer className="one-status justify-end">
        <Popover>
          <PopoverTrigger render={<RunningUsage lines={lines} now={previewClock} />} />
          <UsageView lines={lines} meters={metersOf(shape, previewClock)} now={previewClock} onAccounts={() => {}} />
        </Popover>
      </footer>
    </div>
  );
}
