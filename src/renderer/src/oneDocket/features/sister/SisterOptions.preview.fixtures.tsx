// bun run ui:preview src/renderer/src/oneDocket/features/sister/SisterOptions.preview.tsx#SisterFieldPreview --fresh --shot
import { previewClick } from "../../../lib/previewHost.preview";

/** The picker, opened by its own button in her row; the menu lands a turn after the press. */
const prepare = async (root: HTMLElement) => {
  previewClick(root, "[data-composer-bar] [data-model-picker]");
  for (let i = 0; i < 40 && !root.ownerDocument.querySelector("[data-model-picker]"); i++) await new Promise((r) => setTimeout(r, 25));
};
/** Her meter's popover, opened by the meter itself. */
const openMeter = async (root: HTMLElement) => {
  previewClick(root, "[data-composer-bar] [data-context-meter]");
  for (let i = 0; i < 60 && !root.ownerDocument.querySelector("[data-context-categories]"); i++) await new Promise((r) => setTimeout(r, 25));
};
export const SisterCompactedPreviewFixtures = [
  { name: "Compacted, wide", props: {} },
  { name: "Compacted, narrow", props: { narrow: true } },
  { name: "Compacting, wide", props: { phase: "start" } },
  { name: "Compaction failed, narrow", props: { phase: "failed", narrow: true } },
];
export default [
  { name: "Following the master, narrow", props: { narrow: true }, prepare },
  { name: "Following the master, wide", props: {}, prepare },
  { name: "Fable 5.2 at Max, 1M and Fast, narrow", props: { pick: "fable", narrow: true }, prepare },
  { name: "Fable 5.2 at Max, 1M and Fast, wide", props: { pick: "fable" }, prepare },
  { name: "Closed, narrow", props: { narrow: true } },
  // Her context meter and Compact, the master's own parts over her session's numbers.
  { name: "Meter under 30%, wide", props: { meter: "low" } },
  { name: "Meter at 44% with Compact, wide", props: { meter: "mid" } },
  { name: "Near her compaction point, narrow", props: { meter: "near", narrow: true } },
  { name: "Popover open, wide", props: { meter: "near" }, prepare: openMeter },
  { name: "Popover open, narrow", props: { meter: "near", narrow: true }, prepare: openMeter },
  { name: "Queue compact while she answers, narrow", props: { meter: "queue", narrow: true } },
  { name: "Compact queued, wide", props: { meter: "queued" } },
  { name: "Compacting, narrow", props: { meter: "compacting", narrow: true } },
];
